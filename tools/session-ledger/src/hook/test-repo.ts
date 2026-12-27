import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * A two-commit git repo for the hook's tests and demo: the builder file and one skill land in the
 * first commit, an unrelated file in the second. Author, committer and dates are fixed, so every
 * sha is the same on every machine.
 */
export interface TestRepo {
  /** The commit that last changed frontend/lib/code/links.ts. */
  builder: string;
  /** HEAD. */
  head: string;
}

export const SKILL_TEXT = '# implement-spec\n';

export function buildTestRepo(dir: string): TestRepo {
  const git = (args: readonly string[], date = '2026-07-01T00:00:00Z'): string => {
    const result = spawnSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.com',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: 'Fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.com',
        GIT_COMMITTER_DATE: date,
      },
    });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };

  mkdirSync(dir, { recursive: true });
  git(['init', '--quiet', '--initial-branch=main']);
  git(['remote', 'add', 'origin', 'https://github.com/ac3charland/alfred.git']);
  write('frontend/lib/code/links.ts', 'export {};\n');
  write('.claude/skills/implement-spec/SKILL.md', SKILL_TEXT);
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'builder']);
  const builder = git(['rev-parse', 'HEAD']);
  write('README.md', 'later\n');
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'later'], '2026-07-02T00:00:00Z');
  return { builder, head: git(['rev-parse', 'HEAD']) };
}
