import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { jest } from '@jest/globals';

import { buildFixtureRepo } from '../fixture-repo.ts';
import type { FixtureRepo } from '../fixture-repo.ts';
import { gitIn } from '../git.ts';
import { runHook } from './run.ts';
import type { HookDeps } from './run.ts';

jest.setTimeout(60_000);

const FIXTURES = fileURLToPath(new URL('__fixtures__', import.meta.url));
const TRANSCRIPT = path.join(FIXTURES, 'session.jsonl');
const SKILL = '.claude/skills/implement-spec/SKILL.md';
const NOW = new Date('2030-01-02T08:59:00Z');

let repo: FixtureRepo;
let head: string;
let tmp: string;

beforeAll(() => {
  // A git hook (pre-commit) exports these, and they would point git at this repo instead.
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('GIT_')) Reflect.deleteProperty(process.env, name);
  }
  repo = buildFixtureRepo(mkdtempSync(path.join(os.tmpdir(), 'hook-repo-')));
  const git = gitIn(repo.dir);
  git(['remote', 'add', 'origin', 'http://proxy@127.0.0.1:9/git/ac3charland/alfred.git']);
  head = git(['rev-parse', 'HEAD']).stdout.trim();
});

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'hook-tmp-'));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
});

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal: unknown;
}

function harness(
  overrides: Partial<HookDeps> & { env?: Record<string, string> } = {},
  status = 200,
): { deps: HookDeps; calls: Call[] } {
  const calls: Call[] = [];
  const { env, ...rest } = overrides;
  const deps: HookDeps = {
    env: {
      CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Fixture',
      ALFRED_BASE_URL: 'https://alfred.test',
      CLAUDE_PROJECT_DIR: repo.dir,
      ...env,
    },
    readInput: () => Promise.resolve(JSON.stringify({ transcript_path: TRANSCRIPT })),
    fetchFn: (url, init) => {
      calls.push({
        url,
        headers: init.headers,
        body: JSON.parse(init.body) as Record<string, unknown>,
        signal: init.signal,
      });
      return Promise.resolve({ ok: status < 300, status });
    },
    now: () => NOW,
    tmpDir: tmp,
    ...rest,
  };
  return { deps, calls };
}

const stateFile = (): string => path.join(tmp, 'alfred-session-ledger', 'session_01Fixture.json');

describe('the gate', () => {
  it.each([
    ['there is no cloud session id', { CLAUDE_CODE_REMOTE_SESSION_ID: '' }],
    ['the id is not a cloud one', { CLAUDE_CODE_REMOTE_SESSION_ID: 'local_1' }],
    ['ALFRED_BASE_URL is unset', { ALFRED_BASE_URL: '' }],
  ])('does nothing, reading nothing, when %s', async (_label, env) => {
    const readInput = jest.fn(() => Promise.resolve('{}'));
    const { deps, calls } = harness({ env, readInput });

    await runHook('stop', deps);
    await runHook('session-start', deps);

    expect(calls).toEqual([]);
    expect(readInput).not.toHaveBeenCalled();
    expect(() => readFileSync(stateFile())).toThrow('ENOENT');
  });
});

