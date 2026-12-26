import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { threadInboxItemSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { loadThreadTarget } from '@/lib/api/thread-target';
import { inboxItemArgs } from '@/lib/comms/inbox-item';
import { threadLead } from '@/lib/comms/queue';
import { readCommAccount } from '@/lib/data/comms-messages';
import type { CommMessage, Item } from '@/lib/types';

// ---------------------------------------------------------------------------
// POST /api/comms/threads/inbox-item — one Inbox item for a whole thread
//
// One obligation, one task: the item is built from the lead exactly as the message route builds
// one, and every other drawn message is cleared to it in the same `comm_create_inbox_item` call
// (`p_also_clear`), so the item and the clears commit together. Idempotency stays in the RPC: a
// lead already linked to a live item reuses it and still clears the others, so a retry mints no
// second item. The RPC re-checks the thread and skips rows already cleared.
//
// The drawn lead builds the item only while it is still queued, or already cleared to an item (a
// retry). One a reply drained keeps its `reply` exit: the item is built from the lead of what is
// still open instead, and with nothing open there is nothing to make an item of — 409.
// ---------------------------------------------------------------------------

/** What `comm_create_inbox_item` returns. */
interface ThreadItemRpcResult {
  item: Item;
  /** The lead. */
  message: CommMessage;
  /** The other messages it cleared to the item. */
  cleared: CommMessage[];
  /** true = a fresh item was minted this call; false = the lead's linked item was reused. */
  created: boolean;
}

/** Narrow the RPC's `json` return to the shape this route relies on. */
function isThreadItemRpcResult(value: unknown): value is ThreadItemRpcResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'item' in value &&
    'message' in value &&
    'cleared' in value &&
    Array.isArray(value.cleared) &&
    'created' in value &&
    typeof value.created === 'boolean'
  );
}

export const POST = withSession(async (session, request) => {
  const { supabase } = session;

  const input = await parseRequestBody(request, threadInboxItemSchema);
  if (input instanceof Response) return input;

  const target = await loadThreadTarget(supabase, input);
  if (target instanceof Response) return target;
  const { open } = target;
  const keepsLead = open.includes(target.lead) || target.lead.inbox_item_id !== null;
  const lead = keepsLead ? target.lead : threadLead(open);
  if (lead === undefined) return jsonError(409, 'Nothing in this thread is waiting for a reply');

  const { data: account, error: accountError } = await readCommAccount(supabase, lead.account_id);
  if (accountError) {
    const { status, message } = mapSupabaseError(accountError);
    return jsonError(status, message);
  }

  const { data, error } = await supabase.rpc('comm_create_inbox_item', {
    ...inboxItemArgs(lead, account ?? undefined),
    p_also_clear: open.filter((message) => message.id !== lead.id).map((message) => message.id),
  });

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }
  if (!isThreadItemRpcResult(data)) {
    return jsonError(500, 'comm_create_inbox_item returned an unexpected shape');
  }

  return jsonOk(
    { messages: [data.message, ...data.cleared], item: data.item, created: data.created },
    data.created ? 201 : 200,
  );
});
