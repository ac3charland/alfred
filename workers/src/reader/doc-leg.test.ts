import { type FetchInit, type FetchInput, spyOnFetch } from '../fetch-stub';
import { runDocLeg } from './doc-leg';
import type { DocSummary } from './doc-prompt';
import * as summarize from './summarize';
import type { ReaderEnv, SummaryOutcome } from './types';

const NULL: unknown = JSON.parse('null');
const NOW = new Date('2026-12-28T11:45:00.000Z');
const NOW_ISO = NOW.toISOString();

const env = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  GITHUB_TOKEN: 'pat-123',
} as ReaderEnv;

const CONTEXT = { now: NOW, slots: 1, dailyCap: 20, model: 'claude-sonnet-5-5', apiKey: 'sk-test' };

const SUMMARY: DocSummary = {
  gist: 'Yes, behind a dispatcher.',
  action_items: [{ title: 'Spike: can it call itself?', notes: 'Probe it.' }],
};

/** One due row as PostgREST returns it: a finished spike whose text and date are already known. */
function docRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'doc-1',
    kind: 'spike',
    state: 'merged',
    path: 'docs/spikes/crons.md',
    title: NULL,
    pr_url: 'https://github.com/o/r/pull/7',
    pr_updated_at: '2026-12-24T12:00:00+00:00',
    body: NULL,
    sha: 'blob-1',
    needs_fetch: false,
    landed_at: '2026-12-24T12:00:00+00:00',
    summary_state: 'pending',
    attempts: 0,
    project: { name: 'alfred', repo_owner: 'o', repo_name: 'r' },
    story: {
      ref: 'ALF-351',
      spec_markdown: '# Crons\n\nYes.',
      item: { title: 'Spike: Consolidate the crons' },
    },
    ...overrides,
  };
}

const UNFETCHED = {
  sha: NULL,
  needs_fetch: true,
  story: { ref: 'ALF-351', spec_markdown: NULL, item: { title: 'Spike: Consolidate the crons' } },
};

interface World {
  due?: Record<string, unknown>[];
  /** What the second read finds: a document with something to do besides a summary. */
  dueUnsummarised?: Record<string, unknown>[];
  callsToday?: number;
  leased?: number;
  file?: () => Response;
  commits?: () => Response;
  /** What storing the text returns; every column null is a newer landing having won. */
  stored?: Record<string, unknown>;
}

interface Call {
  method: string;
  url: URL;
  body: Record<string, unknown> | undefined;
}

function harness(world: World = {}): Call[] {
  const calls: Call[] = [];
  spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
    const url = new URL(input as string);
    const method = init?.method ?? 'GET';
    const body =
      init?.body === undefined
        ? undefined
        : (JSON.parse(init.body as string) as Record<string, unknown>);
    calls.push({ method, url, body });

    if (url.hostname === 'api.github.com') {
      const respond = url.pathname.includes('/commits')
        ? (world.commits ??
          (() => Response.json([{ commit: { committer: { date: '2026-12-01T09:00:00Z' } } }])))
        : (world.file ??
          (() =>
            Response.json({ content: btoa('# New text'), encoding: 'base64', sha: 'blob-2' })));
      return Promise.resolve(respond());
    }
    if (url.pathname.endsWith('/rpc/store_project_doc_text')) {
      return Promise.resolve(
        Response.json(world.stored ?? { id: 'doc-1', summary_state: 'pending', attempts: 0 }),
      );
    }
    if (method === 'PATCH') {
      const lease = url.searchParams.has('or');
      const rows = lease ? (world.leased ?? 1) : 1;
      return Promise.resolve(Response.json(Array.from({ length: rows }, () => ({ id: 'doc-1' }))));
    }
    if (url.searchParams.has('model_called_at')) {
      return Promise.resolve(
        new Response('[]', {
          headers: { 'Content-Range': `0-0/${String(world.callsToday ?? 0)}` },
        }),
      );
    }
    const wantsSummaries = url.searchParams.get('and')?.includes('summary_state') === true;
    return Promise.resolve(
      Response.json((wantsSummaries ? world.due : world.dueUnsummarised) ?? []),
    );
  });
  return calls;
}

const DONE: SummaryOutcome<DocSummary> = { kind: 'done', summary: SUMMARY };

function mockModel(outcome: SummaryOutcome<DocSummary> = DONE) {
  return jest.spyOn(summarize, 'requestSummary').mockResolvedValue(outcome);
}

