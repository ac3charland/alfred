/**
 * The daily price refresh: fetch Anthropic's pricing page, parse its model table, and hand it to
 * `append_model_prices`, which appends a new history entry only when a rate changed and then
 * re-prices every session that recorded itself. A failed or rejected day changes nothing; the
 * next daily tick is the retry.
 */
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';
import { type Rates, parsePricingPage } from './page';

/** The pricing page, served as markdown. Public: fetched with no credential at all. */
export const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';

export const PAGE_TIMEOUT_MS = 10_000;

export type PriceRefreshSummary =
  | { outcome: 'appended'; models: number; changed: string[]; repriced: number }
  | { outcome: 'unchanged'; models: number }
  /** The page parsed badly; `keptFrom` is the date of the table still in force, if any. */
  | { outcome: 'rejected'; reason: string; keptFrom: string | undefined }
  | { outcome: 'failed'; error: string };

interface HistoryRow {
  effective_from: string;
  rates: Rates;
}

interface AppendResult {
  appended: boolean;
  changed: string[];
  repriced: number;
}

async function fetchPage(): Promise<string> {
  // A plain GET: no Authorization and no cookies, so nothing of alfred's reaches the docs site.
  const response = await fetch(PRICING_URL, {
    method: 'GET',
    headers: { Accept: 'text/markdown' },
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`pricing page answered ${String(response.status)}`);
  return response.text();
}

async function latestEntry(env: SupabaseEnv): Promise<HistoryRow | undefined> {
  const rows = await fetchJson<HistoryRow[]>(
    env,
    restQueryUrl(env, 'model_price_history', {
      select: 'effective_from,rates',
      order: 'effective_from.desc',
      limit: '1',
    }),
    { method: 'GET' },
    'GET model_price_history',
  );
  return rows[0];
}

export async function runPriceRefresh(env: SupabaseEnv, _now: Date): Promise<PriceRefreshSummary> {
  try {
    const markdown = await fetchPage();
    const latest = await latestEntry(env);
    const parsed = parsePricingPage(markdown, new Set(Object.keys(latest?.rates ?? {})));
    if (!parsed.ok) {
      return {
        outcome: 'rejected',
        reason: parsed.error,
        keptFrom: latest?.effective_from.slice(0, 10),
      };
    }
    const [result] = await fetchJson<AppendResult[]>(
      env,
      restQueryUrl(env, 'rpc/append_model_prices', {}),
      { method: 'POST', body: JSON.stringify({ p_rates: parsed.rates, p_source: PRICING_URL }) },
      'POST rpc/append_model_prices',
    );
    const models = Object.keys(parsed.rates).length;
    if (result?.appended !== true) return { outcome: 'unchanged', models };
    return { outcome: 'appended', models, changed: result.changed, repriced: result.repriced };
  } catch (error) {
    return { outcome: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}

/** The refresh as the ONE line `wrangler tail` shows for it. */
export function priceRefreshLine(summary: PriceRefreshSummary): string {
  switch (summary.outcome) {
    case 'appended': {
      return (
        `model prices: appended · ${String(summary.models)} models, ` +
        `${String(summary.changed.length)} changed (${summary.changed.join(', ')}) · ` +
        `repriced ${String(summary.repriced)} sessions`
      );
    }
    case 'unchanged': {
      return `model prices: unchanged · ${String(summary.models)} models · repriced 0 sessions`;
    }
    case 'rejected': {
      const kept = summary.keptFrom === undefined ? 'no table yet' : `${summary.keptFrom} table`;
      return `model prices: rejected (${summary.reason}) · kept ${kept}`;
    }
    case 'failed': {
      return `model prices: failed (${summary.error})`;
    }
  }
}
