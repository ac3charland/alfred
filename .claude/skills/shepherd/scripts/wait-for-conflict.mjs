#!/usr/bin/env node
/**
 * Wait until a merge to the base branch leaves this branch in conflict, then say so and exit.
 *
 *   node wait-for-conflict.mjs [base] [--interval <seconds>]
 *
 * GitHub sends no webhook when someone else's merge creates a conflict, so no PR subscription can
 * report one. Run this as a background command: it costs nothing while it waits, and its exit is
 * the notification. The conflict test is `git merge-tree`, which never touches the checkout.
 *
 * Exits 0 on CONFLICT or LANDED, 1 on WATCH FAILED. A squash or rebase merge gives the commits new
 * SHAs, so LANDED can't see one: check the PR is still open before acting on a CONFLICT.
 */
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

/** Consecutive failed fetches tolerated as network blips before giving up out loud. */
const MAX_FETCH_FAILURES = 5;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { interval: { type: 'string', default: '60' } },
});
const base = positionals[0] ?? 'main';
const upstream = `refs/remotes/origin/${base}`;
const interval = Number(values.interval);
if (!(interval > 0)) finish(1, 'WATCH FAILED: --interval must be a positive number of seconds.');
const branch = git('branch', '--show-current').stdout.trim();
// A detached HEAD (mid-rebase, say) would follow whatever gets checked out next.
if (branch === '') finish(1, 'WATCH FAILED: not on a branch.');

function git(...args) {
  return spawnSync('git', ['-c', 'core.quotePath=false', ...args], { encoding: 'utf8' });
}

function finish(code, message) {
  console.log(message);
  process.exit(code);
}

let fetchFailures = 0;
for (;;) {
  // --no-write-fetch-head: the session may be between its own `git fetch` and using FETCH_HEAD.
  const fetched = git(
    'fetch',
    '--quiet',
    '--no-write-fetch-head',
    'origin',
    `+refs/heads/${base}:${upstream}`,
  );
  if (fetched.status === 0) {
    fetchFailures = 0;
    check();
  } else if (++fetchFailures >= MAX_FETCH_FAILURES) {
    finish(1, `WATCH FAILED: could not fetch ${base}: ${fetched.stderr.trim()}`);
  }
  await sleep(interval * 1000);
}

function check() {
  if (git('merge-base', '--is-ancestor', branch, upstream).status === 0) {
    finish(0, `LANDED: ${branch} has nothing that origin/${base} lacks.`);
  }

  const merge = git('merge-tree', '--write-tree', '--name-only', '--no-messages', upstream, branch);
  if (merge.status === 0) return;
  // 1 is a conflict; anything else means git could not attempt the merge.
  if (merge.status !== 1) finish(1, `WATCH FAILED: ${merge.stderr.trim()}`);

  const files = merge.stdout.trim().split('\n').slice(1);
  const culprits = git('log', '--oneline', `${branch}..${upstream}`, '--', ...files);
  finish(
    0,
    [
      `CONFLICT: ${branch} no longer merges cleanly into origin/${base}.`,
      'Files:',
      ...files.map((file) => `  ${file}`),
      `Commits on origin/${base} that touched them:`,
      ...culprits.stdout
        .trim()
        .split('\n')
        .map((line) => `  ${line}`),
    ].join('\n'),
  );
}
