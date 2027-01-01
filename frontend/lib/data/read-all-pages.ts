import type { PostgrestError } from '@supabase/supabase-js';

/**
 * PostgREST caps a response at the project's `Max rows` (1000 by default) and TRUNCATES SILENTLY,
 * so a list read over a growing table is walked a page at a time. The caller's query must carry a
 * total order, or two pages can return one row twice and never return another.
 */
export const PAGE_SIZE = 1000;

/** A read that never returns a short page is a fault, reported rather than truncated. */
export const MAX_PAGES = 100;

function pagingError(): PostgrestError {
  const error = {
    name: 'PostgrestError',
    message: `List read did not terminate within ${String(MAX_PAGES)} pages`,
    details: '',
    hint: '',
    code: 'PGRST_PAGING',
  };
  return { ...error, toJSON: () => error };
}

export type ListResult<Row> = { data: Row[]; error: null } | { data: null; error: PostgrestError };

/** Every row of `readPage`'s query: `readPage(from, to)` is one `.range(from, to)` of it. */
export async function readAllPages<Row>(
  readPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: Row[] | null; error: PostgrestError | null }>,
): Promise<ListResult<Row>> {
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await readPage(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE_SIZE) return { data: rows, error: null };
  }
  return { data: null, error: pagingError() };
}
