/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
/**
 * The Reader module's client wrappers, pinned at the seam they exist for: which path each one
 * calls, with which method and body, and what it hands back. The wrappers are the contract the
 * stores are written against, so a renamed route or a dropped body key fails here rather than in
 * a browser.
 */
import {
  createReaderPublication,
  deleteDigestPause,
  fetchCommsSnapshot,
  fetchReaderCandidates,
  fetchReaderHealth,
  fetchReaderPublications,
  fetchWikiIngestPull,
  fetchWikiPageBody,
  fetchWikiPages,
  getLocVelocity,
  getPrRatio,
  moveCode,
  moveCodeInProject,
  putDigestPause,
  reorderCode,
  searchWikiBodies,
  sendItemsToWiki,
  sendReaderPicksToWiki,
  sendReaderPostToInstapaper,
  updateReaderPublication,
} from './api-client';
import { deploymentGate } from './deployment';
import {
  makeReaderCandidate,
  makeReaderHealth,
  makeReaderPost,
  makeReaderPublication,
  makeReaderPublicationListItem,
  resetReaderFixtureClock,
} from './reader/fixtures';
import { makeWikiPage, makeWikiSync, resetWikiFixtureClock, toWikiIndexRow } from './wiki/fixtures';

const PUBLICATION_ID = '22222222-2222-4222-8222-222222222222';

const originalFetch = globalThis.fetch;

/** Stub `fetch` with one JSON response and return the mock, so a test can read the call back. */
function stubFetch(payload: unknown): jest.Mock {
  const mock = jest.fn().mockResolvedValue(Response.json(payload, { status: 200 }));
  globalThis.fetch = mock;
  return mock;
}

/** The path and the parsed init of the one recorded request. */
function requested(mock: jest.Mock): { path: string; method: string; body: unknown } {
  const [path, init] = mock.mock.calls[0] as [string, RequestInit | undefined];
  return {
    path,
    method: init?.method ?? 'GET',
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  };
}

