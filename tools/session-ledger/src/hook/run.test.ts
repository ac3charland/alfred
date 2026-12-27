import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runHook } from './run.ts';
import type { HookDeps } from './run.ts';
import { FIXTURES, buildHookRepo, copyTranscript, git } from './test-support.ts';
import type { HookRepo } from './test-support.ts';

const SESSION = 'session_01FixtureRecorded';
const CONTRACT = JSON.parse(
  readFileSync(path.join(FIXTURES, 'recorded-row.json'), 'utf8'),
) as Record<string, unknown>;

let root: string;
let repo: HookRepo;
let transcript: string;

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'hook-run-'));
  repo = buildHookRepo(path.join(root, 'repo'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let world: string;

beforeEach(() => {
  world = mkdtempSync(path.join(root, 'world-'));
  transcript = copyTranscript(path.join(world, 'projects'));
});

interface Posted {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

interface Harness {
  deps: HookDeps;
  posted: Posted[];
  printed: string[];
  log: () => string[];
}

function harness({
  env = {},
  status = 200,
  fail,
}: { env?: Record<string, string | undefined>; status?: number; fail?: Error } = {}): Harness {
  const posted: Posted[] = [];
  const printed: string[] = [];
  const stateDir = path.join(world, 'state');
  const deps: HookDeps = {
    env: {
      CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01FixtureRecorded',
      ALFRED_BASE_URL: 'https://alfred.example.com',
      CLAUDE_PROJECT_DIR: repo.dir,
      ...env,
    },
    stateDir,
    now: () => new Date('2026-10-03T09:12:41.000Z'),
    readInput: () => Promise.resolve(JSON.stringify({ transcript_path: transcript })),
    print: (text) => {
      printed.push(text);
    },
    fetchFn: (url, init) => {
      if (fail !== undefined) return Promise.reject(fail);
      posted.push({
        url,
        headers: init.headers,
        body: JSON.parse(init.body) as Record<string, unknown>,
      });
      return Promise.resolve(new Response('{"inserted":true}', { status }));
    },
  };
  const log = (): string[] => {
    try {
      return readFileSync(path.join(stateDir, 'hook.log'), 'utf8').trimEnd().split('\n');
    } catch {
      return [];
    }
  };
  return { deps, posted, printed, log };
}

describe('the gate', () => {
  it.each([
    ['no session id', { CLAUDE_CODE_REMOTE_SESSION_ID: undefined }],
    ['a local session id', { CLAUDE_CODE_REMOTE_SESSION_ID: 'local_01abc' }],
    ['no ALFRED_BASE_URL', { ALFRED_BASE_URL: undefined }],
    ['an empty ALFRED_BASE_URL', { ALFRED_BASE_URL: '' }],
  ])('does nothing at all with %s', async (_label, env) => {
    const { deps, posted, printed, log } = harness({ env });
    let reads = 0;
    const readInput = (): Promise<string> => {
      reads += 1;
      return deps.readInput();
    };

    await runHook('stop', { ...deps, readInput });
    await runHook('session-start', { ...deps, readInput });

    expect(reads).toBe(0);
    expect(posted).toEqual([]);
    expect(printed).toEqual([]);
    expect(log()).toEqual([]);
  });
});

describe('session-start', () => {
  it('posts the starting commit, the builder version and the repo, and remembers them', async () => {
    const { deps, posted } = harness();

    await runHook('session-start', deps);

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toBe('https://alfred.example.com/api/code/sessions/record');
    expect(posted[0]?.body).toEqual({
      event: 'session-start',
      session_id: SESSION,
      repo: 'ac3charland/alfred',
      base_sha: repo.head,
      builder_sha: repo.builder,
      session_created_at: '2026-10-03T09:12:41.000Z',
      warnings: [],
    });
    const state = readFileSync(path.join(deps.stateDir, `${SESSION}.json`), 'utf8');
    expect(JSON.parse(state)).toMatchObject({ base_sha: repo.head });
  });

  it('says the builder is unknown when the shallow history does not reach its last change', async () => {
    const shallow = path.join(world, 'shallow');
    git(world, 'clone', '--quiet', '--depth', '1', `file://${repo.dir}`, shallow);
    git(shallow, 'remote', 'set-url', 'origin', 'git@github.com:ac3charland/alfred.git');
    const { deps, posted } = harness({ env: { CLAUDE_PROJECT_DIR: shallow } });

    await runHook('session-start', deps);

    // A shallow boundary commit looks as if it added every file; that is not a last change.
    expect(posted[0]?.body).toMatchObject({
      base_sha: repo.head,
      builder_sha: null,
      repo: 'ac3charland/alfred',
    });
  });
});

describe('stop', () => {
  it('posts exactly the contract body the route accepts', async () => {
    const { deps, posted } = harness();
    await runHook('session-start', deps);
    posted.length = 0;

    await runHook('stop', deps);

    expect(posted[0]?.body).toStrictEqual(CONTRACT);
    expect(posted[0]?.body).not.toHaveProperty('cost_usd');
  });

  it('resolves skills at the starting commit, not at what the session has since done', async () => {
    const { deps, posted } = harness();
    await runHook('session-start', deps);
    const rewritten = path.join(world, 'moved');
    git(world, 'clone', '--quiet', repo.dir, rewritten);
    git(rewritten, 'remote', 'set-url', 'origin', 'https://github.com/ac3charland/alfred');
    git(rewritten, 'rm', '--quiet', '-r', '.claude');
    git(rewritten, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'drop the skill');

    await runHook('stop', { ...deps, env: { ...deps.env, CLAUDE_PROJECT_DIR: rewritten } });

    expect(posted[1]?.body['skills']).toEqual(CONTRACT['skills']);
  });

  it('sends the starting commit again, so a lost session-start write is healed', async () => {
    const lost = harness({ status: 500 });
    await runHook('session-start', lost.deps);
    const { deps, posted } = harness();

    await runHook('stop', deps);

    expect(posted[0]?.body).toMatchObject({
      base_sha: repo.head,
      builder_sha: repo.builder,
      warnings: [],
    });
  });

  it.each([
    ['an unrecognised entry shape', '{"type":"assistant-v2","tokens":12}'],
    [
      'nothing but the CLI’s own error entry',
      '{"type":"assistant","message":{"id":"m","model":"<synthetic>","usage":{}}}',
    ],
  ])('leaves usage unknown, not zero, for %s', async (_label, line) => {
    const { deps, posted } = harness();
    await runHook('session-start', deps);
    const bare = path.join(world, 'unknown.jsonl');
    writeFileSync(bare, `${line}\n`);

    await runHook('stop', {
      ...deps,
      readInput: () => Promise.resolve(JSON.stringify({ transcript_path: bare })),
    });

    for (const key of ['input_tokens', 'output_tokens', 'usage_by_model', 'subagent_count']) {
      expect(posted[1]?.body).not.toHaveProperty(key);
    }
  });

  it('sends no skills or base when the start was never recorded, and says so', async () => {
    const { deps, posted } = harness();

    await runHook('stop', deps);

    expect(posted[0]?.body).not.toHaveProperty('skills');
    expect(posted[0]?.body).not.toHaveProperty('base_sha');
    expect(posted[0]?.body).not.toHaveProperty('builder_sha');
    expect(posted[0]?.body).toMatchObject({ warnings: ['start_unrecorded'], ref: 'ALF-310' });
  });

  it('flags an unreadable subagent transcript', async () => {
    const { deps, posted } = harness();
    await runHook('session-start', deps);
    mkdirSync(path.join(world, 'projects', 'transcript', 'subagents', 'agent-c3.jsonl'));

    await runHook('stop', deps);

    expect(posted[1]?.body).toMatchObject({
      subagent_count: 3,
      warnings: ['subagents_unreadable'],
    });
  });

  it('falls back to CLAUDE_EFFORT when the transcript names no effort', async () => {
    const { deps, posted } = harness({ env: { CLAUDE_EFFORT: 'max' } });
    const bare = path.join(world, 'bare.jsonl');
    writeFileSync(
      bare,
      '{"type":"assistant","message":{"id":"m","model":"claude-opus-5-5","usage":{}}}\n',
    );

    await runHook('stop', {
      ...deps,
      readInput: () => Promise.resolve(JSON.stringify({ transcript_path: bare })),
    });

    expect(posted[0]?.body['effort_level']).toBe('max');
  });

  it('prints the body instead of posting it on a dry run', async () => {
    const { deps, posted, printed } = harness();
    await runHook('session-start', deps);
    posted.length = 0;

    await runHook('stop', deps, { dryRun: true });

    expect(posted).toEqual([]);
    expect(JSON.parse(printed.join(''))).toStrictEqual(CONTRACT);
  });
});

describe('the write', () => {
  it('sends Authorization only when LEDGER_API_KEY is set; the proxy adds it otherwise', async () => {
    const without = harness();
    await runHook('session-start', without.deps);
    expect(without.posted[0]?.headers).toEqual({ 'content-type': 'application/json' });

    const keyed = harness({ env: { LEDGER_API_KEY: 'fixture-key' } });
    await runHook('session-start', keyed.deps);
    expect(keyed.posted[0]?.headers).toMatchObject({ authorization: 'Bearer fixture-key' });
  });

  it('assumes https when ALFRED_BASE_URL was saved without a scheme', async () => {
    const { deps, posted } = harness({ env: { ALFRED_BASE_URL: 'alfred.example.com' } });

    await runHook('session-start', deps);

    expect(posted[0]?.url).toBe('https://alfred.example.com/api/code/sessions/record');
  });

  it('logs a refused write as time, event, session and status — no headers, no body', async () => {
    const { deps, printed, log } = harness({
      status: 401,
      env: { LEDGER_API_KEY: 'fixture-key' },
    });

    await runHook('session-start', deps);

    expect(log()).toEqual([`2026-10-03T09:12:41.000Z · session-start · ${SESSION} · 401`]);
    expect(printed).toEqual([]);
  });

  it.each([
    ['a network error', new TypeError('fetch failed'), 'TypeError'],
    ['a timeout', new DOMException('too slow', 'TimeoutError'), 'TimeoutError'],
  ])('swallows %s and logs its name', async (_label, fail, name) => {
    const { deps, log } = harness({ fail });

    await expect(runHook('session-start', deps)).resolves.toBeUndefined();

    expect(log()).toEqual([`2026-10-03T09:12:41.000Z · session-start · ${SESSION} · ${name}`]);
  });

  it('posts nothing, and logs why, when the transcript cannot be read', async () => {
    const { deps, posted, log } = harness();

    await runHook('stop', {
      ...deps,
      readInput: () => Promise.resolve('{"transcript_path":"/nope/missing.jsonl"}'),
    });

    expect(posted).toEqual([]);
    expect(log()).toEqual([`2026-10-03T09:12:41.000Z · stop · ${SESSION} · Error ENOENT`]);
  });
});
