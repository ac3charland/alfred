/**
 * The digest's comms section in threads: the response queue grouped exactly as the Comms view
 * groups it, so the digest and the badge count the same obligations.
 *
 * A TWIN of `frontend/lib/comms/queue.ts` (`groupThreadsByTier`) over
 * `frontend/lib/comms/conversations.ts` (`groupConversations`, `CONVERSATION_GAP_MS`). Workers
 * cannot import from the frontend, so the rule is ported here; `threads.test.ts` carries the
 * frontend suite's grouping cases as a parity table, and a change to either side must change both.
 *
 * The rule: a thread is the queued messages sharing an account and `thread_key`; an iMessage
 * account's chat is also split wherever two consecutive queued messages are more than six hours
 * apart (exactly six keeps them together). A thread's tier is the highest of its messages', and its
 * lead is the newest message in that tier. Threads read newest message first, ties by that
 * message's id ascending.
 */

/** One queued message as `digest_facts` returns it in `comms.queue`. */
export interface DigestQueueRow {
  id: string;
  tier: QueuedTier;
  account_id: string;
  /** `null` when the account row is missing: treated as email, never split on time. */
  account_kind: string | null;
  thread_key: string;
  received_at: string;
  sender: string | null;
  account: string | null;
  ask: string | null;
}

export type QueuedTier = 'asap' | 'today' | 'whenever';

/** One thread: its tier, its lead, and its messages newest first. */
export interface DigestThread {
  tier: QueuedTier;
  lead: DigestQueueRow;
  messages: DigestQueueRow[];
}

/** The silence that splits an iMessage chat; a gap of exactly this long keeps it together. */
export const CONVERSATION_GAP_MS = 6 * 60 * 60 * 1000;

const RANK: Record<QueuedTier, number> = { asap: 0, today: 1, whenever: 2 };

/**
 * The queue newest first, ties broken by id ascending, as a new array. A binary insertion rather
 * than `.sort()` (unicorn/no-array-sort) or `.toSorted()` (not in this package's ES2022 lib), with
 * each time parsed once.
 */
function byArrival(queue: DigestQueueRow[]): DigestQueueRow[] {
  const sorted: { row: DigestQueueRow; at: number }[] = [];
  const before = (a: { row: DigestQueueRow; at: number }, b: typeof a): boolean =>
    a.at === b.at ? a.row.id < b.row.id : a.at > b.at;
  for (const row of queue) {
    const entry = { row, at: Date.parse(row.received_at) };
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const probe = sorted[middle];
      if (probe !== undefined && !before(entry, probe)) low = middle + 1;
      else high = middle;
    }
    sorted.splice(low, 0, entry);
  }
  return sorted.map(({ row }) => row);
}

/** Group the queue into threads, newest thread first. */
export function groupThreads(queue: DigestQueueRow[]): DigestThread[] {
  // Each group is created at its newest message, which is also where its lead search starts.
  const groups: { newest: DigestQueueRow; oldest: DigestQueueRow; messages: DigestQueueRow[] }[] =
    [];
  const open = new Map<string, (typeof groups)[number]>();
  for (const row of byArrival(queue)) {
    const key = `${row.account_id}\u0000${row.thread_key}`;
    const group = open.get(key);
    const quiet =
      group !== undefined &&
      row.account_kind === 'imessage' &&
      Date.parse(group.oldest.received_at) - Date.parse(row.received_at) > CONVERSATION_GAP_MS;
    if (group === undefined || quiet) {
      const fresh = { newest: row, oldest: row, messages: [row] };
      groups.push(fresh);
      open.set(key, fresh);
    } else {
      group.messages.push(row);
      group.oldest = row;
    }
  }

  return groups.map(({ newest, messages }) => {
    let lead = newest;
    for (const row of messages) if (RANK[row.tier] < RANK[lead.tier]) lead = row;
    return { tier: lead.tier, lead, messages };
  });
}
