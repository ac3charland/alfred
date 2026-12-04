/**
 * Shared fixtures for the thread-verb route suites (`app/api/comms/threads/*`): one three-message
 * thread, a stranger from another thread, and the request builder. Test-only.
 */
import { makeChain, makeSupabaseDouble } from '@/lib/api/supabase-route-double';

export const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
export const LEAD_ID = '11111111-1111-4111-8111-111111111111';
export const SIBLING_ID = '11111111-1111-4111-8111-111111111112';
export const DRAINED_ID = '11111111-1111-4111-8111-111111111113';
export const STRANGER_ID = '11111111-1111-4111-8111-111111111114';

/** A message row as the thread routes read it. */
export function threadRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    account_id: ACCOUNT_ID,
    direction: 'inbound',
    thread_key: 'invoice-thread',
    rfc822_message_id: '<invoice-99@realplay.example>',
    sender_handle: 'dana@realplay.example',
    sender_name: 'Dana Whitfield',
    chat_name: null,
    participants: [],
    subject: 'Q3 invoice',
    body: 'Can you approve the Q3 invoice?',
    ask: 'Needs the Q3 invoice approved.',
    tier: 'today',
    judged_by: 'model',
    cleared_at: null,
    cleared_by: null,
    inbox_item_id: null,
    ...overrides,
  };
}

export const LEAD = threadRow(LEAD_ID, { tier: 'asap' });
export const SIBLING = threadRow(SIBLING_ID);
export const DRAINED = threadRow(DRAINED_ID, {
  cleared_at: '2026-02-01T09:00:00.000Z',
  cleared_by: 'reply',
});
export const STRANGER = threadRow(STRANGER_ID, { thread_key: 'another-thread' });
export const ACCOUNT = { id: ACCOUNT_ID, kind: 'gmail', label: 'RealPlay' };

/**
 * A double whose FIRST `comm_messages` chain answers the thread read with `read`, and whose later
 * ones answer the write with `written` — the double resolves every awaited chain on a table the
 * same way, and a thread route awaits two.
 */
export function threadDouble(
  read: unknown[],
  written: unknown[] = [],
  rpc?: Parameters<typeof makeSupabaseDouble>[1],
): ReturnType<typeof makeSupabaseDouble> {
  const supabase = makeSupabaseDouble(
    {
      comm_messages: { list: { data: written } },
      comm_accounts: { maybeSingle: { data: ACCOUNT } },
      comm_corrections: { single: { data: { id: 'correction' } } },
    },
    rpc,
  );
  const readChain = makeChain({ list: { data: read } });
  let readsLeft = 1;
  supabase.from.mockImplementation((name: string): ReturnType<typeof makeChain> => {
    if (name === 'comm_messages' && readsLeft > 0) {
      readsLeft -= 1;
      return readChain;
    }
    return supabase.table(name);
  });
  return supabase;
}

/** A POST to one thread route with `body`. */
export function threadRequest(path: string, body: unknown): Request {
  return new Request(`http://localhost/api/comms/threads/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
