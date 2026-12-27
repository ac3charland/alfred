import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { clearThreadSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { loadThreadTarget } from '@/lib/api/thread-target';

// ---------------------------------------------------------------------------
// POST /api/comms/threads/clear — "Not replying" on a whole thread
//
// The owner owes the thread one reply, so declining it declines every message the view drew in
// it. Like the message verb it records nothing: the verdicts were right, and the owner is choosing
// not to answer. Only the drawn ids are written, and only those still uncleared — a row a reply
// drained meanwhile keeps its `reply` exit, and one that arrived after the view rendered is not in
// the list at all, so it stays queued.
// ---------------------------------------------------------------------------

export const POST = withSession(async (session, request) => {
  const { supabase } = session;

  const input = await parseRequestBody(request, clearThreadSchema);
  if (input instanceof Response) return input;

  const target = await loadThreadTarget(supabase, input);
  if (target instanceof Response) return target;
  if (target.open.length === 0) return jsonOk({ messages: [] });

  const { data, error } = await supabase
    .from('comm_messages')
    .update({ cleared_at: new Date().toISOString(), cleared_by: input.exit })
    .in(
      'id',
      target.open.map((message) => message.id),
    )
    .is('cleared_at', null)
    .select();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk({ messages: data });
});
