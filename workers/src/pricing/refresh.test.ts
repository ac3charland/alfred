import { readFileSync } from 'node:fs';
import path from 'node:path';

import { type FetchInit, spyOnFetch } from '../fetch-stub';
import { priceRefreshLine, runPriceRefresh } from './refresh';

const PAGE = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-2026-09-24.md'), 'utf8');
const PAGE_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
const NOW = new Date('2026-10-03T09:17:00Z');

const LATEST = [
  {
    effective_from: '2026-10-02T09:17:00+00:00',
    rates: { 'claude-opus-5': {}, 'claude-haiku-4-5': {} },
  },
];

interface Stubbed {
  url: string;
  init: FetchInit;
}

/** Route each fetch: the page, the latest-entry read, then the append RPC. */
function stub({
  page = () => new Response(PAGE),
  latest = LATEST,
  rpc = () => Response.json([{ appended: true, changed: ['claude-opus-5-5'], repriced: 212 }]),
} = {}): Stubbed[] {
  const calls: Stubbed[] = [];
  spyOnFetch().mockImplementation((input, init) => {
    const url = input as string;
    calls.push({ url, init });
    if (url === PAGE_URL) return Promise.resolve(page());
    if (url.includes('/rpc/append_model_prices')) return Promise.resolve(rpc());
    return Promise.resolve(Response.json(latest));
  });
  return calls;
}

describe('runPriceRefresh', () => {
  it('appends a changed table and reports what was re-priced', async () => {
    const calls = stub();

    const line = priceRefreshLine(await runPriceRefresh(env, NOW));

    expect(line).toBe(
      'model prices: appended · 18 models, 1 changed (claude-opus-5-5) · repriced 212 sessions',
    );
    const rpc = calls.find((call) => call.url.endsWith('/rest/v1/rpc/append_model_prices'));
    const body = JSON.parse(rpc?.init?.body as string) as { p_rates: object; p_source: string };
    expect(Object.keys(body.p_rates)).toHaveLength(18);
    expect(body.p_source).toBe(PAGE_URL);
  });

  it('says when nothing changed', async () => {
    stub({ rpc: () => Response.json([{ appended: false, changed: [], repriced: 0 }]) });

    expect(priceRefreshLine(await runPriceRefresh(env, NOW))).toBe(
      'model prices: unchanged · 18 models · repriced 0 sessions',
    );
  });

  it('fetches the page with no credentials, cookies or anything but an Accept header', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const calls = stub();

    await runPriceRefresh(env, NOW);

    const page = calls.find((call) => call.url === PAGE_URL);
    expect(page?.init?.method ?? 'GET').toBe('GET');
    expect(page?.init?.headers).toStrictEqual({ Accept: 'text/markdown' });
    expect(timeout).toHaveBeenCalledWith(10_000);
  });

  it.each([
    [
      'a table it cannot trust',
      { page: () => new Response('# Pricing') },
      'model prices: rejected (header not found) · kept 2026-10-02 table',
    ],
    [
      'a page that fails to load',
      { page: () => new Response('down', { status: 503 }) },
      'model prices: rejected (HTTP 503) · kept 2026-10-02 table',
    ],
    [
      'a first fetch with nothing to keep',
      { page: () => new Response('# Pricing'), latest: [] },
      'model prices: rejected (header not found) · kept no table',
    ],
  ])('keeps the table on %s', async (_label, stubs, expected) => {
    const calls = stub(stubs);

    expect(priceRefreshLine(await runPriceRefresh(env, NOW))).toBe(expected);
    expect(calls.some((call) => call.url.includes('/rpc/'))).toBe(false);
  });

  it('names the models left unpriced for their prompt-size tiers', async () => {
    const tiered = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-tiered.md'), 'utf8');
    const calls = stub({ page: () => new Response(tiered) });

    expect(priceRefreshLine(await runPriceRefresh(env, NOW))).toBe(
      'model prices: appended · 22 models, 1 changed (claude-opus-5-5) · repriced 212 sessions · unpriced (tiered): claude-haiku-5-5',
    );
    const rpc = calls.find((call) => call.url.endsWith('/rest/v1/rpc/append_model_prices'));
    expect(JSON.parse(rpc?.init?.body as string)).toHaveProperty('p_tiered', ['claude-haiku-5-5']);
  });

  it('reports a database failure instead of throwing', async () => {
    stub({ rpc: () => new Response('boom', { status: 500 }) });

    expect(priceRefreshLine(await runPriceRefresh(env, NOW))).toBe(
      'model prices: failed (Supabase rpc append_model_prices failed: 500 boom)',
    );
  });
});
