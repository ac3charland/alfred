/**
 * The daily price refresh: fetch the pricing page, parse it, and hand the table to
 * `append_model_prices`, which keeps a dated history and re-prices every recorded session.
 * Nothing retries a failed day: tomorrow's run is the retry, and the last good table stands.
 */
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';
import { ParseError, parsePricingPage } from './page';

export const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';

const FETCH_TIMEOUT_MS = 10_000;

export type PriceRefreshSummary =
  | { outcome: 'appended'; models: number; changed: string[]; repriced: number }
  | { outcome: 'unchanged'; models: number; repriced: number }
  /** The page was fetched and refused; `kept` is the date of the table that still stands. */
  | { outcome: 'rejected'; reason: string; kept: string | undefined }
  /** A request failed, so nothing was judged. */
  | { outcome: 'failed'; reason: string };

interface LatestEntry {
  effective_from: string;
  rates: Record<string, unknown>;
}

interface Appended {
  appended: boolean;
  changed: string[];
  repriced: number;
}

/** A plain GET of a public page: no key, no cookie, nothing about us beyond the request. */
async function fetchPage(): Promise<string> {
  const response = await fetch(PRICING_URL, {
    method: 'GET',
    headers: { Accept: 'text/markdown' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`page fetch answered ${String(response.status)}`);
  return response.text();
}

async function refresh(env: SupabaseEnv): Promise<PriceRefreshSummary> {
  const markdown = await fetchPage();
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

  const rates = parsePricingPage(markdown, new Set(Object.keys(latest?.rates ?? {})));
  if (rates instanceof ParseError) {
    return {
      outcome: 'rejected',
      reason: rates.message,
      kept: latest?.effective_from.slice(0, 10),
    };
  }

  const [result] = await fetchJson<Appended[]>(
    env,
    restQueryUrl(env, 'rpc/append_model_prices', {}),
    { method: 'POST', body: JSON.stringify({ p_rates: rates, p_source: PRICING_URL }) },
    'POST rpc/append_model_prices',
  );
  if (result === undefined) throw new Error('append_model_prices returned no row');
  const models = Object.keys(rates).length;
  const { appended, changed, repriced } = result;
  return appended
    ? { outcome: 'appended', models, changed, repriced }
    : { outcome: 'unchanged', models, repriced };
}

/** Refresh the price history. Never throws, so it can't take its neighbours on the tick down. */
export async function runPriceRefresh(env: SupabaseEnv, _now: Date): Promise<PriceRefreshSummary> {
  try {
    return await refresh(env);
  } catch (error) {
    // An error can quote a whole response body, and each run logs exactly one line.
    const message = error instanceof Error ? error.message : String(error);
    return { outcome: 'failed', reason: message.replaceAll(/\s+/g, ' ').slice(0, 200) };
  }
}