/** Each call as `METHOD table-or-path`, which is all an order assertion needs. */
const trail = (calls: Call[]): string[] =>
  calls.map(({ method, url }) => `${method} ${url.pathname.split('/').slice(-1).join('')}`);

/** The write that ended the pass. */
const lastPatch = (calls: Call[]): Call | undefined =>
  calls.findLast(({ method }) => method === 'PATCH');

describe('runDocLeg — when it runs', () => {
  it('spends nothing without a GitHub token or a free slot', async () => {
    const calls = harness({ due: [docRow()] });
    const { GITHUB_TOKEN: _token, ...tokenless } = env;
    expect(await runDocLeg(tokenless, CONTEXT)).toEqual({
      ran: false,
      report: { skipped: 'unconfigured' },
    });
    expect(await runDocLeg(env, { ...CONTEXT, slots: 0 })).toEqual({
      ran: false,
      report: { skipped: 'no free slot' },
    });
    expect(calls).toEqual([]);
  });

  it('asks for the newest listed document with work left and no live lease', async () => {
    const calls = harness();
    expect(await runDocLeg(env, CONTEXT)).toEqual({ ran: false, report: { skipped: 'none due' } });
    expect(calls).toHaveLength(1);
    const query = calls[0]?.url.searchParams;
    expect(query?.get('state')).toBe('neq.closed');
    expect(query?.get('attempts')).toBe('lt.3');
    expect(query?.get('and')).toBe(
      '(or(landed_at.is.null,needs_fetch.is.true,summary_state.eq.pending),' +
        'or(summarizing_since.is.null,summarizing_since.lt.2026-12-28T11:30:00.000Z))',
    );
    expect(query?.get('order')).toMatch(/^landed_at\.desc\.nullslast,/);
    expect(query?.get('limit')).toBe('1');
  });

  it('leaves a document another tick has just taken', async () => {
    harness({ due: [docRow()], leased: 0 });
    const model = mockModel();
    expect(await runDocLeg(env, CONTEXT)).toEqual({ ran: true, report: { skipped: 'taken' } });
    expect(model).not.toHaveBeenCalled();
  });
});

describe('runDocLeg — summarising findings', () => {
  it('summarises stored text without asking GitHub for anything', async () => {
    const calls = harness({ due: [docRow()] });
    const model = mockModel();

    const { ran, report } = await runDocLeg(env, CONTEXT);

    expect(ran).toBe(true);
    expect(report).toEqual({ doc: 'ALF-351', fetched: false, outcome: 'summarized', failures: [] });
    const [request, config] = model.mock.calls[0] ?? [];
    expect(request?.user).toContain('Question: Consolidate the crons\n');
    expect(request?.user).toContain('# Crons\n\nYes.');
    expect(config).toEqual({ apiKey: 'sk-test', model: 'claude-sonnet-5-5' });

    expect(calls.some(({ url }) => url.hostname === 'api.github.com')).toBe(false);
    const final = lastPatch(calls);
    // Only while this tick still holds the row: a landing of new text clears the lease.
    expect(final?.url.searchParams.get('summarizing_since')).toBe(`eq.${NOW_ISO}`);
    expect(final?.body).toEqual({
      gist: SUMMARY.gist,
      action_items: SUMMARY.action_items,
      summary_state: 'done',
      summarized_at: NOW_ISO,
      model_called_at: NOW_ISO,
      model: 'claude-sonnet-5-5',
      prompt_version: 1,
      last_error: NULL,
      summarizing_since: NULL,
    });
  });

  it('fetches, dates, stores and summarises an undated document in eight requests', async () => {
    const calls = harness({ due: [docRow({ ...UNFETCHED, landed_at: NULL })] });
    const model = mockModel();

    const { report } = await runDocLeg(env, CONTEXT);

    expect(report).toMatchObject({ fetched: true, outcome: 'summarized', failures: [] });
    expect(trail(calls)).toEqual([
      'GET project_docs',
      'PATCH project_docs',
      'GET crons.md',
      'GET commits',
      'POST store_project_doc_text',
      'GET project_docs',
      'PATCH project_docs',
    ]);
    // The due read is the tick's own; the model call may be sent twice.
    expect(calls.length - 1 + 2 * model.mock.calls.length).toBe(8);

    const [file, commits, stored] = calls.slice(2);
    // The default branch: no ref at all.
    expect(file?.url.href).toBe('https://api.github.com/repos/o/r/contents/docs/spikes/crons.md');
    expect(commits?.url.searchParams.get('path')).toBe('docs/spikes/crons.md');
    expect(commits?.url.searchParams.get('per_page')).toBe('1');
    expect(stored?.body).toEqual({
      p_id: 'doc-1',
      p_state: 'merged',
      p_pr_updated_at: '2026-12-24T12:00:00+00:00',
      p_sha: 'blob-2',
      p_body: '# New text',
      p_gist: NULL,
      p_landed_at: '2026-12-01T09:00:00Z',
    });
    expect(model.mock.calls[0]?.[0].user).toContain('# New text');
  });

  it('names a document from before tickets by its file', async () => {
    harness({ due: [docRow({ title: 'Outbound notifications', body: 'Telegram.', story: NULL })] });
    const model = mockModel();
    const { report } = await runDocLeg(env, CONTEXT);
    expect(report).toMatchObject({ doc: 'docs/spikes/crons.md', outcome: 'summarized' });
    expect(model.mock.calls[0]?.[0].user).toContain(
      'Ticket: none\nQuestion: Outbound notifications',
    );
  });
});

