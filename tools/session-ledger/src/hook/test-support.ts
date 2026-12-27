import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** Throwaway worlds for the recording hook's tests: a repo and a transcript. */

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');

/**
 * The environment minus anything that would point git at a repo other than its `cwd`, with fixed
 * commit dates so the fixture's shas are the same on every machine.
 */
function cleanEnv(): Record<string, string | undefined> {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_DATE: '2026-10-01T00:00:00Z',
    GIT_COMMITTER_DATE: '2026-10-01T00:00:00Z',
  };
}

export function git(dir: string, ...args: string[]): string {
  const result = spawnSync(
    'git',
    ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', ...args],
    { cwd: dir, env: cleanEnv(), encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(dir: string, file: string, content: string): string {
  const target = path.join(dir, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
  git(dir, 'add', '--all');
  git(dir, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--message', `add ${file}`);
  return git(dir, 'rev-parse', 'HEAD');
}

export interface HookRepo {
  dir: string;
  /** The commit that last changed the launch-prompt builder. */
  builder: string;
  head: string;
}

/** A repo with the builder file, one skill, a later commit and an alfred origin. */
export function buildHookRepo(dir: string): HookRepo {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '--quiet', '--initial-branch=main');
  git(dir, 'remote', 'add', 'origin', 'https://github.com/ac3charland/alfred.git');
  const builder = commit(dir, 'frontend/lib/code/links.ts', '// builder (fixture)\n');
  commit(dir, '.claude/skills/implement-spec/SKILL.md', '# Implementing a spec (fixture)\n');
  const head = commit(dir, 'README.md', 'fixture\n');
  return { dir, builder, head };
}

/** Copy the transcript fixture (main file and subagents) into `dir`; returns the main path. */
export function copyTranscript(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'transcript.jsonl');
  cpSync(path.join(FIXTURES, 'transcript.jsonl'), file);
  cpSync(path.join(FIXTURES, 'transcript'), path.join(dir, 'transcript'), { recursive: true });
  return file;
}
