import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fetchPull, gitIn, isBehind, pushUpdate, repoRoot, tryMerge } from './git.ts';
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
    const merge = tryMerge(git, 'main', 'pr');
    expect(merge).toMatchObject({ conflict: false, files: [] });
    expect(run('ls-tree', '--name-only', merge.tree ?? '')).toContain('other.txt');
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

describe('isBehind', () => {
  it('is true only while the base branch has commits the branch lacks', () => {
    write('other.txt', 'fine\n');
    commit('ours');
    expect(isBehind(git, 'main', 'pr')).toBe(false);
    moveMain(() => {
      write('é.txt', 'theirs\n');
    });
    expect(isBehind(git, 'main', 'pr')).toBe(true);
  });

  it('throws on a commit it does not have, rather than calling it behind', () => {
    expect(() => isBehind(git, 'main', '1'.repeat(40))).toThrow('cannot compare 1111');
  });
});

/** A pushed branch that merges cleanly but is behind `main`, with its update worked out. */
function behindBranch() {
  write('other.txt', 'fine\n');
  const head = commit('ours');
  run('push', '-q', 'origin', 'HEAD:refs/heads/feature');
  moveMain(() => {
    write('é.txt', 'theirs\n');
  });
  const { tree = '' } = tryMerge(git, 'main', head);
  return { head, update: { base: 'main', baseName: 'main', head, branch: 'feature', tree } };
}

const remoteHead = () => run('ls-remote', 'origin', 'refs/heads/feature').split('\t', 1)[0];

describe('pushUpdate', () => {
  it('puts a merge of main on the branch, with both sides in it', () => {
    const { head, update } = behindBranch();
    // The workflow's runner has no identity of its own.
    run('config', '--unset', 'user.name');
    run('config', '--unset', 'user.email');
    pushUpdate(git, update);
    const updated = remoteHead() ?? '';
    expect(run('rev-parse', `${updated}^1`, `${updated}^2`).split('\n')).toEqual([
      head,
      run('rev-parse', 'main'),
    ]);
    expect(run('show', `${updated}:other.txt`)).toBe('fine');
    expect(run('show', `${updated}:é.txt`)).toBe('theirs');
    expect(run('log', '-1', '--format=%s', updated)).toBe("Merge branch 'main' into feature");
    expect(isBehind(git, 'main', updated)).toBe(false);
  });

  it('is refused when the branch moved meanwhile, leaving its commits in place', () => {
    const { update } = behindBranch();
    run('checkout', '-q', 'pr');
    write('more.txt', 'pushed while the job ran\n');
    const theirs = commit('more');
    run('push', '-q', 'origin', 'HEAD:refs/heads/feature');
    expect(() => {
      pushUpdate(git, update);
    }).toThrow('rejected');
    expect(remoteHead()).toBe(theirs);
  });
});

describe('repoRoot', () => {
  it('throws outside a repository', () => {
    expect(() => repoRoot(root, env)).toThrow('not a git repository');
  });
});