describe('runDocLeg — specs', () => {
  const spec = {
    kind: 'spec',
    path: 'docs/specs/ALF-9.html',
    summary_state: 'none',
    landed_at: NULL,
  };

  it("takes a merged spec's date and its own change sentence, and never calls the model", async () => {
    const calls = harness({
      due: [
        docRow({
          ...spec,
          story: { ref: 'ALF-9', spec_markdown: '<p id="change">It lists.</p>', item: NULL },
        }),
      ],
      stored: { id: 'doc-1', summary_state: 'none', attempts: 0 },
    });
    const model = mockModel();

    const { report } = await runDocLeg(env, CONTEXT);

    expect(report).toMatchObject({ doc: 'ALF-9', outcome: 'stored', fetched: false });
    expect(model).not.toHaveBeenCalled();
    const stored = calls.find(({ url }) => url.pathname.includes('/rpc/'));
    expect(stored?.body).toMatchObject({
      p_sha: NULL,
      p_body: NULL,
      p_gist: 'It lists.',
      p_landed_at: '2026-12-01T09:00:00Z',
    });
    expect(calls.some(({ url }) => url.searchParams.has('model_called_at'))).toBe(false);
    expect(lastPatch(calls)?.body).toEqual({ summarizing_since: NULL });
  });

  it('still takes the change sentence when GitHub cannot date the file', async () => {
    const calls = harness({
      due: [
        docRow({
          ...spec,
          landed_at: NULL,
          story: { ref: 'ALF-9', spec_markdown: '<p id="change">It lists.</p>', item: NULL },
        }),
      ],
      commits: () => Response.json([]),
      stored: { id: 'doc-1', summary_state: 'none', attempts: 0 },
    });
    await runDocLeg(env, CONTEXT);
    const stored = calls.find(({ url }) => url.pathname.includes('/rpc/'));
    expect(stored?.body).toMatchObject({ p_gist: 'It lists.', p_landed_at: NULL, p_sha: NULL });
    expect(lastPatch(calls)?.body).toEqual({ attempts: 1, summarizing_since: NULL });
  });

  it("reads a spec in review from its PR's head", async () => {
    const calls = harness({
      due: [
        docRow({ ...spec, ...UNFETCHED, state: 'in_review', landed_at: '2026-12-24T12:00:00Z' }),
      ],
      stored: { id: 'doc-1', summary_state: 'none', attempts: 0 },
    });
    await runDocLeg(env, CONTEXT);
    const file = calls.find(({ url }) => url.pathname.includes('/contents/'));
    expect(file?.url.searchParams.get('ref')).toBe('refs/pull/7/head');
  });
});

describe('runDocLeg — the daily ceiling', () => {
  it('counts the calls made since midnight UTC', async () => {
    const calls = harness({ due: [docRow()], callsToday: 19 });
    const model = mockModel();
    await runDocLeg(env, CONTEXT);
    expect(model).toHaveBeenCalledTimes(1);
    const count = calls.find(({ url }) => url.searchParams.has('model_called_at'));
    expect(count?.url.searchParams.get('model_called_at')).toBe('gte.2026-12-28T00:00:00.000Z');
  });

  it('passes over a document waiting only for its summary, for one that needs its text', async () => {
    const calls = harness({
      due: [docRow()],
      dueUnsummarised: [docRow({ id: 'doc-2', ...UNFETCHED, landed_at: NULL })],
      callsToday: 20,
    });
    const model = mockModel();

    const { ran, report } = await runDocLeg(env, CONTEXT);

    expect(model).not.toHaveBeenCalled();
    expect(ran).toBe(true);
    expect(report).toMatchObject({ outcome: 'stored', fetched: true });
    expect(lastPatch(calls)?.url.searchParams.get('id')).toBe('eq.doc-2');
    // No dearer than a summary: nine with the tick's own read, and the ceiling is counted once.
    expect(calls.length).toBeLessThanOrEqual(9);
    expect(calls.filter(({ url }) => url.searchParams.has('model_called_at'))).toHaveLength(1);
  });

  it('says so when every document left is waiting for tomorrow', async () => {
    harness({ due: [docRow()], callsToday: 20 });
    expect(await runDocLeg(env, CONTEXT)).toEqual({ ran: true, report: { skipped: 'capped' } });
  });
});

