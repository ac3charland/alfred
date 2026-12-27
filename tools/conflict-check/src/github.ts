import { CHECK_NAME } from './check.ts';
import type { GitHub, Pull } from './check.ts';

const PAGE_SIZE = 100;

export interface GitHubConfig {
  apiUrl: string;
  /** `owner/name`. */
  repo: string;
  token: string;
  /** Only pull requests into this branch. */
  base: string;
  fetch?: typeof globalThis.fetch;
}

/** The fields read from a pull request in GitHub's list. */
interface PullPayload {
  number: number;
  /** `repo` is null when the fork it came from has been deleted. */
  head: { ref: string; repo: { full_name: string } | null };
  auto_merge: object | null;
}

/** The GitHub REST calls behind {@link GitHub}, authenticated with the workflow's token. */
export function gitHubClient(config: GitHubConfig): GitHub {
  const { apiUrl, repo, token, base, fetch = globalThis.fetch } = config;

  async function call(path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${apiUrl}/repos/${repo}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw new Error(`GitHub answered ${String(response.status)} for ${path}`);
    }
    return response.json();
  }

  return {
    async openPulls() {
      const pulls: Pull[] = [];
      for (let page = 1; ; page++) {
        const query = `state=open&base=${encodeURIComponent(base)}&per_page=${String(PAGE_SIZE)}&page=${String(page)}`;
        const batch = (await call(`pulls?${query}`)) as PullPayload[];
        pulls.push(
          ...batch.map(({ number, head, auto_merge }) => ({
            number,
            branch: head.ref,
            sameRepo: head.repo?.full_name === repo,
            autoMerge: auto_merge !== null,
          })),
        );
        if (batch.length < PAGE_SIZE) return pulls;
      }
    },

    async lastConclusion(sha) {
      const found = (await call(
        `commits/${sha}/check-runs?check_name=${CHECK_NAME}&filter=latest`,
      )) as { check_runs: { id: number; conclusion: string | null }[] };
      const newest = found.check_runs.toSorted((a, b) => b.id - a.id)[0];
      return newest?.conclusion ?? undefined;
    },

    async createCheck({ sha, conclusion, title, summary }) {
      await call('check-runs', {
        name: CHECK_NAME,
        head_sha: sha,
        status: 'completed',
        conclusion,
        output: { title, summary },
      });
    },
  };
}
