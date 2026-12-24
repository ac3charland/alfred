import { gitHubClient } from './github.ts';

interface Request {
  url: string;
  method: string | undefined;
  contentType: string | null;
  body: unknown;
}

function client(respond: (url: string) => unknown, status = 200) {
  const requests: Request[] = [];
  const github = gitHubClient({
    apiUrl: 'https://api.test',
    repo: 'o/r',
    token: 't',
    base: 'main',
    fetch: (input, init) => {
      const url = input as string;
      const body = init?.body as string | undefined;
      requests.push({
        url,
        method: init?.method,
        contentType: new Headers(init?.headers).get('content-type'),
        body: body === undefined ? undefined : JSON.parse(body),
      });
      return Promise.resolve(Response.json(respond(url), { status }));
    },
  });
  return { github, requests };
}

describe('gitHubClient', () => {
  it('reads every page of open pull requests into the base branch', async () => {
    const all = Array.from({ length: 101 }, (_, index) => ({
      number: index + 1,
      head: { sha: `sha${String(index + 1)}` },
    }));
    const { github, requests } = client((url) =>
      url.endsWith('&page=1') ? all.slice(0, 100) : all.slice(100),
    );
    const pulls = await github.openPulls();
    expect(pulls).toHaveLength(101);
    expect(pulls.at(-1)).toEqual({ number: 101, sha: 'sha101' });
    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toContain('state=open&base=main');
  });

  it('takes the newest conclusion, and none when the commit has no such check', async () => {
    const runs = [
      { id: 5, conclusion: 'failure' },
      { id: 9, conclusion: 'success' },
    ];
    const { github, requests } = client(() => ({ check_runs: runs }));
    await expect(github.lastConclusion('abc')).resolves.toBe('success');
    expect(requests[0]?.url).toContain('/commits/abc/check-runs?check_name=merge-conflict');
    const none = client(() => ({ check_runs: [] }));
    await expect(none.github.lastConclusion('abc')).resolves.toBeUndefined();
  });

  it('posts a completed check run on the commit', async () => {
    const { github, requests } = client(() => ({}));
    await github.createCheck({ sha: 'abc', conclusion: 'failure', title: 'T', summary: 'S' });
    expect(requests).toEqual([
      {
        url: 'https://api.test/repos/o/r/check-runs',
        method: 'POST',
        contentType: 'application/json',
        body: {
          name: 'merge-conflict',
          head_sha: 'abc',
          status: 'completed',
          conclusion: 'failure',
          output: { title: 'T', summary: 'S' },
        },
      },
    ]);
  });

  it('throws on an error response', async () => {
    const { github } = client(() => ({}), 403);
    await expect(github.openPulls()).rejects.toThrow('GitHub answered 403');
  });
});
