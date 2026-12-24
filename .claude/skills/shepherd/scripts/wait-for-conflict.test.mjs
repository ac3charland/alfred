import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('wait-for-conflict.mjs', import.meta.url));

// A git hook exports GIT_DIR and friends, which would point these throwaway repos at the real one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

let root;
let work;
let other;
let children;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

function commit(cwd, file, text, message) {
  writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-qm', message);
}

/** Another branch's PR landing on main. */
function mergeToMain(file, text, message) {
  commit(other, file, text, message);
  git(other, 'push', '-q', 'origin', 'main');
}

/**
 * Start the watcher; `done` resolves with its exit code and output. One that should have exited and
 * didn't is killed (exit code null), so a regression fails the gate instead of hanging it.
 */
function watch(...args) {
  const child = spawn(process.execPath, [SCRIPT, '--interval', '0.05', ...args], {
    cwd: work,
    env,
    timeout: 10_000,
  });
  children.push(child);
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const done = new Promise((resolve) => {
    child.on('close', (code) => resolve({ code, output }));
  });
  return { child, done };
}

const stillRunningAfter = (watcher, ms) =>
  Promise.race([
    watcher.done.then(() => false),
    new Promise((resolve) => setTimeout(() => resolve(true), ms)),
  ]);

beforeEach(() => {
  children = [];
  root = mkdtempSync(path.join(tmpdir(), 'wait-for-conflict-'));
  const origin = path.join(root, 'origin.git');
  work = path.join(root, 'work');
  other = path.join(root, 'other');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  for (const clone of [other, work]) {
    git(root, 'clone', '-q', origin, clone);
    git(clone, 'config', 'user.name', 't');
    git(clone, 'config', 'user.email', 't@example.com');
    git(clone, 'config', 'commit.gpgsign', 'false');
    if (clone === other) {
      git(other, 'checkout', '-qB', 'main');
      mergeToMain('shared.txt', 'original\n', 'chore: seed');
    }
  }
  git(work, 'checkout', '-qb', 'feature');
  commit(work, 'shared.txt', 'ours\n', 'feat: our edit');
});

afterEach(async () => {
  for (const child of children) child.kill();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

test('stays quiet through a clean merge to main, then exits on a conflicting one', async () => {
  const watcher = watch();
  mergeToMain('unrelated.txt', 'fine\n', 'feat: unrelated work');
  assert.equal(await stillRunningAfter(watcher, 700), true);

  mergeToMain('shared.txt', 'theirs\n', 'feat: their edit');
  const { code, output } = await watcher.done;
  assert.equal(code, 0);
  assert.match(output, /CONFLICT: feature no longer merges cleanly into origin\/main/);
  assert.match(output, /shared\.txt/);
  assert.match(output, /feat: their edit/, 'names the merge that caused it');
  assert.doesNotMatch(output, /unrelated/);
});

test('leaves the checkout and FETCH_HEAD alone', async () => {
  git(work, 'fetch', '-q', 'origin', 'main');
  const before = [git(work, 'rev-parse', 'HEAD', 'FETCH_HEAD'), git(work, 'status', '--short')];
  mergeToMain('shared.txt', 'theirs\n', 'feat: their edit');
  await watch().done;
  const after = [git(work, 'rev-parse', 'HEAD', 'FETCH_HEAD'), git(work, 'status', '--short')];
  assert.deepEqual(after, before);
});

test('stops once the branch has landed', async () => {
  git(work, 'push', '-q', 'origin', 'feature:main');
  const { code, output } = await watch().done;
  assert.equal(code, 0);
  assert.match(output, /LANDED/);
});

test('fails loudly, rather than waiting forever, when main cannot be fetched', async () => {
  git(work, 'remote', 'set-url', 'origin', path.join(root, 'gone.git'));
  const { code, output } = await watch().done;
  assert.equal(code, 1);
  assert.match(output, /WATCH FAILED/);
});

test('fails loudly when the merge cannot be computed', async () => {
  git(work, 'checkout', '-q', '--orphan', 'unrelated');
  commit(work, 'shared.txt', 'x\n', 'chore: no shared history');
  const { code, output } = await watch().done;
  assert.equal(code, 1);
  assert.match(output, /WATCH FAILED/);
});

test('rides out a brief network failure', async () => {
  const origin = path.join(root, 'origin.git');
  mergeToMain('unrelated.txt', 'fine\n', 'feat: unrelated work');
  renameSync(origin, `${origin}.away`);
  const watcher = watch('--interval', '0.4');
  assert.equal(await stillRunningAfter(watcher, 700), true);

  renameSync(`${origin}.away`, origin);
  mergeToMain('shared.txt', 'theirs\n', 'feat: their edit');
  const { code, output } = await watcher.done;
  assert.equal(code, 0);
  assert.match(output, /CONFLICT/);
});

test('names a non-ASCII file and the commit that touched it', async () => {
  commit(work, 'é.txt', 'ours\n', 'feat: our accent');
  mergeToMain('é.txt', 'theirs\n', 'feat: their accent');
  const { output } = await watch().done;
  assert.match(output, /é\.txt/);
  assert.match(output, /feat: their accent/);
});

test('refuses to start on a detached HEAD', async () => {
  git(work, 'checkout', '-q', '--detach');
  const { code, output } = await watch().done;
  assert.equal(code, 1);
  assert.match(output, /WATCH FAILED: not on a branch/);
});

test('rejects an interval that would fetch without pause', async () => {
  for (const bad of ['abc', '0']) {
    const { code, output } = await watch('--interval', bad).done;
    assert.equal(code, 1);
    assert.match(output, /WATCH FAILED: --interval/);
  }
});
