import { withSession } from '@/lib/api/auth';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getCodeRankList } from '@/lib/data/code';

// ---------------------------------------------------------------------------
// GET /api/code/ranks — every story's Backlog rank and nothing else. The store re-reads ranks
// after each burst of reorders (ALF-250), which the full list (specs, notes) is too heavy for.
// ---------------------------------------------------------------------------

export const GET = withSession(async () => {
  const { data, error } = await getCodeRankList();
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data);
});
