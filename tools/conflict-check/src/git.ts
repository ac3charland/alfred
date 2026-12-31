import { spawnSync } from 'node:child_process';

export interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type Git = (...args: string[]) => GitResult;

export interface Merge {
  conflict: boolean;
  /** The conflicted paths. Empty for a conflict git pins on no file, such as a split directory. */
  files: string[];
}

/** Run git in `cwd`, printing non-ASCII paths as themselves rather than C-escaped. */
export function gitIn(cwd: string, env: NodeJS.ProcessEnv = process.env): Git {
  return (...args) =>
    spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, env, encoding: 'utf8' });
}

/** The top of the repository holding `cwd`. Git prints a merge's paths relative to where it runs. */
export function repoRoot(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  const found = gitIn(cwd, env)('rev-parse', '--show-toplevel');
  if (found.status !== 0) throw new Error(found.stderr.trim());
  return found.stdout.trim();
}

/**
 * Fetch a pull request and return its head commit as of now. Use this commit, not one read from the
 * API earlier: a force-push in between would leave that one unfetchable. A pull request's commits,
 * a fork's included, are only reachable through its own ref.
 */
export function fetchPull(git: Git, number: number): string {
  const fetched = git('fetch', '--quiet', 'origin', `refs/pull/${String(number)}/head`);
  if (fetched.status !== 0) throw new Error(`cannot fetch it: ${fetched.stderr.trim()}`);
  return git('rev-parse', 'FETCH_HEAD').stdout.trim();
}

/**
 * Try merging `head` into `base` with `git merge-tree`, which checks nothing out. Throws when git
 * can't attempt the merge, because that is not the same as "no conflict".
 */
export function tryMerge(git: Git, base: string, head: string): Merge {
  const merge = git('merge-tree', '--write-tree', '--name-only', '--no-messages', base, head);
  // The first line is the id of the tree git wrote; the rest are the conflicted paths. Git also
  // exits 1 for a commit it doesn't have, and then it writes no tree.
  const [tree, ...files] = merge.stdout.trim().split('\n');
  if ((merge.status !== 0 && merge.status !== 1) || tree === undefined || tree === '') {
    throw new Error(`cannot merge ${head}: ${merge.stderr.trim()}`);
  }
  return merge.status === 0 ? { conflict: false, files: [] } : { conflict: true, files };
}
