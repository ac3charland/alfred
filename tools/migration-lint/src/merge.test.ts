// The numbering rules can only judge one tree. What stops two pull requests that are each green from
// both merging is git: these cases tie the two together, in throwaway repositories.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { jest } from '@jest/globals';

import { lintMigrations } from './lint.ts';
import { gatherMigrations } from './migrations.ts';

jest.setTimeout(30_000);

// A git hook exports GIT_DIR and friends, which would point these throwaway repos at the real one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let dir: string;

function git(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
}

function run(...args: string[]): void {
  const result = git(...args);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

const inMigrations = (name: string) => path.join(dir, 'migrations', name);

function addMigration(name: string): void {
  writeFileSync(inMigrations(name), `-- ${name}\n`);
}

function setLatest(name: string): void {
  writeFileSync(inMigrations('LATEST'), `${name}\n`);
}

function commit(message: string): void {
  run('add', '-A');
  run('commit', '-qm', message);
}

/** The rules that fail the checked-out tree. */
function failing(): string[] {
  return lintMigrations(gatherMigrations(path.join(dir, 'migrations'))).map(
    (finding) => finding.rule,
  );
}

/** A branch off `main` that adds these migrations and passes every rule. */
function branchAdding(branch: string, ...names: string[]): void {
  run('checkout', '-q', '-b', branch, 'main');
  for (const name of names) addMigration(name);
  setLatest(names.at(-1) ?? '');
  expect(failing()).toEqual([]);
  commit(branch);
}

function mergeIntoMain(branch: string): void {
  run('checkout', '-q', 'main');
  run('merge', '-q', '--no-ff', '--no-edit', branch);
}

/** The files that stop `branch` merging into `main` as it is now; none when it merges cleanly. */
function conflicts(branch: string): string[] {
  const merge = git('merge-tree', '--write-tree', '--name-only', '--no-messages', 'main', branch);
  if (merge.status !== 0 && merge.status !== 1) throw new Error(merge.stderr);
  return merge.stdout.trim().split('\n').slice(1);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'migration-lint-merge-'));
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 't');
  run('config', 'user.email', 't@example.com');
  run('config', 'commit.gpgsign', 'false');
  mkdirSync(path.join(dir, 'migrations'));
  addMigration('0001_init.sql');
  setLatest('0001_init.sql');
  commit('seed');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('two pull requests that each add a migration', () => {
  it.each<[string, string[], string[]]>([
    ['take the same number', ['0002_colors.sql'], ['0002_goals.sql']],
    ['end on different numbers', ['0002_colors.sql'], ['0002_goals.sql', '0003_streaks.sql']],
  ])('conflict on LATEST when they %s, whichever merges first', (_case, first, second) => {
    branchAdding('first', ...first);
    branchAdding('second', ...second);
    expect(conflicts('first')).toEqual([]);
    expect(conflicts('second')).toEqual([]);

    mergeIntoMain('first');
    expect(conflicts('second')).toEqual(['migrations/LATEST']);

    run('reset', '-q', '--hard', 'HEAD^');
    mergeIntoMain('second');
    expect(conflicts('first')).toEqual(['migrations/LATEST']);
  });

  it('stay red when the conflict is resolved without renumbering a taken number', () => {
    branchAdding('first', '0002_colors.sql');
    branchAdding('second', '0002_goals.sql');
    mergeIntoMain('first');
    run('checkout', '-q', 'second');
    expect(git('merge', '--no-edit', 'main').status).toBe(1);

    setLatest('0002_goals.sql');
    expect(failing()).toEqual(['unique-number']);

    renameSync(inMigrations('0002_goals.sql'), inMigrations('0003_goals.sql'));
    setLatest('0003_goals.sql');
    expect(failing()).toEqual([]);
    commit('renumber');
    expect(conflicts('second')).toEqual([]);
  });
});

describe('a pull request that adds no migration', () => {
  it('still merges cleanly after a migration lands', () => {
    run('checkout', '-q', '-b', 'docs', 'main');
    writeFileSync(path.join(dir, 'README.md'), 'docs\n');
    commit('docs');
    branchAdding('first', '0002_colors.sql');
    mergeIntoMain('first');
    expect(conflicts('docs')).toEqual([]);
  });
});

describe('this repository', () => {
  it('gives LATEST no merge driver, which could keep both lines and hide the conflict', () => {
    const attribute = spawnSync(
      'git',
      ['check-attr', 'merge', '--', 'database/migrations/LATEST'],
      { cwd: REPO_ROOT, env, encoding: 'utf8' },
    );
    expect(attribute.stdout.trim()).toBe('database/migrations/LATEST: merge: unspecified');
  });
});
