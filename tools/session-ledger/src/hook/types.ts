/**
 * The body the recording hook posts to POST /api/code/sessions/record, one per hook event. It is
 * a `code_sessions` row restricted to what a running session can observe — never a cost (alfred
 * prices the usage) and never a PR outcome (the backfill owns those). The route validates exactly
 * this shape (recordedRowSchema in frontend/lib/api/schemas.ts).
 */

/** One model's usage on one side of the session (main thread or subagents). */
export interface Usage {
  /** Distinct API responses. */
  requests: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write_5m: number;
  cache_write_1h: number;
  /** Counted, never priced: the published model table has no search rate. */
  web_search: number;
}

export type UsageByModel = Record<string, Usage>;

/** The warning codes the hook itself sends; the RPCs own transcript_regressed and price_unknown. */
export type HookWarning = 'start_unrecorded' | 'subagents_unreadable';

export interface SkillRef {
  path: string;
  blob_sha: string | null;
}

export interface RecordedRow {
  event: 'session-start' | 'stop';
  session_id: string;
  repo: string;
  session_created_at?: string;
  base_sha?: string;
  builder_sha?: string | null;
  prompt?: string;
  skills?: SkillRef[];
  ref?: string;
  model?: string;
  served_model?: string;
  effort_level?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  subagent_count?: number;
  usage_by_model?: { main: UsageByModel; subagents: UsageByModel };
  warnings: HookWarning[];
}
