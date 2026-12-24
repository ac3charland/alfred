import { stableSorted } from '@/lib/sort';
import type { CommAccount, CommMessage } from '@/lib/types';

/**
 * Conversations on the FYI shelf — the unit the shelf draws, so a busy chat or a long email
 * thread is one row rather than one row per message.
 *
 * The unit of the module is still the message: every verb, tier and correction belongs to one.
 * A conversation is only a way of LOOKING at shelf rows, derived here and nowhere else, so the
 * server read that pages the shelf (`readShelfPage`) and the view that draws it can never
 * disagree about where one conversation ends.
 *
 * Email threads are already bounded, so they group on their thread alone. An iMessage chat's key
 * never changes, so grouping on it alone would merge sixty days of texting one person into one
 * row; a chat is split instead wherever two consecutive shelf messages are further apart than
 * {@link CONVERSATION_GAP_MS}. The gap is measured between SHELF rows only — queued and outbound
 * rows in the same chat are not read — which keeps the rule a pure function of what the shelf
 * holds.
 */

/**
 * The silence that splits an iMessage chat into two conversations. Long enough to keep one
 * afternoon's slow back-and-forth whole, short enough to separate last night's thread from this
 * morning's. A gap of exactly this long keeps the messages together.
 */
export const CONVERSATION_GAP_MS = 6 * 60 * 60 * 1000;

/** The prefix that keeps conversation ids disjoint from message ids in one selection space. */
export const CONVERSATION_ID_PREFIX = 'conv:';

export interface ShelfConversation {
  /**
   * The prefix plus the OLDEST message's id. A newer message joining doesn't change it, so an
   * open conversation stays open through a live re-read.
   */
  id: string;
  /** Newest → oldest, the order they are drawn in. Never empty. */
  messages: CommMessage[];
  /** `messages[0]`: what the collapsed row shows. */
  newest: CommMessage;
}

/** Newest first, ties by id ascending — the same total order the server pages the shelf in. */
function newestFirst(a: CommMessage, b: CommMessage): number {
  const byTime = b.received_at.localeCompare(a.received_at);
  if (byTime !== 0) return byTime;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** Group shelf rows into conversations, newest conversation first. */
export function groupConversations(
  shelf: CommMessage[],
  accounts: Pick<CommAccount, 'id' | 'kind'>[],
): ShelfConversation[] {
  const splitsOnGap = new Set(
    accounts.filter((account) => account.kind === 'imessage').map((account) => account.id),
  );
  const sorted = stableSorted(shelf, newestFirst);

  // Walking newest → oldest, each thread's open run is the conversation its next (older)
  // message joins — unless the run is a chat and the silence since its oldest is too long. The
  // message that opens a run is its newest, so the runs come out in conversation order.
  const open = new Map<string, { messages: CommMessage[]; oldest: CommMessage }>();
  const groups: { messages: CommMessage[]; newest: CommMessage; oldest: CommMessage }[] = [];
  for (const message of sorted) {
    const key = `${message.account_id}\u0000${message.thread_key}`;
    const run = open.get(key);
    const joins =
      run !== undefined &&
      (!splitsOnGap.has(message.account_id) ||
        Date.parse(run.oldest.received_at) - Date.parse(message.received_at) <=
          CONVERSATION_GAP_MS);
    if (joins) {
      run.messages.push(message);
      run.oldest = message;
    } else {
      const fresh = { messages: [message], newest: message, oldest: message };
      open.set(key, fresh);
      groups.push(fresh);
    }
  }

  return groups.map(({ messages, newest, oldest }) => ({
    id: `${CONVERSATION_ID_PREFIX}${oldest.id}`,
    messages,
    newest,
  }));
}
