import { stableSorted } from '@/lib/sort';
import type { CommAccount, CommMessage } from '@/lib/types';

/**
 * How the FYI shelf rolls messages up into conversations. One rule, read by the view (to draw)
 * and by the server (to hand over whole conversations), so the two cannot disagree.
 */

/** The silence that ends an iMessage conversation. A gap of exactly this length does not. */
export const CONVERSATION_GAP_MS = 6 * 60 * 60 * 1000;

/** The columns grouping reads — so a caller need not fetch whole rows to ask what goes together. */
export type ConversationRow = Pick<CommMessage, 'id' | 'account_id' | 'thread_key' | 'received_at'>;

export interface ShelfConversation<Row extends ConversationRow = CommMessage> {
  /**
   * `conv:` plus the oldest message's id, so a newer message joining does not rename it. The
   * prefix keeps it apart from message ids, which selection holds in the same slot.
   */
  id: string;
  /** Newest first, the order they are drawn in. */
  messages: Row[];
  /** `messages[0]`: what the collapsed row shows. */
  newest: Row;
}

/** Newest first, ties by id — the server's own order. */
function byNewest(a: ConversationRow, b: ConversationRow): number {
  const difference = Date.parse(b.received_at) - Date.parse(a.received_at);
  return difference === 0 ? a.id.localeCompare(b.id) : difference;
}

/**
 * Group shelf rows into conversations, newest conversation first. A conversation is one thread
 * on one account. An iMessage chat keeps its thread key forever, so it is also split wherever
 * two consecutive rows are more than the gap apart; email threads are never split by time.
 */
export function groupConversations<Row extends ConversationRow = CommMessage>(
  shelf: readonly Row[],
  accounts: readonly Pick<CommAccount, 'id' | 'kind'>[],
): ShelfConversation<Row>[] {
  const chats = new Set(
    accounts.filter((account) => account.kind === 'imessage').map((account) => account.id),
  );
  const open = new Map<string, Row[]>();
  // Filled as each conversation's newest row is met, so the outer order needs no second sort.
  const groups: [Row, ...Row[]][] = [];
  for (const message of stableSorted(shelf, byNewest)) {
    const key = JSON.stringify([message.account_id, message.thread_key]);
    const group = open.get(key);
    const later = group?.at(-1);
    const silent =
      later !== undefined &&
      chats.has(message.account_id) &&
      Date.parse(later.received_at) - Date.parse(message.received_at) > CONVERSATION_GAP_MS;
    if (group === undefined || silent) {
      const started: [Row, ...Row[]] = [message];
      open.set(key, started);
      groups.push(started);
    } else {
      group.push(message);
    }
  }
  return groups.map((messages) => ({
    id: `conv:${(messages.at(-1) ?? messages[0]).id}`,
    messages,
    newest: messages[0],
  }));
}
