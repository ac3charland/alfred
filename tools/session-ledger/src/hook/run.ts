import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { skillPathsIn } from '../skills.ts';
import { builderSha, gitAt, headSha, repoName, skillsAt } from './repo-facts.ts';
import { readTranscript } from './transcript.ts';
import type { HookEvent, HookWarning, RecordedRow } from './types.ts';

/**
 * The recording hook: a cloud session writes its own `code_sessions` row, once as it starts and
 * again at the end of every turn. Each write is the whole picture so far, so a missed one is
 * healed by the next; there are no retries.
 *
 * It must never disturb the session it records: nothing is printed (a SessionStart hook's stdout
 * lands in the session's context), nothing throws, and a failure is one line in a local log.
 */

const POST_TIMEOUT_MS = 5000;
const CLOUD_ID_RE = /^cse_([A-Za-z0-9]+)$/;
const TICKET_REF_RE = /^[A-Z]+-\d+/;

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<Response>;

export interface HookDeps {
  env: Record<string, string | undefined>;
  /** Where the start state and the failure log live. */
  stateDir: string;
  now: () => Date;
  /** The hook's JSON input, from stdin. */
  readInput: () => Promise<string>;
  /** Only ever called on a dry run. */
  print: (text: string) => void;
  fetchFn: FetchLike;
}

interface StartState {
  base_sha?: string;
  builder_sha?: string | null;
}

interface Session {
  id: string;
  appUrl: string;
  projectDir: string;
}

/**
 * Only a cloud session in alfred's environment records itself. The ledger keys on the cloud
 * session id, which a local run has none of, and ALFRED_BASE_URL is set in that environment alone
 * — so a fork of this public repo sends nothing anywhere.
 */
function sessionFrom(env: HookDeps['env']): Session | undefined {
  const match = CLOUD_ID_RE.exec(env['CLAUDE_CODE_REMOTE_SESSION_ID'] ?? '');
  const base = env['ALFRED_BASE_URL']?.trim() ?? '';
  if (match === null || base === '') return undefined;
  return {
    id: `session_${String(match[1])}`,
    // The environment's value may have been saved without a scheme.
    appUrl: base.includes('://') ? base : `https://${base}`,
    projectDir: env['CLAUDE_PROJECT_DIR'] ?? '.',
  };
}

/**
 * An error's name, plus its system code when it has one. Never a message: those quote data. Read
 * by shape, since a system error need not come from this realm's `Error`.
 */
function errorName(error: unknown): string {
  const { name, code, cause } = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    cause?: { code?: unknown };
  };
  const label = typeof name === 'string' ? name : 'Error';
  const system = cause?.code ?? code;
  return typeof system === 'string' ? `${label} ${system}` : label;
}

/** Append one line to the log: ISO time · event · session · HTTP status or error name. */
export function logFailure(
  deps: Pick<HookDeps, 'stateDir' | 'now'>,
  event: string,
  sessionId: string,
  what: string,
): void {
  try {
    mkdirSync(deps.stateDir, { recursive: true });
    appendFileSync(
      path.join(deps.stateDir, 'hook.log'),
      `${[deps.now().toISOString(), event, sessionId, what].join(' · ')}\n`,
    );
  } catch {
    // Nowhere left to say so.
  }
}

function stateFile(deps: HookDeps, session: Session): string {
  return path.join(deps.stateDir, `${session.id}.json`);
}

function readState(deps: HookDeps, session: Session): StartState {
  try {
    return JSON.parse(readFileSync(stateFile(deps, session), 'utf8')) as StartState;
  } catch {
    return {};
  }
}

function requireRepo(projectDir: string): string {
  const repo = repoName(gitAt(projectDir));
  if (repo === undefined) throw new Error('no origin remote');
  return repo;
}

/** Note where the session started, before it changes anything, and remember it for the stops. */
function startRow(deps: HookDeps, session: Session): RecordedRow {
  const git = gitAt(session.projectDir);
  const base = headSha(git);
  const builder = builderSha(git);
  const state: StartState = base === undefined ? {} : { base_sha: base, builder_sha: builder };
  mkdirSync(deps.stateDir, { recursive: true });
  writeFileSync(stateFile(deps, session), JSON.stringify(state));
  return {
    event: 'session-start',
    session_id: session.id,
    repo: requireRepo(session.projectDir),
    base_sha: base,
    builder_sha: builder,
    session_created_at: deps.now().toISOString(),
    warnings: [],
  };
}

/** Everything the transcripts say so far. */
async function stopRow(deps: HookDeps, session: Session): Promise<RecordedRow> {
  const input = JSON.parse(await deps.readInput()) as { transcript_path?: unknown };
  if (typeof input.transcript_path !== 'string') throw new TypeError('no transcript_path');
  const transcript = readTranscript(input.transcript_path);

  const { base_sha: base, builder_sha: builder } = readState(deps, session);
  const warnings: HookWarning[] = [];
  if (base === undefined) warnings.push('start_unrecorded');
  if (transcript.subagentsUnreadable) warnings.push('subagents_unreadable');

  const { prompt, totals, usageByModel } = transcript;
  // No main-thread response counted means the transcript wasn't understood. Unknown is not zero:
  // a zero usage would be stored as the session's, and no backfill could correct it.
  const usage =
    Object.keys(usageByModel.main).length === 0
      ? {}
      : {
          input_tokens: totals.input,
          output_tokens: totals.output,
          cache_read_tokens: totals.cacheRead,
          cache_write_tokens: totals.cacheWrite,
          subagent_count: transcript.subagentCount,
          usage_by_model: usageByModel,
        };
  return {
    event: 'stop',
    session_id: session.id,
    repo: requireRepo(session.projectDir),
    session_created_at: transcript.sessionCreatedAt,
    // Repeated from the start, in case that write never arrived.
    base_sha: base,
    builder_sha: builder,
    prompt,
    skills:
      prompt === undefined || base === undefined
        ? undefined
        : skillsAt(gitAt(session.projectDir), base, skillPathsIn(prompt)),
    ref: TICKET_REF_RE.exec(prompt ?? '')?.[0],
    model: transcript.model,
    served_model: transcript.servedModel,
    effort_level: transcript.effort ?? deps.env['CLAUDE_EFFORT'],
    ...usage,
    warnings,
  };
}

async function post(deps: HookDeps, session: Session, body: string): Promise<number | undefined> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  // Normally absent: the environment's proxy adds the credential for alfred's host.
  const key = deps.env['LEDGER_API_KEY'];
  if (key) headers['authorization'] = `Bearer ${key}`;
  const response = await deps.fetchFn(
    new URL('/api/code/sessions/record', session.appUrl).toString(),
    { method: 'POST', headers, body, signal: AbortSignal.timeout(POST_TIMEOUT_MS) },
  );
  await response.body?.cancel();
  return response.ok ? undefined : response.status;
}

/** Record one hook event. Resolves whatever happens. */
export async function runHook(
  event: HookEvent,
  deps: HookDeps,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<void> {
  const session = sessionFrom(deps.env);
  if (session === undefined) return;
  try {
    const row = event === 'stop' ? await stopRow(deps, session) : startRow(deps, session);
    const body = JSON.stringify(row);
    if (dryRun) {
      deps.print(`${JSON.stringify(row, undefined, 2)}\n`);
      return;
    }
    const refused = await post(deps, session, body);
    if (refused !== undefined) logFailure(deps, event, session.id, String(refused));
  } catch (error) {
    logFailure(deps, event, session.id, errorName(error));
  }
}
