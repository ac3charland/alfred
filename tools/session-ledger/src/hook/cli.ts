/**
 * The recording hook's entry point, run by Claude Code from .claude/settings.json:
 *
 *   node tools/session-ledger/src/hook/cli.ts session-start|stop [--dry-run]
 *
 * It reaches only `node:*` and relative modules, so a session whose node_modules isn't installed
 * still runs it; it always exits 0 (a Stop hook exiting 2 would block the turn) and writes nothing
 * to stdout or stderr except a --dry-run's row. See record.ts for what it writes.
 */
import { tmpdir } from 'node:os';
import process from 'node:process';

import { gitIn } from '../git.ts';
import { runHook } from './record.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

// A stray rejection or throw must not surface as output or a non-zero exit.
process.on('uncaughtException', () => {
  process.exitCode = 0;
});
process.on('unhandledRejection', () => {
  process.exitCode = 0;
});

try {
  await runHook(process.argv.slice(2), {
    env: process.env,
    readStdin,
    fetchFn: fetch,
    now: () => new Date(),
    git: gitIn,
    tmp: tmpdir(),
    cwd: process.env['CLAUDE_PROJECT_DIR'] ?? process.cwd(),
    print: (text) => process.stdout.write(text),
  });
} catch {
  // runHook already logs; this only guards the guard.
}
process.exitCode = 0;