beforeEach(() => {
  resetReaderFixtureClock();
  resetWikiFixtureClock();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('fetchReaderPublications', () => {
  it('reads the roster from the publications route', async () => {
    const roster = [makeReaderPublicationListItem('Second Thoughts')];
    const spy = stubFetch(roster);

    await expect(fetchReaderPublications()).resolves.toEqual(roster);
    expect(requested(spy)).toMatchObject({ path: '/api/reader/publications', method: 'GET' });
  });
});

describe('createReaderPublication', () => {
  it('posts the handle and name and hands back the stored row', async () => {
    const saved = makeReaderPublication('Example Weekly', { handle: 'news@example.com' });
    const spy = stubFetch(saved);

    await expect(
      createReaderPublication({ handle: 'news@example.com', name: 'Example Weekly' }),
    ).resolves.toEqual(saved);
    expect(requested(spy)).toEqual({
      path: '/api/reader/publications',
      method: 'POST',
      body: { handle: 'news@example.com', name: 'Example Weekly' },
    });
  });
});

describe('updateReaderPublication', () => {
  it('patches the one publication by id, sending only the keys it was given', async () => {
    const saved = makeReaderPublication('Example Weekly', { enabled: false });
    const spy = stubFetch(saved);

    await expect(updateReaderPublication(PUBLICATION_ID, { enabled: false })).resolves.toEqual(
      saved,
    );
    expect(requested(spy)).toEqual({
      path: `/api/reader/publications/${PUBLICATION_ID}`,
      method: 'PATCH',
      body: { enabled: false },
    });
  });
});

describe('fetchReaderCandidates', () => {
  it('reads the candidates from the roster route’s own segment', async () => {
    const candidates = [makeReaderCandidate('news@example.com')];
    const spy = stubFetch(candidates);

    await expect(fetchReaderCandidates()).resolves.toEqual(candidates);
    expect(requested(spy)).toMatchObject({
      path: '/api/reader/publications/candidates',
      method: 'GET',
    });
  });
});

describe('fetchReaderHealth', () => {
  it('reads the snapshot the health surface is derived from', async () => {
    const snapshot = { health: makeReaderHealth('live'), account: undefined };
    const spy = stubFetch(snapshot);

    await expect(fetchReaderHealth()).resolves.toEqual(snapshot);
    expect(requested(spy)).toMatchObject({ path: '/api/reader/health', method: 'GET' });
  });
});

describe('fetchWikiPages', () => {
  it('reads the whole index plus the sync row from the pages route', async () => {
    const seed = {
      pages: [toWikiIndexRow(makeWikiPage('wiki/concepts/habit-stacking.md'))],
      sync: makeWikiSync(),
    };
    const spy = stubFetch(seed);

    await expect(fetchWikiPages()).resolves.toEqual(seed);
    expect(requested(spy)).toMatchObject({ path: '/api/wiki/pages', method: 'GET' });
  });
});

describe('fetchWikiIngestPull', () => {
  it('reads the latest ingest PR from its route', async () => {
    const answer = {
      pull: { number: 8, url: 'https://github.com/o/n/pull/8', state: 'open' as const },
    };
    const spy = stubFetch(answer);

    await expect(fetchWikiIngestPull()).resolves.toEqual(answer);
    expect(requested(spy)).toMatchObject({ path: '/api/wiki/ingest-pull', method: 'GET' });
  });
});

describe('fetchWikiPageBody', () => {
  it('reads one page body from the page route, encoding the path in the query', async () => {
    const body = { path: 'wiki/concepts/spaced page.md', blob_oid: 'b1', body: '# Spaced page' };
    const spy = stubFetch(body);

    await expect(fetchWikiPageBody('wiki/concepts/spaced page.md')).resolves.toEqual(body);
    expect(requested(spy)).toMatchObject({
      path: '/api/wiki/page?path=wiki%2Fconcepts%2Fspaced%20page.md',
      method: 'GET',
    });
  });
});

describe('searchWikiBodies', () => {
  it('reads ranked hits from the search route, encoding the query', async () => {
    const hits = [
      { path: 'wiki/concepts/habit-stacking.md', snippet: '\u0002habit\u0003', rank: 1 },
    ];
    const spy = stubFetch(hits);

    await expect(searchWikiBodies('habit stacking')).resolves.toEqual(hits);
    expect(requested(spy)).toMatchObject({
      path: '/api/wiki/search?q=habit%20stacking',
      method: 'GET',
    });
  });
});

describe('sendReaderPicksToWiki', () => {
  it('posts the picked bullets to the post’s wiki route and hands back the updated row', async () => {
    const saved = {
      id: 'post-1',
      wiki_sent_ideas: ['A new habit needs an existing cue.'],
      wiki_sent_evidence: ['Lally et al. (2010): median 66 days.'],
    };
    const spy = stubFetch(saved);

    await expect(
      sendReaderPicksToWiki('post-1', {
        ideas: ['A new habit needs an existing cue.'],
        evidence: ['Lally et al. (2010): median 66 days.'],
      }),
    ).resolves.toEqual(saved);
    expect(requested(spy)).toEqual({
      path: '/api/reader/posts/post-1/wiki',
      method: 'POST',
      body: {
        ideas: ['A new habit needs an existing cue.'],
        evidence: ['Lally et al. (2010): median 66 days.'],
      },
    });
  });
});

describe('sendItemsToWiki', () => {
  it('posts the dispatched ids to the items route and hands back the ones sent', async () => {
    const sent = { sent: ['11111111-1111-4111-8111-111111111111'] };
    const spy = stubFetch(sent);

    await expect(
      sendItemsToWiki({ ids: ['11111111-1111-4111-8111-111111111111'] }),
    ).resolves.toEqual(sent);
    expect(requested(spy)).toEqual({
      path: '/api/wiki/items',
      method: 'POST',
      body: { ids: ['11111111-1111-4111-8111-111111111111'] },
    });
  });
});

describe('sendReaderPostToInstapaper', () => {
  const POST_ID = '33333333-3333-4333-8333-333333333333';

  it('posts to the row’s own instapaper segment, with no body, and hands back the stamped row', async () => {
    const { text: _text, html: _html, ...row } = makeReaderPost(PUBLICATION_ID, { id: POST_ID });
    const spy = stubFetch(row);

    await expect(sendReaderPostToInstapaper(POST_ID)).resolves.toEqual(row);
    expect(requested(spy)).toEqual({
      path: `/api/reader/posts/${POST_ID}/instapaper`,
      method: 'POST',
      body: undefined,
    });
  });

  it('throws the route’s own sentence as an ApiError, for the toast to say', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(
        Response.json({ error: 'This publication has opted out of Instapaper' }, { status: 422 }),
      );

    await expect(sendReaderPostToInstapaper(POST_ID)).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      detail: 'This publication has opted out of Instapaper',
    });
  });
});

