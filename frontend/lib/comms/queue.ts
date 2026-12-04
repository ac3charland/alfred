import { stableSorted } from '@/lib/sort';
import type { CommAccount, CommMessage, CommTier } from '@/lib/types';

import { type ShelfConversation, groupConversations } from './conversations';

/**
 * The queue rules — which mirrored messages are asking something of the owner right now, and
 * how they group into the three counted tiers.
 *
 * Pure functions over the store's flat message list. The store holds everything above FYI and a
 * page of the shelf, so the queue and the badge are derived client-side from complete data; the
 * shelf's size arrives as a count.
 */

/** How many shelf rows are loaded at a time — the first page, and each "Show more". */
export const SHELF_PAGE_SIZE = 50;

/**
 * The most shelf rows a tab may ask for. Sixty days at ~45 messages a day is a few thousand, so
 * this is headroom rather than a limit anyone meets; it exists so the request stays bounded.
 */
export const SHELF_LIMIT_MAX = 20_000;

/**
 * The most rows one snapshot read may be asked to `watch` — the re-runs a tab is waiting on. Each
 * is an owner's deliberate click, so a tab holds a handful; the cap only keeps the request line
 * and the one extra read bounded.
 */
export const WATCH_LIMIT_MAX = 20;

/** The three counted tiers, in the order the queue shows them. `fyi` is the shelf, not a tier. */
export const QUEUED_TIERS = ['asap', 'today', 'whenever'] as const;

/** A tier that puts a message in the response queue. */
export type QueuedTier = (typeof QUEUED_TIERS)[number];

const QUEUED_TIER_SET = new Set<CommTier>(QUEUED_TIERS);

/**
 * One conversation in the response queue — the unit the queue is prioritised in, so a
 * three-message thread is one row and one obligation rather than three.
 *
 * Grouped by the shelf's own rule (`groupConversations`): an account and `thread_key`, with an
 * iMessage chat also split on a quiet gap — measured here between QUEUED messages only, so a
 * cleared message never bridges two bursts or re-opens a thread.
 */
export interface QueueThread extends ShelfConversation {
  /** The highest tier any of its queued messages has: a later, lower message never demotes it. */
  tier: QueuedTier;
  /**
   * The newest message whose tier IS the thread's tier — the one that set it. The collapsed row
   * says its ask, so a trailing "thanks!" can't stand where the ASAP ask should; a thread verb
   * acts through it (its deep link, its Inbox item, its one correction).
   */
  lead: CommMessage;
}

/** The queue as threads, grouped into its three tiers. */
export type ThreadsByTier = Record<QueuedTier, QueueThread[]>;

/**
 * Is this message in the response queue? Three things have to hold: it arrived (outbound rows
 * are mirrored only as the drain signal), it has not been cleared by any of the exits, and its
 * tier is one the queue counts. A message with no tier yet has not been judged and is in
 * neither the queue nor the shelf.
 */
export function isQueued(message: CommMessage): boolean {
  return (
    message.direction === 'inbound' &&
    message.cleared_at === null &&
    message.tier !== null &&
    QUEUED_TIER_SET.has(message.tier)
  );
}

/**
 * Does this message belong to the shelf at all? Everything inbound that has been judged (or
 * cleared) and is not in the queue: the `fyi` tier itself, plus every row that left the queue by
 * one of its exits. Unjudged rows are excluded — nothing is shelved until something decides to
 * shelve it.
 *
 * The one rule the shelf's two numbers are both cut from, so they cannot drift apart: whether an
 * eligible row is DRAWN on the shelf or only COUNTED beneath it is then the single question of
 * whether the Reader claimed it. This predicate and {@link SHELF_ELIGIBLE_FILTER}, which every
 * server read of the shelf filters by, must agree exactly; `isQueued` deliberately never reads
 * `reader_claimed_at`, because a claimed message that owes a reply is still an obligation.
 */
function isShelfEligible(message: CommMessage): boolean {
  if (message.direction !== 'inbound') return false;
  if (isQueued(message)) return false;
  return message.tier !== null || message.cleared_at !== null;
}

/**
 * {@link isShelfEligible} as a PostgREST `or` filter, for an inbound read: the `fyi` tier, or
 * cleared by any exit — a row that is neither is queued or unjudged.
 */
