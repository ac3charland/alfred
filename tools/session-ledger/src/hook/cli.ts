import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { logFailure, runHook } from './run.ts';
import type { HookDeps } from './run.ts';

/**
 * The entry point the hooks in settings-hooks.json run:
 * `cli.ts <session-start|stop> [--dry-run]`.
 * `--dry-run` prints the body instead of posting it. It always exits 0 — exit 2 from a Stop hook
 * would hold the session open.
 */

async function readStdin(): Promise<string> {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += String(chunk);
  return text;
}

const deps: HookDeps = {
  env: process.env,
  stateDir: path.join(os.tmpdir(), 'alfred-session-ledger'),
  now: () => new Date(),
  readInput: readStdin,
  print: (text) => {
    process.stdout.write(text);
  },
  fetchFn: fetch,
};

const [event = '', ...flags] = process.argv.slice(2);

// The last resort, for a throw outside runHook's own handling: stay quiet and exit 0.
process.on('uncaughtException', () => {
  logFailure(deps, event, '-', 'uncaughtException');
});

if (event === 'session-start' || event === 'stop') {
  await runHook(event, deps, { dryRun: flags.includes('--dry-run') });
} else {
  logFailure(deps, event, '-', 'unknown event');
}
