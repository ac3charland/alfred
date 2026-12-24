import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { reorderCodeSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';

// ---------------------------------------------------------------------------
// POST /api/code/reorder — commit one Backlog chevron burst (ALF-250)
//
// One atomic `reorder_code_priorities(refs, priorities)` RPC: every touched story's FINAL rank
// in one statement, so each row is written once (no intermediate rank ever reaches a realtime
// subscriber) and a stale burst — ranks that aren't a permutation of those stories' current
// ones — is refused rather than applied. Keyed by `ref` (KEY-N). Returns the updated rows.
// ---------------------------------------------------------------------------

export const POST = withSession(async (session, request) => {
  const { supabase } = session;

  const input = await parseRequestBody(request, reorderCodeSchema);
  if (input instanceof Response) return input;

  const { data, error } = await supabase.rpc('reorder_code_priorities', {
    p_refs: input.ranks.map((rank) => rank.ref),
    p_priorities: input.ranks.map((rank) => rank.priority),
  });

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk({ rows: data });
});
