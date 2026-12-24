import { checkPulls } from './check.ts';
import { fetchPull, gitIn, repoRoot, tryMerge } from './git.ts';
import { gitHubClient } from './github.ts';

/** A variable GitHub Actions sets, or the workflow passes. */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

const base = required('BASE_BRANCH');
// Set when one pull request was pushed; empty when the base branch was, which can affect them all.
const only = process.env['PR_NUMBER'] ?? '';
const git = gitIn(repoRoot(process.cwd()));
const github = gitHubClient({
  apiUrl: required('GITHUB_API_URL'),
  repo: required('GITHUB_REPOSITORY'),
  token: required('GITHUB_TOKEN'),
  base,
});

const ok = await checkPulls({
  base,
  pulls: only === '' ? await github.openPulls() : [Number(only)],
  github,
  // The checkout is the base branch.
  merge: (pull) => {
    const sha = fetchPull(git, pull);
    return { sha, ...tryMerge(git, 'HEAD', sha) };
  },
  log: (line) => {
    console.log(line);
  },
});
process.exitCode = ok ? 0 : 1;
