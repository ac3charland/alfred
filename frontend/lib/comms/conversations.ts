/**
 * What counts as one conversation on the FYI shelf.
 *
 * The queue's unit is the message; only the shelf rolls messages up, because a busy chat or a
 * long thread otherwise buries everything else under one row per text. Grouping is a view over
 * the rows rather than anything stored, and it lives here once: the view draws it, and the server
 * read uses the same rule to decide which older rows a page has to bring with it, so the two can
 * never disagree about where a conversation ends.
 */
import { stableSorted } from '@/lib/sort';
import type { CommAccount, CommMessage } from '@/lib/types';

/**
 * How long an iMessage chat has to go quiet before what follows is a new conversation. A chat's
 * thread key never changes, so without this every text ever traded with one person would be a
 * single row. Exactly this long still counts as the same conversation.
 */
export const CONVERSATION_GAP_MS = 6 * 60 * 60 * 1000;

export interface ShelfConversation {
  /**
   * `conv:` and the OLDEST message's id. Naming it after the oldest keeps the identity still
   * while newer messages arrive, so an open conversation stays open across a re-read; the prefix
   * keeps it apart from message ids, since both are selectable.
   */
  id: string;
  /** Newest first, the order they are drawn in. */
  messages: CommMessage[];
  /** The newest message: what the collapsed conversation shows. */
  newest: CommMessage;
}

type Accounts = readonly Pick<CommAccount, 'id' | 'kind'>[];

/** The accounts whose threads are chats, the only ones a silence can cut. */
function chatAccounts(accounts: Accounts): Set<string> {
  return new Set(
    accounts.filter((account) => account.kind === 'imessage').map((account) => account.id),
  );
}

/** Whether `older` arrived too long before `newer` for a chat to still be the same conversation. */
function quietBetween(newer: number, older: CommMessage): boolean {
  return newer - Date.parse(older.received_at) > CONVERSATION_GAP_MS;
}

/** What a conversation is called when `message` is the oldest it holds. */
export function conversationId(message: CommMessage): string {
  return `conv:${message.id}`;
}

/** Newest first, ties broken by id — the order the server pages the shelf in. */
function byArrival(a: CommMessage, b: CommMessage): number {
  return b.received_at.localeCompare(a.received_at) || a.id.localeCompare(b.id);
}

/**
 * Group shelf rows into conversations, newest conversation first. Rows share one when they share
 * an account and a thread key; an iMessage chat is also cut wherever two neighbouring rows are
 * more than {@link CONVERSATION_GAP_MS} apart. Email is never cut by time — a thread is already a
 * bounded thing — and nor is a row whose account is unknown.
 *
 * Only the rows handed in are read, so a queued or outbound message in the middle of a chat burst
 * neither bridges nor breaks it.
 */
export function groupConversations(
  shelf: readonly CommMessage[],
  accounts: Accounts,
): ShelfConversation[] {
  const chats = chatAccounts(accounts);
  // Walking newest to oldest, each conversation is met first at its newest message, so the list
  // comes out already ordered and `open` only ever needs the latest one per thread.
  const conversations: CommMessage[][] = [];
  const open = new Map<string, CommMessage[]>();

  for (const message of stableSorted(shelf, byArrival)) {
    const key = JSON.stringify([message.account_id, message.thread_key]);
    const current = open.get(key);
    const newer = current?.at(-1);
    const quiet =
      newer !== undefined &&
      chats.has(message.account_id) &&
      quietBetween(Date.parse(newer.received_at), message);

    if (current === undefined || quiet) {
      const started = [message];
      conversations.push(started);
      open.set(key, started);
    } else {
      current.push(message);
    }
  }

  return conversations.flatMap((messages) => {
    const newest = messages[0];
    const oldest = messages.at(-1);
    if (newest === undefined || oldest === undefined) return [];
    return [{ id: conversationId(oldest), messages, newest }];
  });
}

/**
 * Whether taking one message out of a conversation leaves a conversation the same selection can
 * still hold open: two or more messages under the same name. It does not when the message taken
 * was the oldest (the name goes with it) or when one message would be left, which is drawn as a
 * plain row.
 */
export function survivesWithout(
  conversation: ShelfConversation,
  messageId: string,
  accounts: Accounts,
): boolean {
  const rest = conversation.messages.filter((message) => message.id !== messageId);
  return groupConversations(rest, accounts).some(
    (left) => left.id === conversation.id && left.messages.length > 1,
  );
}

/**
 * The thread keys of a shelf page that a row older than the whole page could still belong to —
 * what has to be asked for so a page never ends partway through a conversation. `page` is the
 * newest rows of the shelf, newest first.
 *
 * Every conversation the page holds counts, not only the one at its bottom edge: an email thread
 * can have its newest reply high on the page and its first message far below it. A chat is left
 * out only when its oldest held row is already more than the gap above the page's edge, because
 * anything older than the edge is then further still.
 */
export function unfinishedThreads(page: readonly CommMessage[], accounts: Accounts): string[] {
  const edge = page.at(-1);
  if (edge === undefined) return [];
  const chats = chatAccounts(accounts);
  const keys = groupConversations(page, accounts).flatMap(({ messages }) => {
    const oldest = messages.at(-1);
    if (oldest === undefined) return [];
    const settled =
      chats.has(oldest.account_id) && quietBetween(Date.parse(oldest.received_at), edge);
    return settled ? [] : [oldest.thread_key];
  });
  return [...new Set(keys)];
}

/** Of the `older` rows, the ones that belong to a conversation the page already holds. */
export function restOfConversations(
  page: readonly CommMessage[],
  older: readonly CommMessage[],
  accounts: Accounts,
): CommMessage[] {
  const held = new Set(page.map((message) => message.id));
  const unheld = older.filter((message) => !held.has(message.id));
  return groupConversations([...page, ...unheld], accounts)
    .filter(({ messages }) => messages.some((message) => held.has(message.id)))
    .flatMap(({ messages }) => messages.filter((message) => !held.has(message.id)));
}
