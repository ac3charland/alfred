/**
 * The recording hook's entry point (hooks.settings.json):
 *
 *   node cli.ts session-start|stop [--dry-run]
 *
 * It always exits 0 and prints nothing: a `SessionStart` hook's stdout lands in the session's
 * context, and a `Stop` hook that exits 2 blocks the turn. `--dry-run` prints the row instead of
 * sending it. Imports only Node builtins and relative files, so it runs without node_modules.
 */
import os from 'node:os';
import process from 'node:process';

import { logFailure, runHook } from './run.ts';
import type { HookDeps } from './run.ts';

async function readStdin(): Promise<string> {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += String(chunk);
  return input;
}

const [event, flag] = process.argv.slice(2);
const deps: HookDeps = {
  env: process.env,
  readInput: readStdin,
  fetchFn: fetch,
  now: () => new Date(),
  tmpDir: os.tmpdir(),
  dryRun: flag === '--dry-run',
};

if (event === 'session-start' || event === 'stop') {
  try {
    const row = await runHook(event, deps);
    if (deps.dryRun === true && row !== undefined) {
      process.stdout.write(`${JSON.stringify(row, undefined, 2)}\n`);
    }
  } catch (error) {
    try {
      logFailure(deps, event, error);
    } catch {
      // Nowhere left to say so, and a hook must not fail the session.
    }
  }
}
