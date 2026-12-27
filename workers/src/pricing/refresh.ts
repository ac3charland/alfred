/**
 * The daily price refresh: fetch Anthropic's pricing page, parse it, and hand the table to
 * `append_model_prices`, which keeps the dated history and re-prices the recorded sessions.
 *
 * It never throws and never retries: the next day's tick is the retry, and the one line
 * `priceRefreshLine` renders is how `wrangler tail` learns that the table has gone stale.
 */
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';
import { parsePricingPage } from './page';

export const PRICING_PAGE_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';

const PAGE_TIMEOUT_MS = 10_000;

export type PriceRefreshSummary =
  | {
      outcome: 'appended' | 'unchanged';
      models: number;
      changed: string[];
      repriced: number;
      tiered: string[];
    }
  /** The page was unusable; `kept` is the date of the table still in effect, if there is one. */
  | { outcome: 'rejected'; reason: string; kept: string | undefined }
  | { outcome: 'failed'; reason: string };

interface LatestEntry {
  effective_from: string;
  rates: Record<string, unknown>;
}

interface AppendResult {
  appended: boolean;
  changed: string[];
  repriced: number;
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A plain GET: the page is public, so nothing of alfred's goes with it. */
async function fetchPage(): Promise<{ markdown: string } | { error: string }> {
  try {
    const response = await fetch(PRICING_PAGE_URL, {
      headers: { Accept: 'text/markdown' },
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!response.ok) return { error: `HTTP ${String(response.status)}` };
    return { markdown: await response.text() };
  } catch (error) {
    return { error: words(error) };
  }
}

async function refresh(env: SupabaseEnv): Promise<PriceRefreshSummary> {
  const page = await fetchPage();
  const [latest] = await fetchJson<LatestEntry[]>(
    env,
    restQueryUrl(env, 'model_price_history', {
      select: 'effective_from,rates',
      order: 'effective_from.desc',
      limit: '1',
    }),
    {},
    'GET model_price_history',
  );
  const parsed =
    'error' in page
      ? page
      : parsePricingPage(page.markdown, new Set(Object.keys(latest?.rates ?? {})));
  if ('error' in parsed) {
    return {
      outcome: 'rejected',
      reason: parsed.error,
      kept: latest?.effective_from.slice(0, 10),
    };
  }

  const [result] = await fetchJson<AppendResult[]>(
    env,
    `${env.SUPABASE_URL}/rest/v1/rpc/append_model_prices`,
    {
      method: 'POST',
      body: JSON.stringify({
        p_rates: parsed.rates,
        p_source: PRICING_PAGE_URL,
        p_tiered: parsed.tiered,
      }),
    },
    'rpc append_model_prices',
  );
  if (result === undefined) throw new Error('append_model_prices returned no row');
  return {
    outcome: result.appended ? 'appended' : 'unchanged',
    models: Object.keys(parsed.rates).length,
    changed: result.changed,
    repriced: result.repriced,
    tiered: parsed.tiered,
  };
}

export async function runPriceRefresh(env: SupabaseEnv, _now: Date): Promise<PriceRefreshSummary> {
  try {
    return await refresh(env);
  } catch (error) {
    return { outcome: 'failed', reason: words(error) };
  }
}

/** The one line a run logs. */
export function priceRefreshLine(summary: PriceRefreshSummary): string {
  if (summary.outcome === 'failed') return `model prices: failed (${summary.reason})`;
  if (summary.outcome === 'rejected') {
    const kept = summary.kept === undefined ? 'no table' : `${summary.kept} table`;
    return `model prices: rejected (${summary.reason}) · kept ${kept}`;
  }
  const changed =
    summary.outcome === 'appended'
      ? `, ${String(summary.changed.length)} changed (${summary.changed.join(', ')})`
      : '';
  const tiered =
    summary.tiered.length === 0 ? '' : ` · unpriced (tiered): ${summary.tiered.join(', ')}`;
  return (
    `model prices: ${summary.outcome} · ${String(summary.models)} models${changed}` +
    ` · repriced ${String(summary.repriced)} sessions${tiered}`
  );
}
