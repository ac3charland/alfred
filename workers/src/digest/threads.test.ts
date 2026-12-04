import { CONVERSATION_GAP_MS, type DigestQueueRow, groupThreads } from './threads';

// The parity table: each case is copied from frontend/lib/comms/queue.test.ts (`groupThreadsByTier`)
// so the digest and the Comms view group the queue into the same threads, in the same order.

const GMAIL = 'acct-gmail';
const OTHER = 'acct-other';
const IMESSAGE = 'acct-imessage';
const WIRE_NULL = JSON.parse('null') as null;

const KIND: Record<string, string> = { [GMAIL]: 'gmail', [OTHER]: 'gmail', [IMESSAGE]: 'imessage' };

let sequence = 0;
function queued(
  account: string,
  thread: string,
  at: string,
  tier: DigestQueueRow['tier'],
  overrides: Partial<DigestQueueRow> = {},
): DigestQueueRow {
  sequence += 1;
  return {
    id: `m-${String(sequence).padStart(3, '0')}`,
    tier,
    account_id: account,
    account_kind: KIND[account] ?? WIRE_NULL,
    thread_key: thread,
    received_at: at,
    sender: 'Dana',
    account: 'RealPlay',
    ask: `ask ${String(sequence)}`,
    ...overrides,
  };
}

const iso = (ms: number): string => new Date(ms).toISOString();
const ids = (rows: DigestQueueRow[]): string[] => rows.map((row) => row.id);

describe('groupThreads — parity with the Comms queue', () => {
  it('puts each thread in the tier of its highest message, newest thread first', () => {
    const older = queued(GMAIL, 'a', '2026-02-01T08:00:00.000Z', 'today');
    const newer = queued(GMAIL, 'b', '2026-02-01T09:30:00.000Z', 'today');
    const urgent = queued(GMAIL, 'c', '2026-02-01T07:00:00.000Z', 'asap');

    const threads = groupThreads([older, urgent, newer]);

    expect(threads.map((thread) => [thread.tier, ids(thread.messages)])).toEqual([
      ['today', [newer.id]],
      ['today', [older.id]],
      ['asap', [urgent.id]],
    ]);
  });

  it('collapses messages sharing an account and thread key into one thread, newest first', () => {
    const first = queued(GMAIL, 'invoice', '2026-02-01T09:14:00.000Z', 'asap');
    const second = queued(GMAIL, 'invoice', '2026-02-01T09:40:00.000Z', 'today');
    const third = queued(GMAIL, 'invoice', '2026-02-01T10:02:00.000Z', 'today');

    const [thread, ...rest] = groupThreads([second, first, third]);

    expect(rest).toEqual([]);
    expect(thread?.tier).toBe('asap');
    expect(ids(thread?.messages ?? [])).toEqual([third.id, second.id, first.id]);
  });

  it("leads with the newest message in the thread's own tier, not the newest message", () => {
    const ask = queued(GMAIL, 't', '2026-02-01T09:00:00.000Z', 'asap');
    const olderAsk = queued(GMAIL, 't', '2026-02-01T08:00:00.000Z', 'asap');
    const thanks = queued(GMAIL, 't', '2026-02-01T10:00:00.000Z', 'whenever');

    expect(groupThreads([olderAsk, ask, thanks])[0]?.lead.id).toBe(ask.id);
  });

  it('orders threads by newest message descending, ties by that message id ascending', () => {
    const at = '2026-02-01T09:00:00.000Z';
    const b = queued(GMAIL, 'x', at, 'today', { id: 'b0' });
    const a = queued(GMAIL, 'y', at, 'today', { id: 'a0' });
    const newest = queued(GMAIL, 'z', '2026-02-01T10:00:00.000Z', 'today');

    expect(groupThreads([b, a, newest]).map((thread) => thread.lead.id)).toEqual([
      newest.id,
      'a0',
      'b0',
    ]);
  });

  it('keeps the same thread key on two accounts as two threads', () => {
    const mine = queued(GMAIL, 'shared', '2026-02-01T09:00:00.000Z', 'today');
    const theirs = queued(OTHER, 'shared', '2026-02-01T09:10:00.000Z', 'today');

    expect(groupThreads([mine, theirs])).toHaveLength(2);
  });

  it('splits an iMessage chat past six quiet hours, and keeps exactly six hours together', () => {
    const base = Date.parse('2026-02-01T08:00:00.000Z');
    const morning = queued(IMESSAGE, 'chat', iso(base), 'today');
    const sixHoursOn = queued(IMESSAGE, 'chat', iso(base + CONVERSATION_GAP_MS), 'today');
    const pastSix = queued(IMESSAGE, 'chat', iso(base + 2 * CONVERSATION_GAP_MS + 1), 'today');

    expect(groupThreads([morning, sixHoursOn, pastSix]).map((t) => ids(t.messages))).toEqual([
      [pastSix.id],
      [sixHoursOn.id, morning.id],
    ]);
  });

  it('never splits email on time, and treats a missing account as email', () => {
    const base = Date.parse('2026-02-01T08:00:00.000Z');
    const rows = [
      queued(GMAIL, 'e', iso(base), 'today'),
      queued(GMAIL, 'e', iso(base + 3 * CONVERSATION_GAP_MS), 'today'),
      queued('acct-gone', 'e', iso(base), 'today'),
      queued('acct-gone', 'e', iso(base + 3 * CONVERSATION_GAP_MS), 'today'),
    ];

    expect(groupThreads(rows)).toHaveLength(2);
  });

  it('is empty for an empty queue', () => {
    expect(groupThreads([])).toEqual([]);
  });
});
