import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { jest } from '@jest/globals';

// Each case spawns the real hook: its exit code and silence are what the harness sees.
jest.setTimeout(60_000);

const CLI = fileURLToPath(new URL('cli.ts', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const TRANSCRIPT = fileURLToPath(new URL('__fixtures__/session.jsonl', import.meta.url));
const SETTINGS = fileURLToPath(new URL('../../hooks.settings.json', import.meta.url));

const servers: Server[] = [];
let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'hook-cli-'));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** A stand-in for alfred on localhost: answers `status`, or never, when `status` is 0. */
async function alfred(status: number): Promise<{ url: string; bodies: string[] }> {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      bodies.push(body);
      if (status !== 0) response.writeHead(status).end('{"secret":"server-body"}');
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, bodies };
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** A clean environment, so no real credential, proxy or session id can leak into a case. */
function environment(overrides: Record<string, string>): Record<string, string> {
  return {
    PATH: process.env['PATH'] ?? '',
    TMPDIR: tmp,
    CLAUDE_PROJECT_DIR: ROOT,
    CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Fixture',
    LEDGER_API_KEY: 'fixture-key',
    NODE_USE_ENV_PROXY: '1',
    ...overrides,
  };
}

function hook(
  args: readonly string[],
  env: Record<string, string>,
  input = JSON.stringify({ transcript_path: TRANSCRIPT }),
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', CLI, ...args], {
      env: environment(env),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    child.stdin.on('error', () => {
      // The gate exits without reading stdin, which can break the pipe.
    });
    child.stdin.end(input);
  });
}

const logFile = (): string => path.join(tmp, 'alfred-session-ledger', 'hook.log');
const SILENT_SUCCESS = { code: 0, stdout: '', stderr: '' };

describe('the hook process', () => {
  it('records a turn silently', async () => {
    const server = await alfred(200);

    expect(await hook(['stop'], { ALFRED_BASE_URL: server.url })).toEqual(SILENT_SUCCESS);
    expect(server.bodies).toHaveLength(1);
    expect(existsSync(logFile())).toBe(false);
  });

  it('records a session start silently: its stdout would land in the session’s context', async () => {
    const server = await alfred(200);

    expect(await hook(['session-start'], { ALFRED_BASE_URL: server.url })).toEqual(SILENT_SUCCESS);
    expect(server.bodies[0]).toContain('"event":"session-start"');
  });

  it('stays silent when the start write is refused', async () => {
    const server = await alfred(401);

    expect(await hook(['session-start'], { ALFRED_BASE_URL: server.url })).toEqual(SILENT_SUCCESS);
    expect(readFileSync(logFile(), 'utf8')).toContain(' · session-start · session_01Fixture · 401');
  });

  it('is silent and does nothing without ALFRED_BASE_URL', async () => {
    expect(await hook(['stop'], {})).toEqual(SILENT_SUCCESS);
    expect(existsSync(path.join(tmp, 'alfred-session-ledger'))).toBe(false);
  });

  it.each([
    ['a refused write', 401, '401'],
    ['a server that never answers', 0, 'TimeoutError'],
  ])('exits 0, silent, and logs one line for %s', async (_label, status, reason) => {
    const server = await alfred(status);

    expect(await hook(['stop'], { ALFRED_BASE_URL: server.url })).toEqual(SILENT_SUCCESS);

    const log = readFileSync(logFile(), 'utf8');
    expect(log.trim().split('\n')).toHaveLength(1);
    expect(log).toContain(` · stop · session_01Fixture · ${reason}`);
    expect(log).not.toMatch(/fixture-key|server-body|ALF-9/);
  });

  it.each([
    ['a network error', JSON.stringify({ transcript_path: TRANSCRIPT }), 'ECONNREFUSED'],
    ['input that is not JSON', 'not json', 'SyntaxError'],
    ['an unreadable transcript', '{"transcript_path":"/nonexistent/t.jsonl"}', 'ENOENT'],
  ])('exits 0, silent, and logs %s', async (_label, input, reason) => {
    // A port that was just freed: nothing listens there.
    const { url } = await alfred(200);
    servers.at(-1)?.close();

    const run = await hook(['stop'], { ALFRED_BASE_URL: url }, input);

    expect(run).toEqual(SILENT_SUCCESS);
    expect(readFileSync(logFile(), 'utf8')).toContain(reason);
  });

  it('ignores an event it does not know', async () => {
    const server = await alfred(200);

    expect(await hook(['compact'], { ALFRED_BASE_URL: server.url })).toEqual(SILENT_SUCCESS);
    expect(server.bodies).toEqual([]);
  });

  it('prints the row on a dry run without sending it', async () => {
    const server = await alfred(200);

    const run = await hook(['stop', '--dry-run'], { ALFRED_BASE_URL: server.url });

    expect(JSON.parse(run.stdout)).toMatchObject({ event: 'stop', subagent_count: 2 });
    expect(server.bodies).toEqual([]);
  });
});

describe('the hook’s imports', () => {
  it('reach only Node builtins and relative files, so a missing node_modules cannot break it', () => {
    const seen = new Set<string>();
    const bare: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      // Type-only imports are erased before the file runs.
      const source = readFileSync(file, 'utf8').replaceAll(/^import type [\s\S]*?;$/gm, '');
      for (const match of source.matchAll(/(?:\bfrom|^import|\bimport\()\s*'([^']+)'/gm)) {
        const specifier = match[1] ?? '';
        if (specifier.startsWith('.')) visit(path.resolve(path.dirname(file), specifier));
        else if (!specifier.startsWith('node:')) bare.push(specifier);
      }
    };
    visit(CLI);

    expect(seen.size).toBeGreaterThan(3);
    expect(bare).toEqual([]);
  });
});

describe('the settings block', () => {
  interface Entry {
    matcher?: string;
    hooks: { type: string; timeout: number; command: string }[];
  }
  const { hooks } = JSON.parse(readFileSync(SETTINGS, 'utf8')) as {
    hooks: Record<string, Entry[]>;
  };

  it.each([
    ['SessionStart', 'startup', 10, 'session-start'],
    ['Stop', undefined, 15, 'stop'],
  ])('wires %s to a file that exists', (event, matcher, timeout, argument) => {
    const entry = hooks[event]?.[0];
    const command = entry?.hooks[0];

    expect(hooks[event]).toHaveLength(1);
    expect(entry?.matcher).toBe(matcher);
    expect(command).toMatchObject({ type: 'command', timeout });
    expect(command?.command).toMatch(/^NODE_USE_ENV_PROXY=1 node --no-warnings /);
    expect(command?.command.endsWith(` ${argument}`)).toBe(true);
    const script = /"\$CLAUDE_PROJECT_DIR\/([^"]+)"/.exec(command?.command ?? '')?.[1] ?? '';
    expect(existsSync(path.join(ROOT, script))).toBe(true);
  });

  it('runs silently through a shell exactly as written', () => {
    const run = spawnSync('sh', ['-c', hooks['Stop']?.[0]?.hooks[0]?.command ?? 'false'], {
      encoding: 'utf8',
      input: '{}',
      env: environment({ ALFRED_BASE_URL: '' }),
    });

    expect({ code: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual(SILENT_SUCCESS);
  });
});
