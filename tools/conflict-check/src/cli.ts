import { checkPulls } from './check.ts';
import { conflictingFiles, gitIn, repoRoot } from './git.ts';
import { gitHubClient } from './github.ts';

/** A variable GitHub Actions sets, or the workflow passes. */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

const base = required('GITHUB_REF_NAME');
const git = gitIn(repoRoot(process.cwd()));

const ok = await checkPulls({
  base,
  github: gitHubClient({
    apiUrl: required('GITHUB_API_URL'),
    repo: required('GITHUB_REPOSITORY'),
    token: required('GITHUB_TOKEN'),
    base,
  }),
  // The checkout is the base branch as of this push. A pull request's commits, a fork's included,
  // are only reachable through its own ref.
  conflicts: ({ number, sha }) => {
    const fetched = git('fetch', '--quiet', 'origin', `refs/pull/${String(number)}/head`);
    if (fetched.status !== 0) throw new Error(`cannot fetch it: ${fetched.stderr.trim()}`);
    return conflictingFiles(git, 'HEAD', sha);
  },
  log: (line) => {
    console.log(line);
  },
});
process.exitCode = ok ? 0 : 1;
