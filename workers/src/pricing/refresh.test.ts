import { readFileSync } from 'node:fs';
import path from 'node:path';

import { type FetchInit, type FetchInput, spyOnFetch } from '../fetch-stub';
import { PRICING_URL, priceRefreshLine, runPriceRefresh } from './refresh';

const PAGE = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-2026-12-27.md'), 'utf8');
const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srk' };
const NOW = new Date('2026-12-27T09:17:00Z');

interface Call {
  url: string;
  init: FetchInit;
}

/** Answers the page, the latest-entry read and the RPC; records every call. */
function stub({
  page = new Response(PAGE),
  latest = [] as unknown[],
  append = [{ appended: true, changed: ['claude-opus-5-5'], repriced: 212 }] as unknown[],
} = {}): Call[] {
  const calls: Call[] = [];
  spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (url === PRICING_URL) return Promise.resolve(page);
    if (url.includes('/rest/v1/model_price_history')) return Promise.resolve(Response.json(latest));
    if (url.includes('/rest/v1/rpc/append_model_prices'))
      return Promise.resolve(Response.json(append));
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
  return calls;
}

describe('runPriceRefresh', () => {
  it('fetches the page with a plain GET: no Authorization, no cookies, a 10 s timeout', async () => {
    const calls = stub();
    await runPriceRefresh(env, NOW);
    const page = calls.find((call) => call.url === PRICING_URL);
    expect(page?.init?.method).toBe('GET');
    const headers = new Headers(page?.init?.headers);
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('cookie')).toBeNull();
    expect(headers.get('accept')).toBe('text/markdown');
    expect(page?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('appends the parsed table through append_model_prices and reports what changed', async () => {
    const calls = stub();
    const summary = await runPriceRefresh(env, NOW);
    expect(summary).toEqual({
      outcome: 'appended',
      models: 23,
      changed: ['claude-opus-5-5'],
      repriced: 212,
    });
    const rpc = calls.find((call) => call.url.includes('rpc/append_model_prices'));
    const body = JSON.parse(typeof rpc?.init?.body === 'string' ? rpc.init.body : '{}') as {
      p_rates: Record<string, unknown>;
      p_source: string;
    };
    expect(body.p_source).toBe(PRICING_URL);
    expect(Object.keys(body.p_rates)).toHaveLength(23);
    expect(new Headers(rpc?.init?.headers).get('authorization')).toBe('Bearer srk');
    expect(priceRefreshLine(summary)).toBe(
      'model prices: appended · 23 models, 1 changed (claude-opus-5-5) · repriced 212 sessions',
    );
  });

  it('reports unchanged when the RPC appended nothing', async () => {
    stub({ append: [{ appended: false, changed: [], repriced: 0 }] });
    const summary = await runPriceRefresh(env, NOW);
    expect(summary).toEqual({ outcome: 'unchanged', models: 23 });
    expect(priceRefreshLine(summary)).toBe(
      'model prices: unchanged · 23 models · repriced 0 sessions',
    );
  });

  it('rejects a broken page without calling the RPC, naming the table still in force', async () => {
    const broken = PAGE.replace('| Claude Opus 5.5 | $4 / MTok', '| Claude Opus 5.5 | $99 / MTok');
    const calls = stub({
      page: new Response(broken),
      latest: [{ effective_from: '2026-10-02T09:17:03+00:00', rates: { 'claude-opus-5-5': {} } }],
    });
    const summary = await runPriceRefresh(env, NOW);
    expect(summary).toEqual({
      outcome: 'rejected',
      reason: 'ordering violated: Claude Opus 5.5',
      keptFrom: '2026-10-02',
    });
    expect(calls.some((call) => call.url.includes('rpc/'))).toBe(false);
    expect(priceRefreshLine(summary)).toBe(
      'model prices: rejected (ordering violated: Claude Opus 5.5) · kept 2026-10-02 table',
    );
  });

  it('passes the latest entry’s models as the known set', async () => {
    const known = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`claude-gone-${String(index)}`, {}]),
    );
    stub({ latest: [{ effective_from: '2026-10-02T00:00:00Z', rates: known }] });
    const summary = await runPriceRefresh(env, NOW);
    expect(summary).toMatchObject({ outcome: 'rejected', reason: '30 of 30 known models missing' });
  });

  it('resolves a failed page fetch as one failure, never a throw', async () => {
    stub({ page: new Response('nope', { status: 503 }) });
    const summary = await runPriceRefresh(env, NOW);
    expect(summary).toEqual({ outcome: 'failed', error: 'pricing page answered 503' });
    expect(priceRefreshLine(summary)).toBe('model prices: failed (pricing page answered 503)');
  });

  it('says so when there is no earlier table to keep', () => {
    expect(
      priceRefreshLine({ outcome: 'rejected', reason: 'only 2 rows', keptFrom: undefined }),
    ).toBe('model prices: rejected (only 2 rows) · kept no table yet');
  });
});
