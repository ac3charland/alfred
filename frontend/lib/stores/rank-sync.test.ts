import { type RankTouched, type RankWrite, createRankSync } from './rank-sync';

interface Row {
  item_id: string;
  priority: number;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** A queue over a fake server whose replies the test answers one at a time. */
function setUp() {
  const replies: ReturnType<typeof deferred<Row[]>>[] = [];
  const send = jest.fn((_write: RankWrite<string>) => {
    const reply = deferred<Row[]>();
    replies.push(reply);
    return reply.promise;
  });
  const fetchRanks = jest.fn<Promise<Row[]>, []>().mockResolvedValue([]);
  const ranks: Record<string, number | null> = {};
  const sync = createRankSync<string, Row>({
    send,
    fetchRanks,
    onSaved: () => {},
    setPriority: (itemId, priority) => {
      ranks[itemId] = priority;
    },
  });
  /** A realtime UPDATE, applied the way the store applies it. */
  const deliver = (itemId: string, priority: number) => {
    if (sync.admit(itemId, priority)) ranks[itemId] = priority;
  };
  const answer = async (index: number, rows: Row[]) => {
    await settle();
    replies[index]?.resolve(rows);
    await settle();
  };
  const fail = async (index: number) => {
    await settle();
    replies[index]?.reject(new Error('failed'));
    await settle();
  };
  return { sync, send, fetchRanks, ranks, deliver, answer, fail };
}

/** Let the queue's promise chain run. */
async function settle() {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

const swap = (step: string): RankWrite<string> => ({ kind: 'swap', step });
const jump = (toTop: boolean): RankWrite<string> => ({ kind: 'backlog', ref: 'A', toTop });
const touched = (itemId: string, priority: number, predicted: number): RankTouched => ({
  itemId,
  priority,
  predicted,
});
const row = (item_id: string, priority: number): Row => ({ item_id, priority });
const all = () => true;

describe('createRankSync', () => {
  it('sends one write at a time, even when released again while one is in flight', async () => {
    const { sync, send, answer } = setUp();
    sync.queue(swap('one'), [touched('a', 1, 2)]);
    void sync.release(all);
    sync.queue(swap('two'), [touched('a', 2, 3)]);
    void sync.release(all);
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
    await answer(0, [row('a', 2)]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not fold a new jump into one already in flight', async () => {
    const { sync, send, answer } = setUp();
    sync.queue(jump(true), [touched('a', 5, 0)]);
    void sync.release(all);
    await settle();
    sync.queue(jump(false), [touched('a', 0, 9)]);
    void sync.release(all);
    await answer(0, [row('a', 0)]);

    expect(send.mock.calls.map(([write]) => write)).toEqual([jump(true), jump(false)]);
  });

  it('rolls a failed burst back to the rank before its FIRST click', async () => {
    const { sync, ranks, fail } = setUp();
    sync.queue(jump(true), [touched('a', 5, 0)]);
    sync.queue(jump(false), [touched('a', 0, 9)]);
    void sync.release(all);
    await fail(0);

    expect(ranks).toEqual({ a: 5 });
  });

  it('reports whether a failure also undid writes queued behind it', async () => {
    const { sync, fail } = setUp();
    sync.queue(swap('one'), [touched('a', 1, 2)]);
    sync.queue(swap('two'), [touched('b', 3, 4)]);
    const first = sync.release(all);
    await fail(0);
    sync.queue(swap('three'), [touched('a', 1, 2)]);
    const alone = sync.release(all);
    await fail(1);

    await expect(first).resolves.toEqual({ write: swap('one'), undidLater: true });
    await expect(alone).resolves.toEqual({ write: swap('three'), undidLater: false });
  });

  it('forgets every echo up to the one that arrived, so a missed one cannot linger', async () => {
    const { sync, ranks, deliver, answer } = setUp();
    for (const [index, rank] of [2, 3, 4].entries()) {
      sync.queue(swap(String(index)), [touched('a', rank - 1, rank)]);
      void sync.release(all);
      await answer(index, [row('a', rank)]);
    }
    deliver('a', 3); // the echo of 2 never came
    deliver('a', 4);
    deliver('a', 2); // another device

    expect(ranks).toEqual({ a: 2 });
  });

  it('expects no second echo for a write realtime delivered before the HTTP reply', async () => {
    const { sync, ranks, deliver, answer } = setUp();
    for (const [index, rank] of [2, 3].entries()) {
      sync.queue(swap(String(index)), [touched('a', rank - 1, rank)]);
      void sync.release(all);
      await settle();
      deliver('a', rank);
      await answer(index, [row('a', rank)]);
    }
    deliver('a', 2); // another device puts it back

    expect(ranks).toEqual({ a: 2 });
  });

  it('keeps a newer rank that arrived between a write’s echo and its reply', async () => {
    const { sync, ranks, deliver, answer } = setUp();
    sync.queue(swap('one'), [touched('a', 1, 2)]);
    void sync.release(all);
    await settle();
    deliver('a', 2);
    deliver('a', 7); // another device, after our write
    await answer(0, [row('a', 2)]);

    expect(ranks).toEqual({ a: 7 });
  });

  it('stops waiting for an echo that never comes', async () => {
    jest.useFakeTimers();
    try {
      const { sync, ranks, deliver, answer } = setUp();
      for (const [index, rank] of [2, 3].entries()) {
        sync.queue(swap(String(index)), [touched('a', rank - 1, rank)]);
        void sync.release(all);
        await answer(index, [row('a', rank)]);
      }
      jest.advanceTimersByTime(60_000);
      deliver('a', 2);

      expect(ranks).toEqual({ a: 2 });
    } finally {
      jest.useRealTimers();
    }
  });

  // A respace rewrites every rank but the RPC returns only the moved row.
  it('refetches every rank when a reply is not what the screen predicted', async () => {
    const { sync, fetchRanks, ranks, answer } = setUp();
    fetchRanks.mockResolvedValue([row('a', 2), row('b', 1), row('c', 3)]);
    sync.queue(jump(true), [touched('a', 10, -5)]);
    void sync.release(all);
    await answer(0, [row('a', 2)]);

    expect(ranks).toEqual({ a: 2, b: 1, c: 3 });
  });

  it('does not refetch when the reply matches the prediction', async () => {
    const { sync, fetchRanks, answer } = setUp();
    sync.queue(jump(true), [touched('a', 10, -5)]);
    void sync.release(all);
    await answer(0, [row('a', -5)]);

    expect(fetchRanks).not.toHaveBeenCalled();
  });

  it('keeps the write when the refetch fails', async () => {
    const { sync, fetchRanks, ranks, answer } = setUp();
    fetchRanks.mockRejectedValue(new Error('offline'));
    sync.queue(jump(true), [touched('a', 10, -5)]);
    const sent = sync.release(all);
    await answer(0, [row('a', 2)]);

    await expect(sent).resolves.toBeNull();
    expect(ranks).toEqual({ a: 2 });
  });
});
