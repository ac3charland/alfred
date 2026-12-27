import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { jest } from '@jest/globals';

import { gitIn } from '../git.ts';
import { recordUrl, runHook } from './record.ts';
import type { HookDeps, HookFetch } from './record.ts';
import { hookDir, readState, writeState } from './start.ts';
import { buildTestRepo } from './test-repo.ts';
import type { RecordedRow } from './types.ts';

const FIXTURE = path.join(import.meta.dirname, '__fixtures__', 'transcript');
const NOW = new Date('2026-10-03T09:12:40.000Z');
const ENV = {
  CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Fixture',
  ALFRED_BASE_URL: 'alfred.example.test',
};

interface Harness {
  deps: HookDeps;
  fetchFn: jest.Mock<HookFetch>;
  readStdin: jest.Mock<() => Promise<string>>;
  print: jest.Mock<(text: string) => void>;
  sent: () => RecordedRow;
  log: () => string;
}

let dir: string;
let repoDir: string;
let repo: ReturnType<typeof buildTestRepo>;
let tmp: string;
let transcript: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ledger-record-'));
  repoDir = path.join(dir, 'repo');
  repo = buildTestRepo(repoDir);
  cpSync(FIXTURE, path.join(dir, 'transcript'), { recursive: true });
  transcript = path.join(dir, 'transcript', 'session.jsonl');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  tmp = mkdtempSync(path.join(dir, 'tmp-'));
});

/** One recorded fetch call's arguments. */
function callOf(fetchFn: jest.Mock<HookFetch>, index: number): Parameters<HookFetch> {
  const call = fetchFn.mock.calls.at(index);
  if (call === undefined) throw new Error(`no fetch call at ${String(index)}`);
  return call;
}

const timeout = (): Promise<never> =>
  Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'));

function harness(
  env: Record<string, string> = ENV,
  fetchImpl: HookFetch = () => Promise.resolve({ ok: true, status: 200 }),
  stdin = JSON.stringify({ transcript_path: transcript, cwd: repoDir }),
): Harness {
  const fetchFn = jest.fn<HookFetch>(fetchImpl);
  const readStdin = jest.fn<() => Promise<string>>(() => Promise.resolve(stdin));
  const print = jest.fn<(text: string) => void>();
  return {
    deps: { env, readStdin, fetchFn, now: () => NOW, git: gitIn, tmp, cwd: repoDir, print },
    fetchFn,
    readStdin,
    print,
    sent: () => {
      const [, init] = callOf(fetchFn, -1);
      return JSON.parse(init.body) as RecordedRow;
    },
    log: () => {
      const file = path.join(hookDir(tmp), 'hook.log');
      return existsSync(file) ? readFileSync(file, 'utf8') : '';
    },
  };
}

