import { withSession } from '@/lib/api/auth';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getStoryDetail } from '@/lib/data/code';

// GET /api/code/[ref]/detail — what opening a ticket loads: its spec snapshot and the Claude Code
// sessions recorded against it. Keyed by `ref`, like the sibling PATCH.
export const GET = withSession(
  async (session, _request, context: { params: Promise<{ ref: string }> }) => {
    const { ref } = await context.params;

    const { data, error } = await getStoryDetail(session.supabase, ref);
    if (error) {
      const { status, message } = mapSupabaseError(error);
      return jsonError(status, message);
    }
    if (data === null) return jsonError(404, 'Story not found');

    return jsonOk(data);
  },
);
