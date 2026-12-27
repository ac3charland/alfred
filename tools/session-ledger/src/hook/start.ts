import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { GitHistory } from '../git.ts';
import type { GitRunner } from '../git.ts';

/**
 * What the session looked like when it started, captured once by the SessionStart hook before
 * the session changes anything, and kept in a state file for every later Stop: the commit it
 * started on is observed here rather than inferred from main's history afterwards.
 */
export interface StartState {
  repo: string;
  base_sha: string;
  /** The last commit that changed the launch-prompt builders; null outside a shallow history. */
  builder_sha: string | null;
}

/** The directory the hook keeps its state files and failure log in. */
export function hookDir(tmp: string): string {
  return path.join(tmp, 'alfred-session-ledger');
}

function statePath(tmp: string, sessionId: string): string {
  return path.join(hookDir(tmp), `${sessionId}.json`);
}

/** `owner/name` from any remote URL form: https, ssh, or the cloud git proxy's `/git/owner/name`. */
export function repoFromRemote(url: string): string | undefined {
  const parts = url
    .trim()
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .filter((part) => part !== '');
  const repo = parts.slice(-2).join('/');
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : undefined;
}

function run(git: GitRunner, args: readonly string[]): string | undefined {
  const result = git(args);
  const out = result.stdout.trim();
  return result.status === 0 && out !== '' ? out : undefined;
}

/** The repo as `owner/name`, from the origin remote. */
export function currentRepo(git: GitRunner): string | undefined {
  const url = run(git, ['remote', 'get-url', 'origin']);
  return url === undefined ? undefined : repoFromRemote(url);
}

/** HEAD, the last builder change before it, and the repo. Never fetches or unshallows. */
export function captureStart(git: GitRunner): StartState | undefined {
  const repo = currentRepo(git);
  const base = run(git, ['rev-parse', 'HEAD']);
  if (repo === undefined || base === undefined) return undefined;
  return { repo, base_sha: base, builder_sha: new GitHistory(git).builderSha(base) };
}

export function writeState(tmp: string, sessionId: string, state: StartState): void {
  mkdirSync(hookDir(tmp), { recursive: true });
  writeFileSync(statePath(tmp, sessionId), `${JSON.stringify(state)}\n`);
}

/** The state SessionStart wrote, or undefined when it's gone (a re-provisioned container). */
export function readState(tmp: string, sessionId: string): StartState | undefined {
  try {
    const parsed = JSON.parse(
      readFileSync(statePath(tmp, sessionId), 'utf8'),
    ) as Partial<StartState>;
    if (typeof parsed.repo !== 'string' || typeof parsed.base_sha !== 'string') return undefined;
    return {
      repo: parsed.repo,
      base_sha: parsed.base_sha,
      builder_sha: typeof parsed.builder_sha === 'string' ? parsed.builder_sha : null,
    };
  } catch {
    return undefined;
  }
}