describe('the gate', () => {
  it.each([
    ['no remote session id', { ALFRED_BASE_URL: 'x' }],
    ['a non-cloud session id', { CLAUDE_CODE_REMOTE_SESSION_ID: 'abc', ALFRED_BASE_URL: 'x' }],
    ['no ALFRED_BASE_URL', { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01X' }],
    ['an empty ALFRED_BASE_URL', { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01X', ALFRED_BASE_URL: '' }],
  ])('with %s, reads nothing, posts nothing and prints nothing', async (_label, env) => {
    const h = harness(env);
    await runHook(['stop'], h.deps);
    expect(h.readStdin).not.toHaveBeenCalled();
    expect(h.fetchFn).not.toHaveBeenCalled();
    expect(h.print).not.toHaveBeenCalled();
    expect(h.log()).toBe('');
  });

  it('ignores an unknown event', async () => {
    const h = harness();
    await runHook(['session-end'], h.deps);
    expect(h.readStdin).not.toHaveBeenCalled();
  });
});

describe('recordUrl', () => {
  it('adds the scheme the cloud environment’s value can lack', () => {
    expect(recordUrl('alfred.example.test')).toBe(
      'https://alfred.example.test/api/code/sessions/record',
    );
    expect(recordUrl('http://localhost:3000')).toBe(
      'http://localhost:3000/api/code/sessions/record',
    );
  });
});

describe('session-start', () => {
  it('posts HEAD, the last builder commit and the repo, and writes the state file', async () => {
    // No cwd on stdin: the hook falls back to the project directory.
    const h = harness(ENV, undefined, '{}');
    await runHook(['session-start'], h.deps);

    const [url, init] = callOf(h.fetchFn, 0);
    expect(url).toBe('https://alfred.example.test/api/code/sessions/record');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(h.sent()).toEqual({
      event: 'session-start',
      session_id: 'session_01Fixture',
      repo: 'ac3charland/alfred',
      base_sha: repo.head,
      builder_sha: repo.builder,
      session_created_at: NOW.toISOString(),
      warnings: [],
    });
    expect(readState(tmp, 'session_01Fixture')).toEqual({
      repo: 'ac3charland/alfred',
      base_sha: repo.head,
      builder_sha: repo.builder,
    });
  });

  it('sends Authorization only when LEDGER_API_KEY is set', async () => {
    const h = harness({ ...ENV, LEDGER_API_KEY: 'ledger-key' });
    await runHook(['session-start'], h.deps);
    const [, init] = callOf(h.fetchFn, 0);
    expect(init.headers['authorization']).toBe('Bearer ledger-key');
  });

  it('gives the write a 5 s abort signal', async () => {
    const h = harness();
    await runHook(['session-start'], h.deps);
    const [, init] = callOf(h.fetchFn, 0);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('stop', () => {
  it('posts the recorded prompt, deduplicated totals, usage by model and skills at base', async () => {
    const h = harness();
    const head = repo.head;
    writeState(tmp, 'session_01Fixture', {
      repo: 'ac3charland/alfred',
      base_sha: head,
      builder_sha: null,
    });
    const blob = gitIn(repoDir)(['rev-parse', `${head}:.claude/skills/implement-spec/SKILL.md`]);
    await runHook(['stop'], h.deps);

    const row = h.sent();
    expect(row).toMatchObject({
      event: 'stop',
      session_id: 'session_01Fixture',
      repo: 'ac3charland/alfred',
      session_created_at: '2026-10-03T09:12:40.000Z',
      ref: 'ALF-9',
      model: 'claude-opus-5-5',
      served_model: 'claude-opus-5-6',
      effort_level: 'medium',
      input_tokens: 45,
      output_tokens: 450,
      cache_read_tokens: 7000,
      cache_write_tokens: 650,
      subagent_count: 1,
      warnings: [],
    });
    expect(row.prompt?.startsWith('ALF-9: A fixture story\n')).toBe(true);
    expect(row.skills).toEqual([
      { path: '.claude/skills/implement-spec/SKILL.md', blob_sha: blob.stdout.trim() },
      { path: '.claude/skills/jest/SKILL.md', blob_sha: null },
    ]);
    expect(Object.keys(row.usage_by_model?.main ?? {})).toEqual([
      'claude-opus-5-5',
      'claude-opus-5-6',
    ]);
    expect(Object.keys(row.usage_by_model?.subagents ?? {})).toEqual(['claude-haiku-4-5-20251001']);
    expect(row).not.toHaveProperty('cost_usd');
    expect(row).not.toHaveProperty('base_sha');
  });

  it('without a state file sends no base or skills and warns start_unrecorded', async () => {
    const h = harness();
    await runHook(['stop'], h.deps);
    const row = h.sent();
    expect(row.warnings).toEqual(['start_unrecorded']);
    expect(row).not.toHaveProperty('skills');
    expect(row).not.toHaveProperty('base_sha');
    expect(row.repo).toBe('ac3charland/alfred');
    expect(row.prompt).toBeDefined();
  });

  it('falls back to CLAUDE_EFFORT when no entry carries one, and sends no usage without a transcript', async () => {
    const h = harness(
      { ...ENV, CLAUDE_EFFORT: 'max' },
      undefined,
      JSON.stringify({ cwd: repoDir }),
    );
    await runHook(['stop'], h.deps);
    const row = h.sent();
    expect(row.effort_level).toBe('max');
    expect(row).not.toHaveProperty('output_tokens');
    expect(row).not.toHaveProperty('usage_by_model');
  });

  it('prints the row on --dry-run and posts nothing', async () => {
    const h = harness();
    await runHook(['stop', '--dry-run'], h.deps);
    expect(h.fetchFn).not.toHaveBeenCalled();
    const printed = JSON.parse(String(h.print.mock.calls[0]?.[0])) as RecordedRow;
    expect(printed.output_tokens).toBe(450);
  });

  it('runs a dry run without ALFRED_BASE_URL', async () => {
    const h = harness({ CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Fixture' });
    await runHook(['stop', '--dry-run'], h.deps);
    expect(h.print).toHaveBeenCalledTimes(1);
  });
});

describe('failures', () => {
  it.each<[string, HookFetch, string]>([
    ['a 401', () => Promise.resolve({ ok: false, status: 401 }), 'HTTP 401'],
    ['a network error', () => Promise.reject(new TypeError('fetch failed')), 'TypeError'],
    ['a timeout', timeout, 'TimeoutError'],
    [
      'a thrown error',
      () => {
        throw new RangeError('boom');
      },
      'RangeError',
    ],
  ])('%s resolves and logs one line with no header or body', async (_label, fetchImpl, reason) => {
    const h = harness({ ...ENV, LEDGER_API_KEY: 'secret-key' }, fetchImpl);
    await expect(runHook(['stop'], h.deps)).resolves.toBeUndefined();
    expect(h.log()).toBe(`${NOW.toISOString()} · stop · session_01Fixture · ${reason}\n`);
    expect(h.print).not.toHaveBeenCalled();
  });

  it('logs a session-start outside any git repo without posting', async () => {
    const h = harness(ENV, undefined, JSON.stringify({ cwd: tmp }));
    await runHook(['session-start'], h.deps);
    expect(h.fetchFn).not.toHaveBeenCalled();
    expect(h.log()).toContain('· session-start · session_01Fixture · no_git_state');
  });
});
