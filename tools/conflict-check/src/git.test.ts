import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { conflictingFiles, gitIn, repoRoot } from './git.ts';
import type { Git } from './git.ts';

// A git hook exports GIT_DIR and friends, which would point this throwaway repo at the real one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

let dir: string;
let git: Git;

function run(...args: string[]): void {
  const result = git(...args);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function commit(file: string, text: string): void {
  writeFileSync(path.join(dir, file), text);
  run('add', file);
  run('commit', '-qm', `edit ${file}`);
}

beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'conflict-check-'));
  git = gitIn(dir, env);
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 't');
  run('config', 'user.email', 't@example.com');
  run('config', 'commit.gpgsign', 'false');
  commit('é.txt', 'original\n');
  run('checkout', '-qb', 'clashing');
  commit('é.txt', 'ours\n');
  run('checkout', '-qb', 'clean', 'main');
  commit('other.txt', 'fine\n');
  run('checkout', '-q', '--orphan', 'unrelated');
  commit('é.txt', 'x\n');
  run('checkout', '-q', 'main');
  commit('é.txt', 'theirs\n');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('conflictingFiles', () => {
  it('names the files two branches changed differently', () => {
    expect(conflictingFiles(git, 'main', 'clashing')).toEqual(['é.txt']);
  });

  it('names them from the repo root when started in a subdirectory, as the workflow is', () => {
    const subdirectory = path.join(dir, 'tools', 'nested');
    mkdirSync(subdirectory, { recursive: true });
    const fromRoot = gitIn(repoRoot(subdirectory, env), env);
    expect(conflictingFiles(fromRoot, 'main', 'clashing')).toEqual(['é.txt']);
  });

  it('is empty for a branch that merges cleanly', () => {
    expect(conflictingFiles(git, 'main', 'clean')).toEqual([]);
  });

  it('throws when git cannot attempt the merge, rather than calling it clean', () => {
    expect(() => conflictingFiles(git, 'main', 'unrelated')).toThrow('cannot merge unrelated');
  });
});
