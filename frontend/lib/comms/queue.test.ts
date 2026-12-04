import type { CommMessage } from '@/lib/types';

import { CONVERSATION_GAP_MS } from './conversations';
import { makeCommMessage, resetCommFixtureClock } from './fixtures';
import {
  groupThreadsByTier,
  isQueued,
  isShelved,
  queueCount,
  readerClaimedCount,
  shelved,
  threadLead,
} from './queue';

const ACCOUNT = '00000000-0000-4000-8000-00000000000a';
const OTHER_ACCOUNT = '00000000-0000-4000-8000-00000000000b';
const IMESSAGE = '00000000-0000-4000-8000-00000000000c';
const ACCOUNTS = [
  { id: ACCOUNT, kind: 'gmail' as const },
  { id: OTHER_ACCOUNT, kind: 'gmail' as const },
  { id: IMESSAGE, kind: 'imessage' as const },
];

/** A queued message on `account`'s `thread`, at `at`, in `tier`. */
function queued(
  account: string,
  thread: string,
  at: string,
  tier: CommMessage['tier'],
  overrides: Partial<CommMessage> = {},
): CommMessage {
  return makeCommMessage(account, {
    thread_key: thread,
    received_at: at,
    tier,
    judged_by: 'model',
    ...overrides,
  });
}

beforeEach(() => {
  resetCommFixtureClock();
});

describe('threadLead', () => {
  it('picks the loudest tier, then the newest, then the lowest id — in any input order', () => {
    const at = '2026-03-02T09:00:00.000Z';
    const today = queued(ACCOUNT, 't', '2026-03-02T10:00:00.000Z', 'today');
    const olderAsap = queued(ACCOUNT, 't', '2026-03-02T08:00:00.000Z', 'asap');
    const b = queued(ACCOUNT, 't', at, 'asap', { id: 'b' });
    const a = queued(ACCOUNT, 't', at, 'asap', { id: 'a' });

    expect(threadLead([today, olderAsap, b, a])).toBe(a);
    expect(threadLead([a, b, olderAsap, today])).toBe(a);
    expect(threadLead([today, olderAsap])).toBe(olderAsap);
  });

  it('has no lead for no messages', () => {
    expect(threadLead([])).toBeUndefined();
  });
});

describe('isQueued', () => {
  it('queues an uncleared inbound message in each of the three counted tiers', () => {
    for (const tier of ['asap', 'today', 'whenever'] as const) {
      expect(isQueued(makeCommMessage(ACCOUNT, { tier, judged_by: 'model' }))).toBe(true);
    }
  });

  it('does not queue the FYI shelf', () => {
    expect(isQueued(makeCommMessage(ACCOUNT, { tier: 'fyi', judged_by: 'model' }))).toBe(false);
  });

  it('does not queue a message that has not been judged yet', () => {
    expect(isQueued(makeCommMessage(ACCOUNT))).toBe(false);
  });

  it('does not queue a cleared message, whichever exit it left by', () => {
    for (const exit of ['reply', 'nothing_to_answer', 'not_replying', 'inbox_item']) {
      const message = makeCommMessage(ACCOUNT, {
        tier: 'today',
        judged_by: 'model',
        cleared_at: '2026-02-01T09:00:00.000Z',
        cleared_by: exit,
      });
      expect(isQueued(message)).toBe(false);
    }
  });

  it('never queues an outbound message — it is mirrored only as the drain signal', () => {
    const sent = makeCommMessage(ACCOUNT, {
      direction: 'outbound',
      tier: 'asap',
      judged_by: 'model',
    });
    expect(isQueued(sent)).toBe(false);
  });
});

