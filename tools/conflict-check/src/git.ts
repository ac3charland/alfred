import { spawnSync } from 'node:child_process';

export interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type Git = (...args: string[]) => GitResult;

/** Run git in `cwd`, printing non-ASCII paths as themselves rather than C-escaped. */
export function gitIn(cwd: string, env: NodeJS.ProcessEnv = process.env): Git {
  return (...args) =>
    spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, env, encoding: 'utf8' });
}

/** The top of the repository holding `cwd`. Git prints a merge's paths relative to where it runs. */
export function repoRoot(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return gitIn(cwd, env)('rev-parse', '--show-toplevel').stdout.trim();
}

/**
 * The files that stop `head` merging into `base`, or an empty list when it merges cleanly. Computed
 * with `git merge-tree`, so nothing is checked out. Throws when git can't attempt the merge: that is
 * not the same as "no conflict".
 */
export function conflictingFiles(git: Git, base: string, head: string): string[] {
  const merge = git('merge-tree', '--write-tree', '--name-only', '--no-messages', base, head);
  if (merge.status === 0) return [];
  if (merge.status !== 1) throw new Error(`cannot merge ${head}: ${merge.stderr.trim()}`);
  // The first line is the id of the tree git wrote; the rest are the conflicted paths.
  return merge.stdout.trim().split('\n').slice(1);
}
