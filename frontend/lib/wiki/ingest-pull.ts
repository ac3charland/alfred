import 'server-only';

import type { WikiIngestPull } from '@/lib/types';

import type { WikiConfig } from './writer/config';

/** The branch each automatic ingest run takes as its lock, `claude/ingest-<timestamp>`. */
const INGEST_BRANCH_PREFIX = 'claude/ingest-';

/** The fields read from GitHub's pull request list. */
interface WirePull {
  number: number;
  html_url: string;
  state: string;
  merged_at: string | null;
  head: { ref: string; repo: { full_name: string } | null };
}

function stateOf(pull: WirePull): WikiIngestPull['state'] {
  if (pull.merged_at !== null) return 'merged';
  return pull.state === 'open' ? 'open' : 'closed';
}

/**
 * The most recently opened ingest PR in the wiki repo, in any state, or `null` when the newest
 * 100 PRs hold none. Only a branch in the repo itself counts, so a fork can't put its PR behind
 * the app's link by copying the branch name. Throws when GitHub can't be read.
 */
export async function fetchLatestIngestPull(
  config: WikiConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<WikiIngestPull | null> {
  const repo = `${config.owner}/${config.name}`;
  const response = await fetchImpl(
    `${config.apiUrl}/repos/${repo}/pulls?state=all&sort=created&direction=desc&per_page=100`,
    {
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'alfred-wiki',
      },
      cache: 'no-store',
    },
  );
  if (!response.ok) {
    throw new Error(`wiki: listing pull requests answered ${String(response.status)}`);
  }
  const pulls = (await response.json()) as WirePull[];
  const latest = pulls.find(
    (pull) =>
      pull.head.ref.startsWith(INGEST_BRANCH_PREFIX) &&
      pull.head.repo?.full_name.toLowerCase() === repo.toLowerCase(),
  );
  if (latest === undefined) return null;
  return { number: latest.number, url: latest.html_url, state: stateOf(latest) };
}
