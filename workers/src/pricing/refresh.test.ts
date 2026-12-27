import { readFileSync } from 'node:fs';
import path from 'node:path';

import { spyOnFetch } from '../fetch-stub';
import { PRICING_URL, runPriceRefresh } from './refresh';

const PAGE = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-2026-09-24.md'), 'utf8');
const ENV = { SUPABASE_URL: 'https://db.example.com', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
const NOW = new Date('2026-10-03T09:17:00Z');

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
  signal: AbortSignal | undefined;
}

/** Stub the page and the two REST calls; returns every request made. */
function stub({
  page = new Response(PAGE),
  latest = [] as unknown[],
  appended = [{ appended: true, changed: ['claude-opus-5-5'], repriced: 212 }] as unknown,
  rpcStatus = 200,
} = {}): Call[] {
  const calls: Call[] = [];
  spyOnFetch().mockImplementation((input, init) => {
    const url = input as string;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      signal: init?.signal ?? undefined,
    });
    if (url === PRICING_URL) return Promise.resolve(page.clone());
    if (url.includes('/rpc/append_model_prices')) {
      return Promise.resolve(Response.json(appended, { status: rpcStatus }));
    }
    return Promise.resolve(Response.json(latest));
  });
  return calls;
}

const LATEST = [
  { effective_from: '2026-10-02T09:17:03+00:00', rates: { 'claude-opus-5': { in: 5 } } },
];

describe('runPriceRefresh', () => {
  it('fetches the public page with no credentials and a timeout', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const calls = stub();

    await runPriceRefresh(ENV, NOW);

    const [page] = calls;
    expect(page?.url).toBe('https://platform.claude.com/docs/en/about-claude/pricing.md');
    expect(page?.method).toBe('GET');
    expect([...(page?.headers.keys() ?? [])]).toEqual(['accept']);
    expect(page?.headers.get('accept')).toBe('text/markdown');
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(page?.signal).toBe(timeout.mock.results[0]?.value);
  });

  it('appends the parsed table through append_model_prices', async () => {
    const calls = stub({ latest: LATEST });

    const summary = await runPriceRefresh(ENV, NOW);

    expect(calls[1]?.url).toBe(
      'https://db.example.com/rest/v1/model_price_history?select=effective_from%2Crates&order=effective_from.desc&limit=1',
    );
    expect(calls[2]?.url).toBe('https://db.example.com/rest/v1/rpc/append_model_prices');
    expect(calls[2]?.method).toBe('POST');
    expect(calls[2]?.headers.get('authorization')).toBe('Bearer service-key');
    expect(calls[2]?.body).toMatchObject({
      p_source: PRICING_URL,
      p_rates: { 'claude-opus-5-5': { in: 4, out: 20 } },
    });
    expect(summary).toEqual({
      outcome: 'appended',
      models: 18,
      changed: ['claude-opus-5-5'],
      repriced: 212,
    });
  });

  it('reports an unchanged table', async () => {
    stub({ appended: [{ appended: false, changed: [], repriced: 0 }] });

    expect(await runPriceRefresh(ENV, NOW)).toEqual({
      outcome: 'unchanged',
      models: 18,
      repriced: 0,
    });
  });

  it('writes nothing for a rejected page, and names the table it kept', async () => {
    const calls = stub({
      page: new Response(PAGE.replace('Cache hits and refreshes', 'Cache reads')),
      latest: LATEST,
    });

    const summary = await runPriceRefresh(ENV, NOW);

    expect(summary).toEqual({
      outcome: 'rejected',
      reason: 'header not found',
      kept: '2026-10-02',
    });
    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET']);
  });

  it('judges the page against the models already known', async () => {
    const rates = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { in: 1 }]));
    const calls = stub({ latest: [{ effective_from: '2026-10-02T09:17:03+00:00', rates }] });

    const summary = await runPriceRefresh(ENV, NOW);

    expect(summary).toMatchObject({ outcome: 'rejected', reason: '3 of 3 known models missing' });
    expect(calls).toHaveLength(2);
  });

  it.each([
    [
      'the page answering an error',
      { page: new Response('no', { status: 503 }) },
      'page fetch answered 503',
    ],
    [
      'the write failing',
      { rpcStatus: 500, appended: { message: 'boom' } },
      'Supabase POST rpc/append_model_prices failed: 500 {"message":"boom"}',
    ],
  ])('reports %s instead of throwing', async (_label, options, reason) => {
    stub(options);

    expect(await runPriceRefresh(ENV, NOW)).toEqual({ outcome: 'failed', reason });
  });

  it('keeps a failure to one short line, whatever the error body holds', async () => {
    stub({ rpcStatus: 502, appended: `<html>\n  <body>\n${'Bad gateway '.repeat(100)}</body>` });

    const summary = await runPriceRefresh(ENV, NOW);

    if (summary.outcome !== 'failed') throw new Error(summary.outcome);
    expect(summary.reason).not.toContain('\n');
    expect(summary.reason).toHaveLength(200);
    expect(summary.reason).toContain('failed: 502');
  });

  it('reports a network failure instead of throwing', async () => {
    spyOnFetch().mockRejectedValue(new TypeError('fetch failed'));

    expect(await runPriceRefresh(ENV, NOW)).toEqual({ outcome: 'failed', reason: 'fetch failed' });
  });
});
