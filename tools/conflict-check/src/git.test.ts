import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fetchPull, gitIn, repoRoot, tryMerge } from './git.ts';
import type { Git } from './git.ts';

// A git hook exports GIT_DIR and friends, which would point these throwaway repos at the real one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

let root: string;
let dir: string;
let git: Git;

function run(...args: string[]): string {
  const result = git(...args);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

function commit(message: string): string {
  run('add', '-A');
  run('commit', '-qm', message);
  return run('rev-parse', 'HEAD');
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'conflict-check-'));
  dir = path.join(root, 'work');
  mkdirSync(dir);
  git = gitIn(dir, env);
  run('init', '-q', '--bare', '-b', 'main', path.join(root, 'origin.git'));
  run('init', '-q', '-b', 'main');
  run('remote', 'add', 'origin', path.join(root, 'origin.git'));
  run('config', 'user.name', 't');
  run('config', 'user.email', 't@example.com');
  run('config', 'commit.gpgsign', 'false');
  write('é.txt', 'original\n');
  write('z/one.txt', 'one\n');
  write('z/two.txt', 'two\n');
  commit('seed');
  run('checkout', '-qb', 'pr');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Put a commit on `main` that a PR has to merge with. */
function moveMain(change: () => void): void {
  run('checkout', '-q', 'main');
  change();
  commit('move main');
}

describe('tryMerge', () => {
  it('names the files two branches changed differently', () => {
    write('é.txt', 'ours\n');
    commit('ours');
    moveMain(() => {
      write('é.txt', 'theirs\n');
    });
    expect(tryMerge(git, 'main', 'pr')).toEqual({ conflict: true, files: ['é.txt'] });
  });

  it('names them from the repo root when started in a subdirectory, as the workflow is', () => {
    write('é.txt', 'ours\n');
    commit('ours');
    moveMain(() => {
      write('é.txt', 'theirs\n');
    });
    const fromRoot = gitIn(repoRoot(path.join(dir, 'z'), env), env);
    expect(tryMerge(fromRoot, 'main', 'pr').files).toEqual(['é.txt']);
  });

  it('reports no conflict for a branch that merges cleanly', () => {
    write('other.txt', 'fine\n');
    commit('ours');
    moveMain(() => {
      write('é.txt', 'theirs\n');
    });
    expect(tryMerge(git, 'main', 'pr')).toEqual({ conflict: false, files: [] });
  });

  it('reports a conflict git pins on no file: a directory main split in two', () => {
    write('z/new.txt', 'new\n');
    commit('add to z');
    moveMain(() => {
      mkdirSync(path.join(dir, 'x'));
      mkdirSync(path.join(dir, 'y'));
      run('mv', 'z/one.txt', 'x/one.txt');
      run('mv', 'z/two.txt', 'y/two.txt');
    });
    expect(tryMerge(git, 'main', 'pr')).toEqual({ conflict: true, files: [] });
  });

  it('throws on a commit it does not have, rather than calling it clean', () => {
    expect(() => tryMerge(git, 'main', '1'.repeat(40))).toThrow('cannot merge 1111');
  });

  it('throws on a branch with no shared history', () => {
    run('checkout', '-q', '--orphan', 'unrelated');
    commit('unrelated');
    expect(() => tryMerge(git, 'main', 'unrelated')).toThrow('cannot merge unrelated');
  });
});

describe('fetchPull', () => {
  it("returns the pull request's head as it is now, after a force-push", () => {
    write('a.txt', 'first\n');
    commit('first');
    run('push', '-q', 'origin', 'HEAD:refs/pull/7/head');
    write('a.txt', 'second\n');
    run('add', '-A');
    run('commit', '-q', '--amend', '-m', 'second');
    run('push', '-qf', 'origin', 'HEAD:refs/pull/7/head');
    expect(fetchPull(git, 7)).toBe(run('rev-parse', 'HEAD'));
  });

  it('throws when the pull request cannot be fetched', () => {
    expect(() => fetchPull(git, 8)).toThrow('cannot fetch it');
  });
});

describe('repoRoot', () => {
  it('throws outside a repository', () => {
    expect(() => repoRoot(root, env)).toThrow('not a git repository');
  });
});
