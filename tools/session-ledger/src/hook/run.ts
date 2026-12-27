import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { GitHistory, gitIn } from '../git.ts';
import type { GitRunner } from '../git.ts';
import { skillPathsIn } from '../skills.ts';
import type { RecordedRow, StartState } from '../types.ts';
import { readSession } from './transcript.ts';

/**
 * The recording hook: a cloud session writes its own `code_sessions` row. `session-start` captures
 * the commit the session started from; `stop`, at the end of every turn, sends the whole picture
 * so far, so a missed write is healed by the next one.
 */

export type HookEvent = 'session-start' | 'stop';

/** The write may never hold up a turn for longer than this. */
const WRITE_TIMEOUT_MS = 5000;

export interface HookDeps {
  env: Record<string, string | undefined>;
  /** The hook's stdin, read only past the gate. */
  readInput: () => Promise<string>;
  fetchFn: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
  ) => Promise<{ ok: boolean; status: number }>;
  now: () => Date;
  tmpDir: string;
  /** Assemble the row and return it, sending and writing nothing. */
  dryRun?: boolean;
}

interface Target {
  sessionId: string;
  baseUrl: string;
}

/**
 * Only alfred's cloud sessions record: the ledger keys on `session_…` ids, which local sessions
 * lack, and only alfred's cloud environment sets `ALFRED_BASE_URL`.
 */
export function target(env: HookDeps['env']): Target | undefined {
  const id = env['CLAUDE_CODE_REMOTE_SESSION_ID'] ?? '';
  const url = env['ALFRED_BASE_URL'] ?? '';
  if (!id.startsWith('cse_') || url === '') return undefined;
  return {
    sessionId: `session_${id.slice('cse_'.length)}`,
    baseUrl: url.includes('://') ? url : `https://${url}`,
  };
}

const ledgerDir = (tmpDir: string): string => path.join(tmpDir, 'alfred-session-ledger');

/** `owner/name` from any remote URL form: https, ssh, or the cloud container's local proxy. */
function repoOf(git: GitRunner): string {
  const url = git(['remote', 'get-url', 'origin']).stdout.trim();
  const match = /([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  if (match === null) throw new Error('no origin remote');
  return `${String(match[1])}/${String(match[2])}`;
}

/** The last change to the prompt builders, or null when a shallow clone can't tell. */
function builderSha(git: GitRunner, root: string, base: string): string | null {
  const sha = new GitHistory(git).builderSha(base);
  if (sha === null) return null;
  // A shallow clone's oldest commit appears to have added every file, so it names no change.
  const shallow = git(['rev-parse', '--git-path', 'shallow']).stdout.trim();
  try {
    return readFileSync(path.resolve(root, shallow), 'utf8').includes(sha) ? null : sha;
  } catch {
    return sha; // A full clone has no shallow file.
  }
}

function captureStart(git: GitRunner, root: string): StartState {
  const base = git(['rev-parse', 'HEAD']).stdout.trim();
  return { base_sha: base, builder_sha: builderSha(git, root, base), repo: repoOf(git) };
}

function readState(file: string): StartState | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as StartState;
  } catch {
    return undefined;
  }
}

/** The start commit's two shas, each left out when unknown. */
function startFields(state: StartState): Pick<RecordedRow, 'base_sha' | 'builder_sha'> {
  return {
    base_sha: state.base_sha,
    ...(state.builder_sha === null ? {} : { builder_sha: state.builder_sha }),
  };
}

async function stopRow(
  deps: HookDeps,
  sessionId: string,
  git: GitRunner,
  state: StartState | undefined,
): Promise<RecordedRow> {
  const input = JSON.parse(await deps.readInput()) as { transcript_path?: unknown };
  const session = readSession(String(input.transcript_path));
  const { prompt } = session;
  const effort = session.effort ?? deps.env['CLAUDE_EFFORT'];
  const ref = prompt === undefined ? undefined : /^[A-Z]+-\d+/.exec(prompt)?.[0];
  const history = new GitHistory(git);

  return {
    event: 'stop',
    session_id: sessionId,
    repo: state?.repo ?? repoOf(git),
    ...(session.createdAt === undefined ? {} : { session_created_at: session.createdAt }),
    ...(state === undefined ? {} : startFields(state)),
    ...(prompt === undefined ? {} : { prompt }),
    ...(ref === undefined ? {} : { ref }),
    // Skills are read at the start commit, so without one there are none to send.
    ...(prompt === undefined || state === undefined
      ? {}
      : {
          skills: skillPathsIn(prompt).map((file) => ({
            path: file,
            blob_sha: history.blobAt(state.base_sha, file),
          })),
        }),
    ...(session.model === undefined ? {} : { model: session.model }),
    ...(session.servedModel === undefined ? {} : { served_model: session.servedModel }),
    ...(effort === undefined || effort === '' ? {} : { effort_level: effort }),
    ...session.usage,
    warnings:
      state === undefined ? ['start_unrecorded', ...session.warnings] : [...session.warnings],
  };
}

async function post(deps: HookDeps, baseUrl: string, row: RecordedRow): Promise<void> {
  const key = deps.env['LEDGER_API_KEY'];
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  // Normally the environment's proxy adds the credential.
  if (key !== undefined && key !== '') headers['authorization'] = `Bearer ${key}`;
  const response = await deps.fetchFn(new URL('/api/code/sessions/record', baseUrl).toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(String(response.status));
}

/** Run one hook event. Returns the row it assembled, or undefined when the gate is shut. */
export async function runHook(event: HookEvent, deps: HookDeps): Promise<RecordedRow | undefined> {
  const open = target(deps.env);
  if (open === undefined) return undefined;

  const root = deps.env['CLAUDE_PROJECT_DIR'] ?? process.cwd();
  const git = gitIn(root);
  const stateFile = path.join(ledgerDir(deps.tmpDir), `${open.sessionId}.json`);

  let row: RecordedRow;
  if (event === 'session-start') {
    const state = captureStart(git, root);
    if (deps.dryRun !== true) {
      mkdirSync(ledgerDir(deps.tmpDir), { recursive: true });
      writeFileSync(stateFile, JSON.stringify(state));
    }
    row = {
      event,
      session_id: open.sessionId,
      repo: state.repo,
      session_created_at: deps.now().toISOString(),
      ...startFields(state),
      warnings: [],
    };
  } else {
    row = await stopRow(deps, open.sessionId, git, readState(stateFile));
  }

  if (deps.dryRun !== true) await post(deps, open.baseUrl, row);
  return row;
}

/** Why a write failed, as one short token: never a header, a body or a message with data in it. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  if (/^\d{3}$/.test(error.message)) return error.message;
  const source = error.cause instanceof Error ? error.cause : error;
  return 'code' in source && typeof source.code === 'string' ? source.code : error.name;
}

/** Append one line to the hook's local log: the only trace a failure leaves. */
export function logFailure(
  deps: Pick<HookDeps, 'env' | 'now' | 'tmpDir'>,
  event: HookEvent,
  error: unknown,
): void {
  mkdirSync(ledgerDir(deps.tmpDir), { recursive: true });
  appendFileSync(
    path.join(ledgerDir(deps.tmpDir), 'hook.log'),
    `${deps.now().toISOString()} · ${event} · ${target(deps.env)?.sessionId ?? '-'} · ${reason(error)}\n`,
  );
}
