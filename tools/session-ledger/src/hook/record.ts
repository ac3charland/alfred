import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { GitHistory } from '../git.ts';
import type { GitRunner } from '../git.ts';
import { skillPathsIn } from '../replay.ts';
import { byString, sortedBy } from '../sort.ts';
import { captureStart, currentRepo, hookDir, readState, writeState } from './start.ts';
import type { StartState } from './start.ts';
import { readTranscripts } from './transcript.ts';
import type { Transcripts } from './transcript.ts';
import type { HookWarning, RecordedRow, Usage, UsageByModel } from './types.ts';

/**
 * The recording hook: each alfred cloud session writes its own `code_sessions` row as it runs.
 * SessionStart captures the start commit and writes the row's first version; every Stop (the end
 * of each main-thread turn) re-reads the transcripts and writes the whole picture so far, so a
 * missed write is healed by the next one. The server prices the tokens and decides which columns
 * a write may change (record_code_session).
 *
 * It must never disturb the session it runs in: it prints nothing (SessionStart stdout is
 * injected into the session's context), never throws to its caller, and logs a failure as one
 * line — never a header or a body — to `hook.log` beside its state files.
 */

export type HookFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

export interface HookDeps {
  env: Readonly<Record<string, string | undefined>>;
  readStdin: () => Promise<string>;
  fetchFn: HookFetch;
  now: () => Date;
  /** A git runner over the session's working tree. */
  git: (cwd: string) => GitRunner;
  /** The directory state files and the log live under (os.tmpdir() in production). */
  tmp: string;
  /** The working directory to fall back on when stdin names none. */
  cwd: string;
  /** Where --dry-run prints the assembled row; nothing else is ever written. */
  print: (text: string) => void;
}

/** One write waits this long at most; the next Stop is the retry. */
export const FETCH_TIMEOUT_MS = 5000;

const EVENTS = ['session-start', 'stop'] as const;
type HookEvent = (typeof EVENTS)[number];

const REF_RE = /^[A-Z]+-\d+/;

/**
 * The ledger id, or undefined when this session must not record itself: only a cloud session
 * (a `cse_…` id, whose suffix the `session_…` link shares) in the alfred environment (the only
 * one that sets ALFRED_BASE_URL) records. A dry run needs no base URL — it posts nothing.
 */
export function ledgerSessionId(
  env: HookDeps['env'],
  { dryRun }: { dryRun: boolean },
): string | undefined {
  const remoteId = env['CLAUDE_CODE_REMOTE_SESSION_ID'] ?? '';
  if (!remoteId.startsWith('cse_') || remoteId.length === 'cse_'.length) return undefined;
  if (!dryRun && (env['ALFRED_BASE_URL'] ?? '') === '') return undefined;
  return `session_${remoteId.slice('cse_'.length)}`;
}

/** The record route on alfred's host. The cloud environment's base URL can lack its scheme. */
export function recordUrl(baseUrl: string): string {
  const withScheme = /^https?:\/\//.test(baseUrl) ? baseUrl : `https://${baseUrl}`;
  return new URL('/api/code/sessions/record', withScheme).toString();
}

function addUsage(total: Usage, usage: Usage): void {
  for (const key of Object.keys(usage) as (keyof Usage)[]) total[key] += usage[key];
}

function totals(...sides: UsageByModel[]): Usage {
  const total: Usage = {
    requests: 0,
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    web_search: 0,
  };
  for (const side of sides) for (const usage of Object.values(side)) addUsage(total, usage);
  return total;
}

