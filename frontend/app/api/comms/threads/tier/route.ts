import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { changeThreadTierSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { loadThreadTarget } from '@/lib/api/thread-target';
import { readCommAccount, recordCommCorrection } from '@/lib/data/comms-messages';
import type { CommMessageUpdate } from '@/lib/types';

// ---------------------------------------------------------------------------
// POST /api/comms/threads/tier — "Change tier" on a whole thread
//
// One judgment, so ONE correction: the lead's — the message that set the thread's tier, whose
// model tier is the thread's. A correction per message would put five near-identical examples of
// one thread in the few-shot set and skew it toward whatever thread the owner happened to correct.
//
// But every drawn message moves to the chosen tier, owner-judged: a thread sits in the highest tier
// any of its messages has, so a demotion that moved only the lead would put the thread straight
// back where it was. Re-picking the thread's own tier is not a correction and writes nothing.
//
// Only still-uncleared rows move, so a message a reply drained keeps its exit rather than being
// re-opened by a promotion.
// ---------------------------------------------------------------------------

export const POST = withSession(async (session, request) => {
  const { supabase } = session;

  const input = await parseRequestBody(request, changeThreadTierSchema);
  if (input instanceof Response) return input;

  const target = await loadThreadTarget(supabase, input);
  if (target instanceof Response) return target;
  const { lead, open } = target;
  if (lead.tier === input.tier || open.length === 0) return jsonOk({ messages: [] });

  const { data: account, error: accountError } = await readCommAccount(supabase, lead.account_id);
  if (accountError) {
    const { status, message } = mapSupabaseError(accountError);
    return jsonError(status, message);
  }

  const { error: correctionError } = await recordCommCorrection(supabase, {
    message: lead,
    accountLabel: account?.label ?? 'unknown account',
    chosenTier: input.tier,
    kind: 'tier_change',
  });
  if (correctionError) {
    const { status, message } = mapSupabaseError(correctionError);
    return jsonError(status, message);
  }

  const updates: CommMessageUpdate = { tier: input.tier, judged_by: 'owner' };
  const { data, error } = await supabase
    .from('comm_messages')
    .update(updates)
    .in(
      'id',
      open.map((message) => message.id),
    )
    .is('cleared_at', null)
    .select();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk({ messages: data });
});