describe('runDocLeg — failures', () => {
  it.each([
    [404, {}, 'counted'],
    [403, {}, 'counted'],
    [401, {}, 'uncounted'],
    [403, { 'X-RateLimit-Remaining': '0' }, 'uncounted'],
    [429, {}, 'uncounted'],
    [502, {}, 'uncounted'],
  ] as const)('files a %i from GitHub (%j) as %s', async (status, headers, outcome) => {
    const calls = harness({
      due: [docRow(UNFETCHED)],
      file: () => new Response('no', { status, headers }),
    });
    const model = mockModel();
    const { report } = await runDocLeg(env, CONTEXT);
    expect(report).toMatchObject({ outcome, failures: [`GitHub answered ${String(status)}`] });
    expect(model).not.toHaveBeenCalled();
    const patch = lastPatch(calls)?.body;
    expect(patch).toMatchObject({ summarizing_since: NULL });
    expect(patch?.['attempts']).toBe(outcome === 'counted' ? 1 : undefined);
    expect(patch).not.toHaveProperty('summary_state');
  });

  it("ends a spike's summary as failed on the third counted failure", async () => {
    const calls = harness({
      due: [docRow({ ...UNFETCHED, attempts: 2 })],
      file: () => new Response('no', { status: 404 }),
    });
    await runDocLeg(env, CONTEXT);
    expect(lastPatch(calls)?.body).toMatchObject({ attempts: 3, summary_state: 'failed' });
  });

  it('still summarises a document whose date GitHub cannot give, and charges it an attempt', async () => {
    const calls = harness({
      due: [docRow({ landed_at: NULL })],
      commits: () => Response.json([]),
    });
    mockModel();
    const { report } = await runDocLeg(env, CONTEXT);
    expect(report).toMatchObject({
      outcome: 'summarized',
      failures: ['GitHub has no commit for the file'],
    });
    expect(lastPatch(calls)?.body).toMatchObject({ summary_state: 'done', attempts: 1 });
    // Nothing was learned, so there was nothing to store.
    expect(calls.some(({ url }) => url.pathname.includes('/rpc/'))).toBe(false);
  });

  it('stops when a newer version landed while it was reading this one', async () => {
    const calls = harness({
      due: [docRow(UNFETCHED)],
      stored: { id: NULL, summary_state: NULL, attempts: NULL },
    });
    const model = mockModel();
    const { report } = await runDocLeg(env, CONTEXT);
    expect(report).toMatchObject({ outcome: 'superseded' });
    expect(model).not.toHaveBeenCalled();
    expect(lastPatch(calls)?.body).toEqual({ summarizing_since: NULL });
  });

  it.each([
    [
      { kind: 'refused', explanation: 'no' },
      { summary_state: 'refused', last_error: 'no', model_called_at: NOW_ISO },
    ],
    [
      { kind: 'counted', error: 'schema' },
      { attempts: 1, last_error: 'schema', model_called_at: NOW_ISO },
    ],
    [
      { kind: 'uncounted', error: '529' },
      { last_error: '529', model_called_at: NOW_ISO },
    ],
    // The deploy's fault, so the document is charged nothing.
    [{ kind: 'systemic', reason: 'credentials', error: '401' }, {}],
  ] as const)('records %j', async (outcome, updates) => {
    const calls = harness({ due: [docRow()] });
    mockModel(outcome);
    await runDocLeg(env, CONTEXT);
    expect(lastPatch(calls)?.body).toEqual({ ...updates, summarizing_since: NULL });
  });

  it('reports a database failure as its own, and never throws', async () => {
    spyOnFetch().mockResolvedValue(new Response('boom', { status: 500 }));
    const { ran, report } = await runDocLeg(env, CONTEXT);
    expect(ran).toBe(true);
    expect(report).toMatchObject({ failures: [expect.stringContaining('GET project_docs')] });
  });
});
