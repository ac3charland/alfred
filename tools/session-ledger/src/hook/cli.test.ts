import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { FIXTURES, buildHookRepo, copyTranscript } from './test-support.ts';
import type { HookRepo } from './test-support.ts';

const CLI = fileURLToPath(new URL('cli.ts', import.meta.url));

let root: string;
let repo: HookRepo;
let transcript: string;

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'hook-cli-'));
  repo = buildHookRepo(path.join(root, 'repo'));
  transcript = copyTranscript(path.join(root, 'projects'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  log: string[];
}

/** Run the hook as the CLI does: a fresh Node process, a minimal environment, JSON on stdin. */
async function run(
  args: string[],
  { env = {}, input = '' }: { env?: Record<string, string>; input?: string } = {},
): Promise<Ran> {
  const tmp = mkdtempSync(path.join(root, 'tmp-'));
  const child = spawn(process.execPath, ['--no-warnings', CLI, ...args], {
    env: {
      PATH: process.env['PATH'],
      TMPDIR: tmp,
      CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01FixtureRecorded',
      CLAUDE_PROJECT_DIR: repo.dir,
      ...env,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child.stdin.on('error', () => {
    // A gated run exits without reading, which is an EPIPE on this side.
  });
  child.stdin.end(input);
  const code = await new Promise<number | null>((resolve) => {
    child.on('close', resolve);
  });
  let log: string[] = [];
  try {
    log = readFileSync(path.join(tmp, 'alfred-session-ledger', 'hook.log'), 'utf8')
      .trimEnd()
      .split('\n');
  } catch {
    // No failure, no log.
  }
  return { code, stdout, stderr, log };
}

/** A local app answering every request with `status`; `hang` never answers. */
async function app(status: number | 'hang'): Promise<{ url: string; server: Server }> {
  const server = createServer((request, response) => {
    request.resume();
    if (status === 'hang') return;
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end('{"secret":"body"}');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { url: `http://127.0.0.1:${String(address.port)}`, server };
}

function close(server: Server): void {
  server.closeAllConnections();
  server.close();
}

const input = (): string => JSON.stringify({ transcript_path: transcript });

describe('hook/cli.ts', () => {
  it('prints nothing and exits 0 when the gate is shut', async () => {
    const ran = await run(['stop'], { input: input() });

    expect(ran).toEqual({ code: 0, stdout: '', stderr: '', log: [] });
  });

  it.each([
    ['session-start', 401],
    ['stop', 401],
    ['stop', 500],
  ])('stays silent and exits 0 when %s is answered %d', async (event, status) => {
    const { url, server } = await app(status);
    try {
      const ran = await run([event], { env: { ALFRED_BASE_URL: url }, input: input() });

      expect(ran).toMatchObject({ code: 0, stdout: '', stderr: '' });
      expect(ran.log).toHaveLength(1);
      expect(ran.log[0]).toMatch(
        new RegExp(` · ${event} · session_01FixtureRecorded · ${String(status)}$`),
      );
      expect(ran.log[0]).not.toContain('secret');
    } finally {
      close(server);
    }
  });

  it('records a successful write without a word', async () => {
    const { url, server } = await app(200);
    try {
      const ran = await run(['session-start'], { env: { ALFRED_BASE_URL: url } });

      expect(ran).toEqual({ code: 0, stdout: '', stderr: '', log: [] });
    } finally {
      close(server);
    }
  });

  it('stays silent and exits 0 when nothing is listening', async () => {
    const { url, server } = await app(200);
    close(server);

    const ran = await run(['stop'], { env: { ALFRED_BASE_URL: url }, input: input() });

    expect(ran).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(ran.log).toEqual([expect.stringMatching(/TypeError ECONNREFUSED$/)]);
  });

  it('gives up on an app that never answers, well inside the hook timeout', async () => {
    const { url, server } = await app('hang');
    try {
      const started = Date.now();
      const ran = await run(['session-start'], { env: { ALFRED_BASE_URL: url } });

      expect(Date.now() - started).toBeLessThan(9000);
      expect(ran).toMatchObject({ code: 0, stdout: '', stderr: '' });
      expect(ran.log).toEqual([expect.stringMatching(/TimeoutError/)]);
    } finally {
      close(server);
    }
  }, 20_000);

  it.each([
    ['stdin that is not JSON', ['stop'], 'not json'],
    ['a payload with no transcript path', ['stop'], '{}'],
    ['an unknown event', ['session-end'], '{}'],
  ])('stays silent and exits 0 on %s', async (_label, args, stdin) => {
    const ran = await run(args, {
      env: { ALFRED_BASE_URL: 'http://127.0.0.1:9' },
      input: stdin,
    });

    expect(ran).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(ran.log).toHaveLength(1);
  });

  it('prints the row on a dry run', async () => {
    const ran = await run(['stop', '--dry-run'], {
      env: { ALFRED_BASE_URL: 'http://127.0.0.1:9' },
      input: input(),
    });

    const contract = JSON.parse(
      readFileSync(path.join(FIXTURES, 'recorded-row.json'), 'utf8'),
    ) as Record<string, unknown>;
    // No session-start ran in this process's temp dir, so the skills are unknown.
    expect(JSON.parse(ran.stdout)).toMatchObject({
      prompt: contract['prompt'],
      usage_by_model: contract['usage_by_model'],
      warnings: ['start_unrecorded'],
    });
    expect(ran).toMatchObject({ code: 0, stderr: '' });
  });
});