describe('isShelved', () => {
  it('shelves a judged FYI message', () => {
    expect(isShelved(makeCommMessage(ACCOUNT, { tier: 'fyi', judged_by: 'model' }))).toBe(true);
  });

  it('shelves a message that left the queue by one of its exits', () => {
    const cleared = makeCommMessage(ACCOUNT, {
      tier: 'today',
      judged_by: 'model',
      cleared_at: '2026-02-01T09:00:00.000Z',
      cleared_by: 'reply',
    });
    expect(isShelved(cleared)).toBe(true);
  });

  it('leaves an unjudged message in neither the queue nor the shelf', () => {
    const waiting = makeCommMessage(ACCOUNT);
    expect(isQueued(waiting)).toBe(false);
    expect(isShelved(waiting)).toBe(false);
  });

  it('does not shelve a newsletter the Reader has claimed — it has a better home', () => {
    const claimed = makeCommMessage(ACCOUNT, {
      tier: 'fyi',
      judged_by: 'filter',
      filtered_reason: 'newsletter',
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });
    expect(isShelved(claimed)).toBe(false);
    expect(shelved([claimed])).toEqual([]);
  });

  it('still queues a claimed message that owes a reply — the Reader hides an archive, never an obligation', () => {
    const claimedButQueued = makeCommMessage(ACCOUNT, {
      tier: 'today',
      judged_by: 'model',
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });
    expect(isQueued(claimedButQueued)).toBe(true);
    expect(queueCount([claimedButQueued], ACCOUNTS)).toBe(1);
  });

  it('does not shelve a queued message, or anything outbound', () => {
    expect(isShelved(makeCommMessage(ACCOUNT, { tier: 'asap', judged_by: 'model' }))).toBe(false);
    expect(
      isShelved(
        makeCommMessage(ACCOUNT, { direction: 'outbound', tier: 'fyi', judged_by: 'model' }),
      ),
    ).toBe(false);
  });
});

