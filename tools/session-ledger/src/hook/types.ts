import type { SkillRef } from '../types.ts';

/** One model's token use. Keys match what `code_session_cost` reads in the database. */
export interface Usage {
  requests: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write_5m: number;
  cache_write_1h: number;
  web_search: number;
}

/** `code_sessions.usage_by_model`: the main thread apart from the subagents, each by model. */
export interface UsageByModel {
  main: Record<string, Usage>;
  subagents: Record<string, Usage>;
}

export type HookEvent = 'session-start' | 'stop';

export type HookWarning = 'start_unrecorded' | 'subagents_unreadable';

/**
 * The body of POST /api/code/sessions/record (recordedRowSchema in frontend/lib/api/schemas.ts),
 * which `__fixtures__/recorded-row.json` pins for both sides. It never carries a cost: alfred
 * prices the usage.
 */
export interface RecordedRow {
  event: HookEvent;
  session_id: string;
  repo: string;
  session_created_at?: string | undefined;
  /** The commit the session started on, repeated on every write once the start captured it. */
  base_sha?: string | undefined;
  /** Null when the builder's last change is older than the shallow history reaches. */
  builder_sha?: string | null | undefined;
  prompt?: string | undefined;
  skills?: SkillRef[] | undefined;
  ref?: string | undefined;
  model?: string | undefined;
  served_model?: string | undefined;
  effort_level?: string | undefined;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  subagent_count?: number;
  usage_by_model?: UsageByModel;
  warnings: HookWarning[];
}
