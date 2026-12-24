import { askLine } from '@/lib/comms/ask';
import type { ShelfConversation } from '@/lib/comms/conversations';
import { resolvePerson } from '@/lib/comms/people';
import type { CommAccount, CommMessage, CommPersonWithHandles } from '@/lib/types';

import { senderLabel } from './comms-format';

/**
 * The strings a collapsed shelf conversation shows. It keeps a message row's two-line shape — who,
 * then one line of what — so the shelf still reads as one list whether a row is a single message
 * or forty.
 */

/** How many names a who-line spells out before the rest become "+N". */
const NAMES_SHOWN = 2;

/** "A", "A, B", or "A, B +3" — never more than two names, so the line can't wrap into a list. */
function nameList(names: string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).join(', ');
  const rest = names.length - NAMES_SHOWN;
  return rest > 0 ? `${shown} +${String(rest)}` : shown;
}

/**
 * Whether a message belongs to an iMessage group chat. The daemon's own rule
 * (`daemon/src/sources/imessage/normalize.ts`): a chat with a name, or more than one other
 * participant — `participants` never lists the owner.
 */
function isGroupChat(message: CommMessage, account: CommAccount | undefined): boolean {
  if (account?.kind !== 'imessage') return false;
  return (message.chat_name ?? '').trim() !== '' || message.participants.length > 1;
}

/** Every distinct sender in the conversation, by the name the owner reads, newest first. */
function senders(conversation: ShelfConversation, people: CommPersonWithHandles[]): string[] {
  return [...new Set(conversation.messages.map((message) => senderLabel(message, people)))];
}

/**
 * Who the conversation is with. A group chat is named for the chat — its own name when it has
 * one, else its participants — because a chat's senders are just whoever spoke last. Anything
 * else is named for the people who wrote in it, roster names first.
 */
export function conversationWho(
  conversation: ShelfConversation,
  account: CommAccount | undefined,
  people: CommPersonWithHandles[],
): string {
  const { newest } = conversation;
  if (isGroupChat(newest, account)) {
    const chatName = newest.chat_name?.trim();
    if (chatName !== undefined && chatName !== '') return chatName;
    return nameList(
      newest.participants.map((handle) => resolvePerson(handle, people)?.name ?? handle),
    );
  }
  return nameList(senders(conversation, people));
}

/**
 * The conversation's one line of content: its newest message's, as that message's own row would
 * say it. When more than one person wrote in it, the line says whose it is ("Sam: …").
 */
export function conversationLine(
  conversation: ShelfConversation,
  people: CommPersonWithHandles[],
): string {
  const line = askLine(conversation.newest);
  if (senders(conversation, people).length <= 1) return line;
  return `${senderLabel(conversation.newest, people)}: ${line}`;
}
