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
  /** The merged tree's id. Absent on a conflict, whose tree holds conflict markers. */
  tree?: string;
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
  return merge.status === 0 ? { conflict: false, files: [], tree } : { conflict: true, files };
}

/** Whether `head` is missing commits `base` has. Throws when git can't compare them. */
export function isBehind(git: Git, base: string, head: string): boolean {
  const ancestor = git('merge-base', '--is-ancestor', base, head);
  if (ancestor.status === 0) return false;
  if (ancestor.status === 1) return true;
  throw new Error(`cannot compare ${head}: ${ancestor.stderr.trim()}`);
}

/** The updates are the workflow's own commits, and its runner has no git identity to make them with. */
const IDENTITY = [
  '-c',
  'user.name=github-actions[bot]',
  '-c',
  'user.email=41898282+github-actions[bot]@users.noreply.github.com',
];

export interface Update {
  /** The local ref or commit of the base branch. */
  base: string;
  /** The base branch's name, for the commit message. */
  baseName: string;
  /** The pull request's head commit, and the branch it is the tip of. */
  head: string;
  branch: string;
  /** The tree of the clean merge of the two (see {@link tryMerge}). */
  tree: string;
}

/**
 * Merge the base branch into a pull request's branch and push it, checking nothing out: a clean
 * merge has the same tree in either direction, so the tree already computed is the updated branch's.
 *
 * Never forced. The new commit descends from the head it was computed on, so a branch that has
 * moved since refuses the push and keeps its own commits. Throws with git's reason when it does.
 */
export function pushUpdate(git: Git, { base, baseName, head, branch, tree }: Update): void {
  const message = `Merge branch '${baseName}' into ${branch}`;
  const commit = git(...IDENTITY, 'commit-tree', tree, '-p', head, '-p', base, '-m', message);
  if (commit.status !== 0) throw new Error(`cannot commit the merge: ${commit.stderr.trim()}`);
  const refspec = `${commit.stdout.trim()}:refs/heads/${branch}`;
  const pushed = git('push', '--quiet', 'origin', refspec);
  if (pushed.status !== 0) throw new Error(pushed.stderr.trim());
}