/** The Stop body: usage, the prompt and what derives from it. Never a cost. */
export function stopRow(
  sessionId: string,
  repo: string,
  transcripts: Transcripts,
  start: StartState | undefined,
  { env, history }: { env: HookDeps['env']; history: GitHistory },
): RecordedRow {
  const warnings = new Set<HookWarning>(transcripts.warnings);
  if (start === undefined) warnings.add('start_unrecorded');
  const row: RecordedRow = { event: 'stop', session_id: sessionId, repo, warnings: [] };
  const { main } = transcripts;

  if (main?.createdAt !== undefined) row.session_created_at = main.createdAt;
  if (main?.prompt !== undefined) {
    row.prompt = main.prompt;
    if (start !== undefined) {
      row.skills = skillPathsIn(main.prompt).map((skill) => ({
        path: skill,
        blob_sha: history.blobAt(start.base_sha, skill),
      }));
    }
    const ref = REF_RE.exec(main.prompt)?.[0];
    if (ref !== undefined) row.ref = ref;
  }
  if (main?.model !== undefined) row.model = main.model;
  if (main?.servedModel !== undefined) row.served_model = main.servedModel;
  const effort = main?.effort ?? env['CLAUDE_EFFORT'];
  if (effort !== undefined && effort !== '') row.effort_level = effort;

  // Without a main transcript there is nothing to count — a zero would read as a regression.
  if (main !== undefined) {
    const total = totals(main.usage, transcripts.subagents);
    row.input_tokens = total.input;
    row.output_tokens = total.output;
    row.cache_read_tokens = total.cache_read;
    row.cache_write_tokens = total.cache_write_5m + total.cache_write_1h;
    row.subagent_count = transcripts.subagentCount;
    row.usage_by_model = { main: main.usage, subagents: transcripts.subagents };
  }
  row.warnings = sortedBy(warnings, byString);
  return row;
}

interface StopInput {
  transcript_path?: unknown;
  cwd?: unknown;
}

function parseStdin(text: string): StopInput {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function logFailure(deps: HookDeps, event: string, sessionId: string, reason: string): void {
  try {
    mkdirSync(hookDir(deps.tmp), { recursive: true });
    appendFileSync(
      path.join(hookDir(deps.tmp), 'hook.log'),
      `${deps.now().toISOString()} · ${event} · ${sessionId} · ${reason}\n`,
    );
  } catch {
    // Nowhere left to report to; staying silent is the contract.
  }
}

async function assemble(
  event: HookEvent,
  sessionId: string,
  deps: HookDeps,
  dryRun: boolean,
): Promise<RecordedRow | string> {
  const input = parseStdin(await deps.readStdin());
  const git = deps.git(typeof input.cwd === 'string' ? input.cwd : deps.cwd);

  if (event === 'session-start') {
    const start = captureStart(git);
    if (start === undefined) return 'no_git_state';
    if (!dryRun) writeState(deps.tmp, sessionId, start);
    return {
      event,
      session_id: sessionId,
      repo: start.repo,
      base_sha: start.base_sha,
      builder_sha: start.builder_sha,
      session_created_at: deps.now().toISOString(),
      warnings: [],
    };
  }

  const start = readState(deps.tmp, sessionId);
  const repo = start?.repo ?? currentRepo(git);
  if (repo === undefined) return 'no_repo';
  const transcripts =
    typeof input.transcript_path === 'string'
      ? readTranscripts(input.transcript_path)
      : { subagents: {}, subagentCount: 0, warnings: [] };
  return stopRow(sessionId, repo, transcripts, start, {
    env: deps.env,
    history: new GitHistory(git),
  });
}

/**
 * Runs one hook event: `session-start` or `stop`, optionally `--dry-run` (print the row, post
 * nothing, write no state). Resolves in every case; a failure is only logged.
 */
export async function runHook(argv: readonly string[], deps: HookDeps): Promise<void> {
  const [event] = argv;
  const dryRun = argv.includes('--dry-run');
  if (!EVENTS.includes(event as HookEvent)) return;
  const sessionId = ledgerSessionId(deps.env, { dryRun });
  if (sessionId === undefined) return;

  try {
    const row = await assemble(event as HookEvent, sessionId, deps, dryRun);
    if (typeof row === 'string') {
      logFailure(deps, String(event), sessionId, row);
      return;
    }
    if (dryRun) {
      deps.print(`${JSON.stringify(row, undefined, 2)}\n`);
      return;
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // Normally the environment's proxy adds the ledger credential; a key in the env is the fallback.
    const key = deps.env['LEDGER_API_KEY'];
    if (key !== undefined && key !== '') headers['authorization'] = `Bearer ${key}`;
    const response = await deps.fetchFn(recordUrl(deps.env['ALFRED_BASE_URL'] ?? ''), {
      method: 'POST',
      headers,
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) logFailure(deps, String(event), sessionId, `HTTP ${String(response.status)}`);
  } catch (error) {
    // The error's name only (TypeError, TimeoutError, …): a message can quote a URL or a body.
    // Duck-typed, because an abort's DOMException isn't an Error in every realm.
    const name = (error as { name?: unknown } | null)?.name;
    logFailure(deps, String(event), sessionId, typeof name === 'string' ? name : 'Error');
  }
}
