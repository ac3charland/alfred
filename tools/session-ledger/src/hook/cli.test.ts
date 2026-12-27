import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { writeState } from './start.ts';
import { buildTestRepo } from './test-repo.ts';

const HERE = import.meta.dirname;
const CLI = path.join(HERE, 'cli.ts');
const REPO_ROOT = path.resolve(HERE, '../../../..');
const CONTRACT = path.join(HERE, '__fixtures__', 'recorded-row.json');

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the hook as Claude Code does: a fresh process, the event payload on stdin. */
function runCli(args: string[], env: Record<string, string>, stdin: string): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { PATH: process.env['PATH'] ?? '', ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(stdin);
  });
}

function listen(handler: (respond: (status: number) => void) => void): Promise<Server> {
  const server = createServer((_request, response) => {
    handler((status) => response.writeHead(status).end());
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    }),
  );
}

function urlOf(server: Server): string {
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

let dir: string;
let repoDir: string;
let tmp: string;
let stdin: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ledger-cli-'));
  repoDir = path.join(dir, 'repo');
  const repo = buildTestRepo(repoDir);
  cpSync(path.join(HERE, '__fixtures__', 'transcript'), path.join(dir, 'transcript'), {
    recursive: true,
  });
  // An agent transcript that can't be read (a directory), beside the readable one.
  mkdirSync(path.join(dir, 'transcript', 'session', 'subagents', 'agent-b2.jsonl'));
  stdin = JSON.stringify({
    hook_event_name: 'Stop',
    transcript_path: path.join(dir, 'transcript', 'session.jsonl'),
    cwd: repoDir,
  });
  tmp = path.join(dir, 'tmp');
  writeState(tmp, 'session_01Fixture', {
    repo: 'ac3charland/alfred',
    base_sha: repo.head,
    builder_sha: repo.builder,
  });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const SESSION = { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Fixture' };

/** A session-start posting to `baseUrl`, in its own temp dir; answers the run and its log. */
async function failing(baseUrl: string): Promise<{ ran: Ran; log: string }> {
  const own = mkdtempSync(path.join(dir, 'fail-'));
  const ran = await runCli(
    ['session-start'],
    { ...SESSION, TMPDIR: own, ALFRED_BASE_URL: baseUrl, LEDGER_API_KEY: 'secret-key' },
    JSON.stringify({ cwd: repoDir }),
  );
  return { ran, log: readFileSync(path.join(own, 'alfred-session-ledger', 'hook.log'), 'utf8') };
}

describe('hook/cli.ts', () => {
  it('assembles the contract fixture on stop --dry-run', async () => {
    const ran = await runCli(['stop', '--dry-run'], { ...SESSION, TMPDIR: tmp }, stdin);
    expect(ran.code).toBe(0);
    expect(ran.stderr).toBe('');
    expect(JSON.parse(ran.stdout)).toEqual(JSON.parse(readFileSync(CONTRACT, 'utf8')));
  });

  it('exits 0 silently, before reading anything, without ALFRED_BASE_URL', async () => {
    const quiet = mkdtempSync(path.join(dir, 'quiet-'));
    const ran = await runCli(['stop'], { ...SESSION, TMPDIR: quiet }, stdin);
    expect(ran).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(existsSync(path.join(quiet, 'alfred-session-ledger'))).toBe(false);
  });

  describe('every failure exits 0 with empty output and one log line', () => {
    it('a 401', async () => {
      const server = await listen((respond) => {
        respond(401);
      });
      try {
        const { ran, log } = await failing(urlOf(server));
        expect(ran).toEqual({ code: 0, stdout: '', stderr: '' });
        expect(log).toMatch(/^\S+ · session-start · session_01Fixture · HTTP 401\n$/);
      } finally {
        server.close();
      }
    });

    it('a network error', async () => {
      const server = await listen((respond) => {
        respond(200);
      });
      const url = urlOf(server);
      await new Promise((resolve) => server.close(resolve));
      const { ran, log } = await failing(url);
      expect(ran).toEqual({ code: 0, stdout: '', stderr: '' });
      expect(log).toMatch(/ · TypeError\n$/);
      expect(log).not.toContain('secret-key');
    });

    it('a timeout', async () => {
      const server = await listen(() => {
        // Never answers.
      });
      try {
        const { ran, log } = await failing(urlOf(server));
        expect(ran).toEqual({ code: 0, stdout: '', stderr: '' });
        expect(log).toMatch(/ · TimeoutError\n$/);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    }, 15_000);

    it('a thrown error (an unwritable temp dir), with nowhere left to log', async () => {
      const blocked = path.join(dir, 'not-a-dir');
      writeFileSync(blocked, '');
      const ran = await runCli(
        ['session-start'],
        { ...SESSION, TMPDIR: blocked, ALFRED_BASE_URL: 'http://127.0.0.1:9' },
        JSON.stringify({ cwd: repoDir }),
      );
      expect(ran).toEqual({ code: 0, stdout: '', stderr: '' });
    });
  });
});

/** Every value import a module makes — `import type` and `export type` are erased by Node. */
function valueImports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers: string[] = [];
  const statement = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  const dynamic = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(statement)) specifiers.push(match[1] ?? '');
  for (const match of source.matchAll(dynamic)) specifiers.push(match[1] ?? '');
  return specifiers;
}

describe('the hook’s import graph', () => {
  it('reaches only node:* builtins and relative modules from hook/cli.ts', () => {
    const seen = new Set<string>();
    const bare: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const specifier of valueImports(file)) {
        if (specifier.startsWith('node:')) continue;
        if (specifier.startsWith('.')) visit(path.resolve(path.dirname(file), specifier));
        else bare.push(`${path.relative(HERE, file)} → ${specifier}`);
      }
    };
    visit(CLI);
    expect(bare).toEqual([]);
    expect(seen.size).toBeGreaterThan(3);
  });

  it('flags a bare specifier (the scanner is not vacuous)', () => {
    const probe = path.join(dir, 'probe.ts');
    writeFileSync(
      probe,
      "import type { A } from 'zod';\nimport {\n  b,\n} from 'pg';\nexport { c } from 'node:fs';\n",
    );
    expect(valueImports(probe)).toEqual(['pg', 'node:fs']);
  });
});

