/**
 * The To Inbox leg's database calls: which highlights are already recorded, the capture RPC, and
 * the leg's own health columns. Each is one subrequest.
 */
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';
import type { TodoArticle } from './todo';

/** Which of these highlights are already recorded in `instapaper_todos`. */
export async function recordedHighlights(
  env: SupabaseEnv,
  highlightIds: readonly number[],
): Promise<Set<number>> {
  const rows = await fetchJson<{ highlight_id: number }[]>(
    env,
    restQueryUrl(env, 'instapaper_todos', {
      select: 'highlight_id',
      highlight_id: `in.(${highlightIds.map(String).join(',')})`,
    }),
    {},
    'GET instapaper_todos',
  );
  return new Set(rows.map((row) => row.highlight_id));
}

/**
 * Write one article's TODOs: the record and the Inbox item of each, in one transaction. Returns
 * how many items it created — fewer than it was given when an overlapping run got there first.
 */
export function captureTodos(env: SupabaseEnv, article: TodoArticle): Promise<number> {
  return fetchJson<number>(
    env,
    restQueryUrl(env, 'rpc/capture_instapaper_todos', {}),
    {
      method: 'POST',
      body: JSON.stringify({ p_bookmark_id: article.bookmarkId, p_todos: article.todos }),
    },
    `POST rpc/capture_instapaper_todos (bookmark ${String(article.bookmarkId)})`,
  );
}

/**
 * Stamp how a run went: a clean pass, or its failure in the owner's words. Never throws, because
 * a failure to record a failure must not replace the one being recorded.
 */
export async function stampHealth(env: SupabaseEnv, now: Date, error?: string): Promise<void> {
  const at = now.toISOString();
  try {
    await fetchJson<unknown[]>(
      env,
      restQueryUrl(env, 'reader_health', { id: 'eq.1' }),
      {
        method: 'PATCH',
        body: JSON.stringify(
          error === undefined
            ? { to_inbox_last_success_at: at }
            : { to_inbox_last_error: error, to_inbox_last_error_at: at },
        ),
      },
      'PATCH reader_health',
    );
  } catch (error_) {
    console.error('to inbox: could not record the run', error_);
  }
}
