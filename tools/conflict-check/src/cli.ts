import { checkPulls } from './check.ts';
import { fetchPull, gitIn, isBehind, pushUpdate, repoRoot, tryMerge } from './git.ts';
import { gitHubClient } from './github.ts';

/** A variable GitHub Actions sets, or the workflow passes. */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

const base = required('BASE_BRANCH');
const git = gitIn(repoRoot(process.cwd()));
const github = gitHubClient({
  apiUrl: required('GITHUB_API_URL'),
  repo: required('GITHUB_REPOSITORY'),
  token: required('GITHUB_TOKEN'),
  base,
});

const ok = await checkPulls({
  base,
  pulls: await github.openPulls(),
  github,
  // The checkout is the base branch.
  merge: (pull) => {
    const sha = fetchPull(git, pull);
    return { sha, ...tryMerge(git, 'HEAD', sha) };
  },
  // Set by the workflow when the checkout holds a key that may push.
  ...(process.env['CAN_UPDATE'] === 'true' && {
    update: {
      isBehind: (sha: string) => isBehind(git, 'HEAD', sha),
      push: (branch: string, head: string, tree: string) => {
        pushUpdate(git, { base: 'HEAD', baseName: base, head, branch, tree });
      },
    },
  }),
  log: (line) => {
    console.log(line);
  },
});
process.exitCode = ok ? 0 : 1;
