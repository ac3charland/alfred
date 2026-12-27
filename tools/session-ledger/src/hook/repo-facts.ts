import { spawnSync } from 'node:child_process';
import process from 'node:process';

import { BUILDER_PATH, GitHistory } from '../git.ts';
import type { GitRunner } from '../git.ts';
import type { SkillRef } from '../types.ts';

/** What the hook reads from the session's checkout. */

/** Long enough for a local git read, short enough to fit the hook's own timeout. */
const GIT_TIMEOUT_MS = 2000;

/**
 * Git in `dir` and nowhere else: an inherited GIT_DIR would point it at another repo. No unshallow
 * or fetch is ever run — the hook only reads what the clone already holds.
 */
export function gitAt(dir: string): GitRunner {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  return (args) => {
    const result = spawnSync('git', args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
    });
    return { status: result.status ?? 1, stdout: result.stdout };
  };
}

function output(git: GitRunner, args: readonly string[]): string | undefined {
  const result = git(args);
  const out = result.status === 0 ? result.stdout.trim() : '';
  return out === '' ? undefined : out;
}

export function headSha(git: GitRunner): string | undefined {
  return output(git, ['rev-parse', 'HEAD']);
}

/**
 * The last commit that changed the launch-prompt builder, or null when the history here can't
 * say. A shallow clone's boundary commit has no parents, so it looks as if it added every file.
 */
export function builderSha(git: GitRunner): string | null {
  const found = output(git, ['log', '-1', '--format=%H %P', 'HEAD', '--', BUILDER_PATH]);
  if (found === undefined) return null;
  const [sha = '', ...parents] = found.split(' ').filter((part) => part !== '');
  const atBoundary =
    parents.length === 0 && output(git, ['rev-parse', '--is-shallow-repository']) === 'true';
  return atBoundary ? null : sha;
}

/** `owner/name` of the origin remote, whether it is an HTTPS, SSH or proxy URL. */
export function repoName(git: GitRunner): string | undefined {
  const url = output(git, ['remote', 'get-url', 'origin']);
  const [owner, name] = (url ?? '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .slice(-2);
  return owner && name ? `${owner}/${name}` : undefined;
}

/** Each skill's blob as of `base`; null for one that did not exist there yet. */
export function skillsAt(git: GitRunner, base: string, paths: readonly string[]): SkillRef[] {
  const history = new GitHistory(git);
  return paths.map((path) => ({ path, blob_sha: history.blobAt(base, path) }));
}
