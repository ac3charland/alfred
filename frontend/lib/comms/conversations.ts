import { stableSorted } from '@/lib/sort';
import type { CommAccount, CommMessage } from '@/lib/types';

/**
 * How the FYI shelf is read by conversation: one email thread, or one burst of an iMessage chat.
 *
 * The unit of the module stays the message — this is a way of drawing the shelf, derived from the
 * rows on it. It lives here rather than in the view because the server needs the same rule: a
 * shelf page is completed to whole conversations before it is sent, and two copies of the rule
 * would let the client and the server disagree about where a conversation ends.
 */

/**
 * How long an iMessage chat may go quiet before what follows is a different conversation. A chat's
 * thread key never changes, so without a split sixty days of texting one person would be one row.
 * A gap of exactly this long still belongs together.
 */
export const CONVERSATION_GAP_MS = 6 * 60 * 60 * 1000;

type Accounts = readonly Pick<CommAccount, 'id' | 'kind'>[];

export interface ShelfConversation {
  /**
   * `conv:` + the oldest message's id, which a newer message joining leaves alone. The prefix
   * keeps it disjoint from message ids, since both are selectable.
   */
  id: string;
  /** Newest → oldest, the order they are drawn in. */
  messages: CommMessage[];
  /** `messages[0]`: what the collapsed row shows. */
  newest: CommMessage;
}

/** Newest first, then by id — the order the server pages the shelf in. */
function byArrival(a: CommMessage, b: CommMessage): number {
  return Date.parse(b.received_at) - Date.parse(a.received_at) || a.id.localeCompare(b.id);
}

function isChat(message: CommMessage, accounts: Accounts): boolean {
  return accounts.some(
    (account) => account.id === message.account_id && account.kind === 'imessage',
  );
}

/**
 * Group shelf rows into conversations, newest conversation first. Rows share a conversation when
 * they share an account and a thread key; an iMessage chat is also split wherever two neighbouring
 * rows are more than {@link CONVERSATION_GAP_MS} apart. Email is never split by time — a thread is
 * already a bounded unit. Only the rows given are read, so a queued message in the middle of a
 * burst does not split the burst around it.
 */
export function groupConversations(
  shelf: readonly CommMessage[],
  accounts: Accounts,
): ShelfConversation[] {
  const groups: CommMessage[][] = [];
  const latestByThread = new Map<string, CommMessage[]>();
  for (const message of stableSorted(shelf, byArrival)) {
    // Thread keys are per account: two mailboxes may well use the same one.
    const thread = JSON.stringify([message.account_id, message.thread_key]);
    const group = latestByThread.get(thread);
    const previous = group?.at(-1);
    const quiet =
      previous !== undefined &&
      Date.parse(previous.received_at) - Date.parse(message.received_at) > CONVERSATION_GAP_MS;
    if (group === undefined || (quiet && isChat(message, accounts))) {
      const started = [message];
      latestByThread.set(thread, started);
      groups.push(started);
    } else {
      group.push(message);
    }
  }

  // Rows were walked newest first, so the groups already stand in the order of their newest rows.
  return groups.flatMap((messages) => {
    const newest = messages[0];
    const oldest = messages.at(-1);
    if (newest === undefined || oldest === undefined) return [];
    return [{ id: `conv:${oldest.id}`, messages, newest }];
  });
}

/**
 * The thread keys a page of the shelf may hold only part of — the ones whose older rows have to be
 * read before the page is whole. `page` is the newest rows of the shelf, so anything unread is at
 * or before its oldest row.
 *
 * Threads interleave in time, so every conversation on the page is a candidate, not just the one
 * the edge landed in. An iMessage conversation can only reach below the edge while its own oldest
 * row is within the gap of it; an email thread can from anywhere.
 */
export function threadsOpenAtEdge(page: readonly CommMessage[], accounts: Accounts): string[] {
  const conversations = groupConversations(page, accounts);
  const edge = Math.min(...page.map((message) => Date.parse(message.received_at)));
  const open = conversations.filter(({ messages, newest }) => {
    const oldest = messages.at(-1) ?? newest;
    return (
      !isChat(oldest, accounts) || Date.parse(oldest.received_at) - edge <= CONVERSATION_GAP_MS
    );
  });
  return [...new Set(open.map(({ newest }) => newest.thread_key))];
}

/**
 * Of the `older` shelf rows, the ones belonging to a conversation the page already holds part of —
 * what has to be added to the page for every conversation on it to be whole.
 */
export function completingRows(
  page: readonly CommMessage[],
  older: readonly CommMessage[],
  accounts: Accounts,
): CommMessage[] {
  const held = new Set(page.map((message) => message.id));
  const unread = [...new Map(older.map((message) => [message.id, message])).values()].filter(
    (message) => !held.has(message.id),
  );
  return groupConversations([...page, ...unread], accounts)
    .filter(({ messages }) => messages.some((message) => held.has(message.id)))
    .flatMap(({ messages }) => messages.filter((message) => !held.has(message.id)));
}
