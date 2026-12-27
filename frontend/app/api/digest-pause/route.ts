import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk, noContent } from '@/lib/api/responses';
import { digestPauseSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { isResumeOnAccepted } from '@/lib/digest-pause';

// ---------------------------------------------------------------------------
// /api/digest-pause — the morning digest's one-row pause
//
// The row's presence is the pause; `claim_notifications` skips a digest while it holds. Pausing
// upserts on the fixed `id = true`, so a second pause (Change pause…) replaces the first and
// there is never more than one. Resuming deletes it.
// ---------------------------------------------------------------------------

const COLUMNS = 'paused_at, resume_on';

/** GET — the stored pause, or `null`. An expired row is returned as is; the UI reads it as off. */
export const GET = withSession(async ({ supabase }) => {
  const { data, error } = await supabase.from('digest_pause').select(COLUMNS).maybeSingle();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data);
});

/**
 * PUT `{ resume_on }` — pause until a date, or with no end date (`null`). The range is checked
 * against the server's UTC today, a day wider each way than the browser's picker, so a browser in
 * another zone is never refused a day its own calendar offered.
 */
export const PUT = withSession(async ({ supabase }, request) => {
  const input = await parseRequestBody(request, digestPauseSchema);
  if (input instanceof Response) return input;

  const now = new Date().toISOString();
  if (input.resume_on !== null && !isResumeOnAccepted(input.resume_on, now.slice(0, 10))) {
    return jsonError(400, 'resume_on is out of range');
  }

  const { data, error } = await supabase
    .from('digest_pause')
    .upsert({ id: true, resume_on: input.resume_on, paused_at: now }, { onConflict: 'id' })
    .select(COLUMNS)
    .single();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data);
});

/** DELETE — resume now. Idempotent: with no row it is still a 204. */
export const DELETE = withSession(async ({ supabase }) => {
  const { error } = await supabase.from('digest_pause').delete().eq('id', true);

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return noContent();
});