export const SHELF_ELIGIBLE_FILTER = 'tier.eq.fyi,cleared_at.not.is.null';

/**
 * Is this message on the FYI shelf? Eligible for it, and unclaimed.
 *
 * A newsletter the Reader has claimed (`reader_claimed_at` set) is excluded: it has a better home
 * in the reading list, and the shelf says how many went there rather than listing them twice. The
 * row itself is untouched — it keeps its tier and its filter flag, still counts on the health
 * strip, and is still swept at 60 days.
 */
export function isShelved(message: CommMessage): boolean {
  return isShelfEligible(message) && message.reader_claimed_at === null;
}

/**
 * How many messages the Reader took OFF THE SHELF — the number the shelf's second line reads
 * out, so nothing leaves it silently. The app gets it as a server count (the store holds only a
 * page of the shelf); this is the same rule over a full list, which is what a seed built from
 * fixtures counts with.
 *
 * The other side of the same eligibility: exactly what `isShelved` would have drawn but for the
 * claim. A claimed newsletter that still owes a reply never left the shelf for the reading list —
 * it was never on the shelf — and counting it would say a row went somewhere it did not while it
 * sits in the queue in plain sight.
 */
export function readerClaimedCount(messages: CommMessage[]): number {
  return messages.filter(
    (message) => isShelfEligible(message) && message.reader_claimed_at !== null,
  ).length;
}

/** Newest first — the order every tier and the shelf read in. */
function byArrivalDescending(messages: CommMessage[]): CommMessage[] {
  return stableSorted(messages, (a, b) => b.received_at.localeCompare(a.received_at));
}

/** Rank of a counted tier: lower is louder. */
const TIER_RANK: Record<QueuedTier, number> = { asap: 0, today: 1, whenever: 2 };

/**
 * A thread's lead: the newest of its messages in the loudest tier among them, ties by id
 * ascending; undefined for no messages. Every message must be queued.
 */
export function threadLead(messages: readonly CommMessage[]): CommMessage | undefined {
  let lead: CommMessage | undefined;
  for (const message of messages) {
    if (lead === undefined || outranks(message, lead)) lead = message;
  }
  return lead;
}

function outranks(message: CommMessage, lead: CommMessage): boolean {
  const rank = TIER_RANK[message.tier as QueuedTier] - TIER_RANK[lead.tier as QueuedTier];
  if (rank !== 0) return rank < 0;
  const newer = message.received_at.localeCompare(lead.received_at);
  return newer === 0 ? message.id < lead.id : newer > 0;
}

/**
 * Split the queued messages into threads, each in the highest tier any of its messages has.
 * Within a tier, threads read newest message first, ties by that message's id ascending — the
 * order `groupConversations` already emits them in. Messages that are not queued (shelved,
 * cleared, outbound, unjudged) are dropped before grouping.
 */
export function groupThreadsByTier(
  messages: CommMessage[],
  accounts: Pick<CommAccount, 'id' | 'kind'>[],
): ThreadsByTier {
  const grouped: ThreadsByTier = { asap: [], today: [], whenever: [] };
  const queue = messages.filter((message) => isQueued(message));
  for (const conversation of groupConversations(queue, accounts)) {
    const lead = threadLead(conversation.messages) ?? conversation.newest;
    const tier = lead.tier as QueuedTier;
    grouped[tier].push({ ...conversation, tier, lead });
  }
  return grouped;
}

/** The shelf: everything judged that owes no reply, newest first. */
export function shelved(messages: CommMessage[]): CommMessage[] {
  return byArrivalDescending(messages.filter((message) => isShelved(message)));
}

/**
 * How many threads are waiting for an answer — the sidebar badge and the one number "check
 * comms" collapses to. A thread is one obligation however many of its messages are queued. The
 * shelf is deliberately not counted.
 */
export function queueCount(
  messages: CommMessage[],
  accounts: Pick<CommAccount, 'id' | 'kind'>[],
): number {
  const threads = groupThreadsByTier(messages, accounts);
  return QUEUED_TIERS.reduce((total, tier) => total + threads[tier].length, 0);
}