/** Answer one snapshot read, recording the path it was asked for. */
function stubSnapshotRead(): jest.Mock<Promise<Response>, [string]> {
  const fetchMock = jest.fn<Promise<Response>, [string]>(() => Promise.resolve(Response.json({})));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('the Backlog priority writes (ALF-250)', () => {
  // The store sends priority writes one at a time, so a request that never answered would hold
  // every later nudge behind it for the rest of the session.
  it.each([
    ['reorderCode', () => reorderCode('ALF-1', 'ALF-2')],
    ['moveCode', () => moveCode('ALF-1', true)],
    ['moveCodeInProject', () => moveCodeInProject('ALF-1', false)],
  ])(
    '%s gives up after 15s, so a hung write fails rather than stalling the queue',
    async (_name, write) => {
      const timeout = new AbortController();
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
      globalThis.fetch = jest.fn(
        (_path: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation timed out.', 'TimeoutError'));
            });
          }),
      ) as unknown as typeof fetch;

      const sent = write();
      timeout.abort();

      await expect(sent).rejects.toThrow('timed out');
      expect(timeoutSpy).toHaveBeenCalledWith(15_000);
      timeoutSpy.mockRestore();
    },
  );
});

describe('fetchCommsSnapshot', () => {
  it('asks for the shelf size alone when nothing is being watched', async () => {
    const fetchMock = stubSnapshotRead();

    await fetchCommsSnapshot(50);

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/comms/snapshot?shelf=50');
  });

  it('asks for the rows being watched as one comma-separated list', async () => {
    const fetchMock = stubSnapshotRead();

    await fetchCommsSnapshot(100, ['id-a', 'id-b']);

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/comms/snapshot?shelf=100&watch=id-a,id-b');
  });

  it('leaves `watch` off entirely for an empty list', async () => {
    const fetchMock = stubSnapshotRead();

    await fetchCommsSnapshot(50, []);

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/comms/snapshot?shelf=50');
  });

  it('gives up after 15s, so a hung read fails rather than holding the view', async () => {
    const timeout = new AbortController();
    const timeoutSpy = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    // A server that never answers: only the signal ends the request.
    globalThis.fetch = jest.fn(
      (_path: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation timed out.', 'TimeoutError'));
          });
        }),
    ) as unknown as typeof fetch;

    const read = fetchCommsSnapshot(50);
    timeout.abort();

    await expect(read).rejects.toThrow('timed out');
    expect(timeoutSpy).toHaveBeenCalledWith(15_000);
    timeoutSpy.mockRestore();
  });
});

describe('the morning digest pause', () => {
  it('puts the resume date and hands back the stored row', async () => {
    const row = { paused_at: '2026-12-04T12:00:00.000Z', resume_on: '2026-12-07' };
    const spy = stubFetch(row);

    await expect(putDigestPause('2026-12-07')).resolves.toEqual(row);
    expect(requested(spy)).toEqual({
      path: '/api/digest-pause',
      method: 'PUT',
      body: { resume_on: '2026-12-07' },
    });
  });

  it('deletes the pause, reading the empty 204 as success', async () => {
    const spy = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    globalThis.fetch = spy;

    await expect(deleteDigestPause()).resolves.toBeUndefined();
    expect(requested(spy)).toMatchObject({ path: '/api/digest-pause', method: 'DELETE' });
  });

  it('throws when the delete fails', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(Response.json({ error: 'no' }, { status: 500 }));

    await expect(deleteDigestPause()).rejects.toThrow(/500/);
  });
});

describe('the deployment gate (ALF-297)', () => {
  it.each([
    ['an ordinary read', () => fetchWikiPages()],
    ['the PR ratio', () => getPrRatio()],
    ['the lines-changed velocity', () => getLocVelocity()],
  ])('hands over %s only once the gate opens', async (_name, read) => {
    stubFetch({});
    const opens: (() => void)[] = [];
    jest.spyOn(deploymentGate, 'ready').mockReturnValue(
      new Promise<void>((resolve) => {
        opens.push(resolve);
      }),
    );
    const landed = jest.fn();
    const pending = read().then(landed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(landed).not.toHaveBeenCalled();
    for (const open of opens) open();
    await pending;
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('answers a write without waiting, but has a reload wait for it', async () => {
    stubFetch([]);
    const ready = jest.spyOn(deploymentGate, 'ready');
    const track = jest.spyOn(deploymentGate, 'trackWrite');
    await reorderCode('ALF-1', 'ALF-2');
    expect(track).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });
});
