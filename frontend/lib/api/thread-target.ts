import type { SupabaseClient } from '@supabase/supabase-js';
import 'server-only';

import { jsonError } from '@/lib/api/responses';
import type { ThreadTargetInput } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { isQueued } from '@/lib/comms/queue';
import { readCommMessagesByIds } from '@/lib/data/comms-messages';
import type { Database } from '@/lib/database.types';
import type { CommMessage } from '@/lib/types';

/** A thread verb's checked target: every drawn message, and the lead among them. */
export interface ThreadTarget {
  lead: CommMessage;
  /** Every drawn message, the lead included, still uncleared or not. */
  messages: CommMessage[];
  /** The drawn messages still queued — the only rows a thread verb writes. */
  open: CommMessage[];
}

/**
 * Load the messages a thread verb names and check they are one thread, or answer why not: 404
 * when any id is missing, 400 when they span two accounts or thread keys. Checked before anything
 * is written, so a stale or forged list writes nothing.
 *
 * A row that left the queue since the view rendered — a reply drained it, a re-run moved it to FYI —
 * is NOT an error: it is in `messages` but not in `open`, so it keeps its state and the rest of the
 * thread still acts.
 */
export async function loadThreadTarget(
  supabase: SupabaseClient<Database>,
  { message_ids, lead_id }: ThreadTargetInput,
): Promise<ThreadTarget | Response> {
  const ids = [...new Set(message_ids)];
  const { data, error } = await readCommMessagesByIds(supabase, ids);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }
  const messages = data ?? [];
  const lead = messages.find((message) => message.id === lead_id);
  if (lead === undefined || messages.length !== ids.length) {
    return jsonError(404, 'Message not found');
  }
  const mixed = messages.some(
    (message) => message.account_id !== lead.account_id || message.thread_key !== lead.thread_key,
  );
  if (mixed) return jsonError(400, 'Those messages are not one thread');
  return { lead, messages, open: messages.filter((message) => isQueued(message)) };
}
