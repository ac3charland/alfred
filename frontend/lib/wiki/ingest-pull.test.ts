/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { fetchLatestIngestPull } from './ingest-pull';
import type { WikiConfig } from './writer/config';

jest.mock('server-only', () => ({}));

const CONFIG: WikiConfig = {
  owner: 'ac3charland',
  name: 'knowledge',
  token: 'secret-token',
  apiUrl: 'https://api.github.test',
};

interface WirePull {
  number: number;
  html_url: string;
  state: string;
  merged_at: string | null;
  head: { ref: string; repo: { full_name: string } | null };
}

function pull(number: number, ref: string, overrides: Partial<WirePull> = {}): WirePull {
  return {
    number,
    html_url: `https://github.com/ac3charland/knowledge/pull/${String(number)}`,
    state: 'open',
    merged_at: null,
    head: { ref, repo: { full_name: 'ac3charland/knowledge' } },
    ...overrides,
  };
}

function answering(body: unknown, status = 200) {
  return jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() =>
    Promise.resolve(Response.json(body, { status })),
  );
}

describe('fetchLatestIngestPull', () => {
  it('asks for every PR, newest first, with the wiki token', async () => {
    const fetchImpl = answering([]);

    await fetchLatestIngestPull(CONFIG, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.github.test/repos/ac3charland/knowledge/pulls?state=all&sort=created&direction=desc&per_page=100',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer secret-token' }) as unknown,
      }),
    );
  });

  it('takes the first ingest branch, skipping newer PRs from other branches', async () => {
    const fetchImpl = answering([
      pull(9, 'claude/tune-the-schema'),
      pull(8, 'claude/ingest-20261001-1200'),
      pull(7, 'claude/ingest-20260901-1200'),
    ]);

    await expect(fetchLatestIngestPull(CONFIG, fetchImpl)).resolves.toEqual({
      number: 8,
      url: 'https://github.com/ac3charland/knowledge/pull/8',
      state: 'open',
    });
  });

  it.each([
    ['merged', { state: 'closed', merged_at: '2026-10-01T00:00:00Z' }],
    ['closed', { state: 'closed', merged_at: null }],
  ])('reports a %s PR as such', async (state, overrides) => {
    const fetchImpl = answering([pull(8, 'claude/ingest-1', overrides)]);

    await expect(fetchLatestIngestPull(CONFIG, fetchImpl)).resolves.toMatchObject({ state });
  });

  it.each([
    ['a fork', { full_name: 'stranger/knowledge' }],
    ['a deleted fork', null],
  ])('ignores an ingest-named branch from %s', async (_name, repo) => {
    const fetchImpl = answering([
      pull(8, 'claude/ingest-1', { head: { ref: 'claude/ingest-1', repo } }),
    ]);

    await expect(fetchLatestIngestPull(CONFIG, fetchImpl)).resolves.toBeNull();
  });

  it('matches the repo name whatever its case', async () => {
    const fetchImpl = answering([pull(8, 'claude/ingest-1')]);

    await expect(
      fetchLatestIngestPull({ ...CONFIG, name: 'Knowledge' }, fetchImpl),
    ).resolves.toMatchObject({ number: 8 });
  });

  it('throws on a refusal, naming the status and never the token', async () => {
    const fetchImpl = answering({ message: 'no' }, 403);

    await expect(fetchLatestIngestPull(CONFIG, fetchImpl)).rejects.toThrow(
      'wiki: listing pull requests answered 403',
    );
  });
});