describe('the hooks settings block', () => {
  interface Hook {
    type: string;
    timeout: number;
    command: string;
  }
  interface Settings {
    hooks: Record<string, { matcher?: string; hooks: Hook[] }[]>;
  }
  const settings = JSON.parse(
    readFileSync(path.join(HERE, 'settings.hooks.json'), 'utf8'),
  ) as Settings;

  it.each([
    ['SessionStart', 'session-start', 10],
    ['Stop', 'stop', 15],
  ])('%s runs an existing cli.ts with the proxy flag and a %s timeout', (event, arg, timeout) => {
    const groups = settings.hooks[event] ?? [];
    expect(groups).toHaveLength(1);
    const hooks = groups[0]?.hooks ?? [];
    expect(hooks).toHaveLength(1);
    const [hook] = hooks;
    expect(hook?.type).toBe('command');
    expect(hook?.timeout).toBe(timeout);
    expect(hook?.command.startsWith('NODE_USE_ENV_PROXY=1 node ')).toBe(true);
    expect(hook?.command.endsWith(` ${arg}`)).toBe(true);
    const script = /"\$CLAUDE_PROJECT_DIR\/([^"]+)"/.exec(hook?.command ?? '')?.[1] ?? '';
    expect(existsSync(path.join(REPO_ROOT, script))).toBe(true);
    expect(path.join(REPO_ROOT, script)).toBe(CLI);
  });

  it('runs SessionStart on startup only', () => {
    expect(settings.hooks['SessionStart']?.[0]?.matcher).toBe('startup');
    expect(settings.hooks['Stop']?.[0]?.matcher).toBeUndefined();
  });
});