describe('groupThreadsByTier', () => {
  it('puts each thread in the tier of its highest queued message, newest thread first', () => {
    const older = queued(ACCOUNT, 'a', '2026-02-01T08:00:00.000Z', 'today');
    const newer = queued(ACCOUNT, 'b', '2026-02-01T09:30:00.000Z', 'today');
    const urgent = queued(ACCOUNT, 'c', '2026-02-01T07:00:00.000Z', 'asap');
    const undated = queued(ACCOUNT, 'd', '2026-02-01T06:00:00.000Z', 'whenever');

    const grouped = groupThreadsByTier([older, urgent, newer, undated], ACCOUNTS);

    expect(grouped.asap.map((thread) => thread.messages)).toEqual([[urgent]]);
    expect(grouped.today.map((thread) => thread.messages)).toEqual([[newer], [older]]);
    expect(grouped.whenever.map((thread) => thread.messages)).toEqual([[undated]]);
  });

  it('collapses messages sharing an account and thread key into one thread, newest first', () => {
    const first = queued(ACCOUNT, 'invoice', '2026-02-01T09:14:00.000Z', 'asap');
    const second = queued(ACCOUNT, 'invoice', '2026-02-01T09:40:00.000Z', 'today');
    const third = queued(ACCOUNT, 'invoice', '2026-02-01T10:02:00.000Z', 'today');

    const grouped = groupThreadsByTier([second, first, third], ACCOUNTS);

    expect(grouped.today).toEqual([]);
    const [thread] = grouped.asap;
    expect(grouped.asap).toHaveLength(1);
    expect(thread?.messages).toEqual([third, second, first]);
    expect(thread?.newest).toBe(third);
    expect(thread?.id).toBe(`conv:${first.id}`);
  });

  it("sits a mixed thread in the highest tier any of its messages has — a later, lower one doesn't demote it", () => {
    const whenever = queued(ACCOUNT, 't', '2026-02-01T08:00:00.000Z', 'whenever');
    const today = queued(ACCOUNT, 't', '2026-02-01T09:00:00.000Z', 'today');
    const laterWhenever = queued(ACCOUNT, 't', '2026-02-01T10:00:00.000Z', 'whenever');

    const grouped = groupThreadsByTier([whenever, today, laterWhenever], ACCOUNTS);

    expect(grouped.today).toHaveLength(1);
    expect(grouped.whenever).toEqual([]);
    expect(grouped.today[0]?.tier).toBe('today');
  });

  it("leads with the newest message in the thread's own tier, not the newest message", () => {
    const ask = queued(ACCOUNT, 't', '2026-02-01T09:00:00.000Z', 'asap');
    const olderAsk = queued(ACCOUNT, 't', '2026-02-01T08:00:00.000Z', 'asap');
    const thanks = queued(ACCOUNT, 't', '2026-02-01T10:00:00.000Z', 'whenever');

    const [thread] = groupThreadsByTier([olderAsk, ask, thanks], ACCOUNTS).asap;

    expect(thread?.newest).toBe(thanks);
    expect(thread?.lead).toBe(ask);
  });

  it('orders threads by newest message descending, ties by that message id ascending', () => {
    const at = '2026-02-01T09:00:00.000Z';
    const b = queued(ACCOUNT, 'x', at, 'today', { id: '00000000-0000-4000-8000-0000000000b0' });
    const a = queued(ACCOUNT, 'y', at, 'today', { id: '00000000-0000-4000-8000-0000000000a0' });
    const newest = queued(ACCOUNT, 'z', '2026-02-01T10:00:00.000Z', 'today');

    const grouped = groupThreadsByTier([b, a, newest], ACCOUNTS);

    expect(grouped.today.map((thread) => thread.newest)).toEqual([newest, a, b]);
  });

  it('keeps the same thread key on two accounts as two threads', () => {
    const mine = queued(ACCOUNT, 'shared', '2026-02-01T09:00:00.000Z', 'today');
    const theirs = queued(OTHER_ACCOUNT, 'shared', '2026-02-01T09:10:00.000Z', 'today');

    expect(groupThreadsByTier([mine, theirs], ACCOUNTS).today).toHaveLength(2);
  });

  it('splits an iMessage chat past six quiet hours, and keeps exactly six hours together', () => {
    const base = Date.parse('2026-02-01T08:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();
    const morning = queued(IMESSAGE, 'chat', iso(base), 'today');
    const sixHoursOn = queued(IMESSAGE, 'chat', iso(base + CONVERSATION_GAP_MS), 'today');
    const pastSix = queued(IMESSAGE, 'chat', iso(base + 2 * CONVERSATION_GAP_MS + 1), 'today');

    const threads = groupThreadsByTier([morning, sixHoursOn, pastSix], ACCOUNTS).today;

    expect(threads.map((thread) => thread.messages)).toEqual([[pastSix], [sixHoursOn, morning]]);
  });

  it('never splits email on time, and treats a missing account as email', () => {
    const base = Date.parse('2026-02-01T08:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();
    const orphan = '00000000-0000-4000-8000-0000000000ff';
    const messages = [
      queued(ACCOUNT, 'e', iso(base), 'today'),
      queued(ACCOUNT, 'e', iso(base + 3 * CONVERSATION_GAP_MS), 'today'),
      queued(orphan, 'e', iso(base), 'today'),
      queued(orphan, 'e', iso(base + 3 * CONVERSATION_GAP_MS), 'today'),
    ];

    expect(groupThreadsByTier(messages, ACCOUNTS).today).toHaveLength(2);
  });

  it('measures the gap between queued messages only — a cleared one never bridges or joins', () => {
    const base = Date.parse('2026-02-01T08:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();
    const early = queued(IMESSAGE, 'chat', iso(base), 'today');
    const bridge = queued(IMESSAGE, 'chat', iso(base + CONVERSATION_GAP_MS), 'asap', {
      cleared_at: iso(base + CONVERSATION_GAP_MS + 1),
      cleared_by: 'reply',
    });
    const late = queued(IMESSAGE, 'chat', iso(base + 2 * CONVERSATION_GAP_MS), 'today');

    const grouped = groupThreadsByTier([early, bridge, late], ACCOUNTS);

    expect(grouped.asap).toEqual([]);
    expect(grouped.today.map((thread) => thread.messages)).toEqual([[late], [early]]);
  });

  it('drops everything the queue does not hold', () => {
    const grouped = groupThreadsByTier(
      [
        makeCommMessage(ACCOUNT, { tier: 'fyi', judged_by: 'model' }),
        makeCommMessage(ACCOUNT),
        makeCommMessage(ACCOUNT, {
          tier: 'asap',
          judged_by: 'model',
          cleared_at: '2026-02-01T09:00:00.000Z',
          cleared_by: 'reply',
        }),
      ],
      ACCOUNTS,
    );

    expect(grouped).toEqual({ asap: [], today: [], whenever: [] });
  });
});

describe('shelved', () => {
  it('returns the judged-but-unqueued messages newest first', () => {
    const older = makeCommMessage(ACCOUNT, {
      tier: 'fyi',
      judged_by: 'model',
      received_at: '2026-02-01T07:00:00.000Z',
    });
    const newer = makeCommMessage(ACCOUNT, {
      tier: 'fyi',
      judged_by: 'filter',
      filtered_reason: 'newsletter',
      received_at: '2026-02-01T11:00:00.000Z',
    });
    const queued = makeCommMessage(ACCOUNT, { tier: 'asap', judged_by: 'model' });

    expect(shelved([older, queued, newer])).toEqual([newer, older]);
  });
});

describe('queueCount', () => {
  it('counts the three tiers together and ignores the shelf', () => {
    const messages = [
      makeCommMessage(ACCOUNT, { tier: 'asap', judged_by: 'model' }),
      makeCommMessage(ACCOUNT, { tier: 'today', judged_by: 'model' }),
      makeCommMessage(ACCOUNT, { tier: 'whenever', judged_by: 'model' }),
      makeCommMessage(ACCOUNT, { tier: 'fyi', judged_by: 'model' }),
      makeCommMessage(ACCOUNT),
    ];

    expect(queueCount(messages, ACCOUNTS)).toBe(3);
  });

  it('counts a thread once, however many of its messages are queued', () => {
    const messages = [
      queued(ACCOUNT, 'invoice', '2026-02-01T09:14:00.000Z', 'asap'),
      queued(ACCOUNT, 'invoice', '2026-02-01T09:40:00.000Z', 'today'),
      queued(ACCOUNT, 'invoice', '2026-02-01T10:02:00.000Z', 'today'),
      queued(ACCOUNT, 'other', '2026-02-01T10:05:00.000Z', 'whenever'),
    ];

    expect(queueCount(messages, ACCOUNTS)).toBe(2);
  });

  it('is zero for an empty module — the resting state', () => {
    expect(queueCount([], ACCOUNTS)).toBe(0);
  });
});

describe('readerClaimedCount', () => {
  it('counts inbound messages the Reader claimed and nothing else', () => {
    const claimed = makeCommMessage(ACCOUNT, {
      tier: 'fyi',
      judged_by: 'filter',
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });
    const unclaimed = makeCommMessage(ACCOUNT, { tier: 'fyi', judged_by: 'filter' });
    const outbound = makeCommMessage(ACCOUNT, {
      direction: 'outbound',
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });
    expect(readerClaimedCount([claimed, unclaimed, outbound])).toBe(1);
    expect(readerClaimedCount([])).toBe(0);
  });

  it('does not count a claimed message that still owes a reply', () => {
    // The line reads "n went to the Reader" on the SHELF, so it counts what the shelf would
    // otherwise have shown. A queued newsletter never left the queue for the reading list.
    const queued = makeCommMessage(ACCOUNT, {
      tier: 'today',
      judged_by: 'model',
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });

    expect(readerClaimedCount([queued])).toBe(0);
  });

  it('does not count a claimed message nothing has judged yet', () => {
    const unjudged = makeCommMessage(ACCOUNT, {
      reader_claimed_at: '2026-02-01T09:05:00.000Z',
    });

    expect(readerClaimedCount([unjudged])).toBe(0);
  });
});

describe('the shelf rule', () => {
  /** One row per shape the two shelf predicates have to agree about. */
  const SHAPES: { name: string; overrides: Partial<CommMessage>; eligible: boolean }[] = [
    {
      name: 'a judged FYI message',
      overrides: { tier: 'fyi', judged_by: 'model' },
      eligible: true,
    },
    {
      name: 'a message cleared out of the queue',
      overrides: {
        tier: 'today',
        judged_by: 'model',
        cleared_at: '2026-02-01T09:00:00.000Z',
        cleared_by: 'reply',
      },
      eligible: true,
    },
    {
      name: 'a cleared message nothing ever tiered',
      overrides: { cleared_at: '2026-02-01T09:00:00.000Z', cleared_by: 'nothing_to_answer' },
      eligible: true,
    },
    { name: 'a queued message', overrides: { tier: 'asap', judged_by: 'model' }, eligible: false },
    { name: 'an unjudged message', overrides: {}, eligible: false },
    {
      name: 'an outbound message',
      overrides: { direction: 'outbound', tier: 'fyi', judged_by: 'model' },
      eligible: false,
    },
  ];

  it.each(SHAPES)(
    'draws or counts $name exactly as the other predicate does not',
    ({ overrides, eligible }) => {
      for (const claimedAt of [null, '2026-02-01T09:05:00.000Z']) {
        const message = makeCommMessage(ACCOUNT, { ...overrides, reader_claimed_at: claimedAt });
        const drawn = isShelved(message);
        const counted = readerClaimedCount([message]) === 1;

        // Every eligible row lands on exactly one side of the claim; an ineligible row on neither.
        expect(drawn && counted).toBe(false);
        expect(drawn || counted).toBe(eligible);
        expect(counted).toBe(eligible && claimedAt !== null);
      }
    },
  );
});
