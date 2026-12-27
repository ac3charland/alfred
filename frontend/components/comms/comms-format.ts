import { askLine } from '@/lib/comms/ask';
import { normalizeHandle, resolvePerson } from '@/lib/comms/people';
import type { CommAccount, CommMessage, CommPersonWithHandles, CommTier } from '@/lib/types';

/**
 * The strings the queue puts on a row — who sent it, what it wants, and when it landed.
 *
 * All of it is formatted from the message plus a caller-supplied `now`, never from the clock
 * directly: the view owns one ticking instant (see `useNow`) and hands the same one to every
 * row, so a list can't render two different "now"s down its own length.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

/** Local calendar-day key, so "today" and "yesterday" mean the owner's days, not UTC's. */
function dayKey(date: Date): string {
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * When a message arrived, as the queue says it: a clock time today, the word for yesterday,
 * and a calendar date for anything older. A queue read several times a day wants the time of
 * day for the rows that arrived during it, and a date for the rows that have been sitting.
 */
export function formatMessageTime(iso: string, now: Date): string {
  const received = new Date(iso);
  if (Number.isNaN(received.getTime())) return '';

  const today = dayKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);

  if (dayKey(received) === today)
    return `${pad(received.getHours())}:${pad(received.getMinutes())}`;
  if (dayKey(received) === dayKey(yesterday)) return 'Yesterday';

  const month = MONTHS[received.getMonth()] ?? '';
  const day = String(received.getDate());
  return received.getFullYear() === now.getFullYear()
    ? `${month} ${day}`
    : `${month} ${day}, ${String(received.getFullYear())}`;
}

/**
 * How long ago something last happened — the health surface's unit. Deliberately coarse and
 * purely elapsed: "quiet for 3h" is the whole claim a stale dot makes, and a wall-clock time
 * would ask the reader to do the subtraction themselves.
 */
export function formatElapsed(iso: string, now: Date): string {
  const elapsed = now.getTime() - new Date(iso).getTime();
  if (Number.isNaN(elapsed) || elapsed < MS_PER_MINUTE) return 'just now';
  if (elapsed < MS_PER_HOUR) return `${String(Math.floor(elapsed / MS_PER_MINUTE))}m ago`;
  if (elapsed < 24 * MS_PER_HOUR) return `${String(Math.floor(elapsed / MS_PER_HOUR))}h ago`;
  return `${String(Math.floor(elapsed / (24 * MS_PER_HOUR)))}d ago`;
}

/**
 * Who the row is from. The roster wins, because it is the only name the owner chose: the same
 * human is a phone number in iMessage and an address in three mailboxes, and a row reading
 * `+15550102233` is a row the owner has to decode. Falls back to the sender's own display name,
 * then to the raw handle — never to nothing.
 */
export function senderLabel(message: CommMessage, people: CommPersonWithHandles[]): string {
  const person = resolvePerson(message.sender_handle, people);
  if (person !== undefined) return person.name;
  const name = message.sender_name?.trim();
  return name === undefined || name === '' ? message.sender_handle : name;
}

/** How many names a collapsed conversation spells out before it counts the rest. */
const NAMES_SHOWN = 2;

function namedUpToTwo(names: string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).join(', ');
  const rest = names.length - NAMES_SHOWN;
  return rest > 0 ? `${shown} +${String(rest)}` : shown;
}

/** A group member's name: the roster's, else the one they wrote under here, else the handle. */
function participantLabel(
  handle: string,
  messages: readonly CommMessage[],
  people: CommPersonWithHandles[],
): string {
  const person = resolvePerson(handle, people);
  if (person !== undefined) return person.name;
  const wrote = messages.find(
    (message) => normalizeHandle(message.sender_handle) === normalizeHandle(handle),
  );
  return wrote === undefined ? handle : senderLabel(wrote, people);
}

/**
 * What a collapsed conversation says: who is in it, and its newest message's line — prefixed with
 * that message's sender when more than one person has written, so a group's line can be told
 * apart.
 *
 * "Who" is the chat for a group chat (the daemon's own test: a chat name, or more than one
 * participant besides the owner) and otherwise the people who wrote, newest first.
 */
export function describeConversation(
  messages: readonly CommMessage[],
  account: CommAccount | undefined,
  people: CommPersonWithHandles[],
): { who: string; line: string } {
  const newest = messages[0];
  if (newest === undefined) return { who: '', line: '' };

  const senders = [...new Set(messages.map((message) => senderLabel(message, people)))];
  const chatName = newest.chat_name?.trim() ?? '';
  const group = account?.kind === 'imessage' && (chatName !== '' || newest.participants.length > 1);

  let who = namedUpToTwo(senders);
  if (group && chatName !== '') {
    who = chatName;
  } else if (group) {
    who = namedUpToTwo(
      newest.participants.map((handle) => participantLabel(handle, messages, people)),
    );
  }

  const ask = askLine(newest);
  return { who, line: senders.length > 1 ? `${senderLabel(newest, people)}: ${ask}` : ask };
}

/** The tier names as the owner reads them, section eyebrow and tier menu alike. */
export const TIER_LABEL: Record<CommTier, string> = {
  asap: 'ASAP',
  today: 'Today',
  whenever: 'Whenever',
  fyi: 'FYI',
};

/** The account a message came through, by label — the row's middle field. */
export function accountLabel(
  accounts: CommAccount[],
  accountId: string,
): { account: CommAccount | undefined; label: string } {
  const account = accounts.find((row) => row.id === accountId);
  return { account, label: account?.label ?? 'unknown account' };
}