describe('session-start', () => {
  it('posts the start commit, builder and repo, and keeps them for later turns', async () => {
    const { deps, calls } = harness();

    await runHook('session-start', deps);

    expect(calls).toEqual([
      expect.objectContaining({
        url: 'https://alfred.test/api/code/sessions/record',
        headers: { 'content-type': 'application/json' },
        body: {
          event: 'session-start',
          session_id: 'session_01Fixture',
          repo: 'ac3charland/alfred',
          base_sha: head,
          builder_sha: repo.c4,
          session_created_at: NOW.toISOString(),
          warnings: [],
        },
      }),
    ]);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(readFileSync(stateFile(), 'utf8'))).toEqual({
      base_sha: head,
      builder_sha: repo.c4,
      repo: 'ac3charland/alfred',
    });
  });

  it('omits a builder the shallow history cannot place', async () => {
    const shallow = path.join(tmp, 'shallow');
    spawnSync('git', ['clone', '--depth', '1', pathToFileURL(repo.dir).href, shallow]);
    gitIn(shallow)(['remote', 'set-url', 'origin', 'git@github.com:ac3charland/alfred.git']);
    const { deps, calls } = harness({ env: { CLAUDE_PROJECT_DIR: shallow } });

    await runHook('session-start', deps);

    expect(calls[0]?.body['base_sha']).toBe(head);
    expect(calls[0]?.body).not.toHaveProperty('builder_sha');
    expect(calls[0]?.body['repo']).toBe('ac3charland/alfred');
  });

  it('adds https to a base URL with no scheme, and sends the key only when it has one', async () => {
    const { deps, calls } = harness({
      env: { ALFRED_BASE_URL: 'alfred.test', LEDGER_API_KEY: 'fixture-key' },
    });

    await runHook('session-start', deps);

    expect(calls[0]?.url).toBe('https://alfred.test/api/code/sessions/record');
    expect(calls[0]?.headers['authorization']).toBe('Bearer fixture-key');
  });
});

describe('stop', () => {
  it('sends exactly the contract row the route accepts', async () => {
    const { deps, calls } = harness();
    await runHook('session-start', deps);
    writeFileSync(
      stateFile(),
      JSON.stringify({
        base_sha: head,
        builder_sha: repo.c4,
        repo: 'ac3charland/alfred',
      }),
    );

    await runHook('stop', deps);

    const contract = JSON.parse(
      readFileSync(path.join(FIXTURES, 'recorded-row.json'), 'utf8'),
    ) as Record<string, unknown>;
    const blob = gitIn(repo.dir)(['rev-parse', `${head}:${SKILL}`]).stdout.trim();
    expect(calls[1]?.body).toEqual({
      ...contract,
      base_sha: head,
      builder_sha: repo.c4,
      skills: [{ path: SKILL, blob_sha: blob }],
    });
    expect(calls[1]?.body).not.toHaveProperty('cost_usd');
  });

  it('sends no base or skills, and says so, when the start was never captured', async () => {
    const { deps, calls } = harness();

    await runHook('stop', deps);

    const body = calls[0]?.body;
    expect(body?.['warnings']).toEqual(['start_unrecorded']);
    expect(body).not.toHaveProperty('base_sha');
    expect(body).not.toHaveProperty('builder_sha');
    expect(body).not.toHaveProperty('skills');
    expect(body?.['prompt']).toContain('ALF-9: a fixture story');
    expect(body?.['repo']).toBe('ac3charland/alfred');
  });

  it('falls back to CLAUDE_EFFORT when the transcript names none', async () => {
    const file = path.join(tmp, 't.jsonl');
    writeFileSync(
      file,
      JSON.stringify({
        type: 'assistant',
        message: { id: 'm', model: 'claude-opus-9', usage: { output_tokens: 1 } },
      }),
    );
    const { deps, calls } = harness({
      env: { CLAUDE_EFFORT: 'low' },
      readInput: () => Promise.resolve(JSON.stringify({ transcript_path: file })),
    });

    await runHook('stop', deps);

    expect(calls[0]?.body['effort_level']).toBe('low');
    expect(calls[0]?.body).not.toHaveProperty('prompt');
    expect(calls[0]?.body).not.toHaveProperty('ref');
  });

  it('rejects when the write is refused', async () => {
    const { deps } = harness({}, 401);

    await expect(runHook('stop', deps)).rejects.toThrow('401');
  });

  it('neither posts nor writes on a dry run, and returns the row', async () => {
    const { deps, calls } = harness({ dryRun: true });

    const started = await runHook('session-start', deps);
    const stopped = await runHook('stop', deps);

    expect(calls).toEqual([]);
    expect(started?.event).toBe('session-start');
    expect(stopped?.output_tokens).toBe(250);
    expect(() => readFileSync(stateFile())).toThrow('ENOENT');
  });
});
