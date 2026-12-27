import { type RankWrite, createRankSync } from '@/lib/code/rank-sync';
import { flushPendingBurst, hasPendingBurst } from '@/lib/hooks/use-move-burst';
import type { CodeStory } from '@/lib/types';

jest.mock('@/lib/hooks/use-move-burst', () => ({
  hasPendingBurst: jest.fn(),
  flushPendingBurst: jest.fn(),
}));

const mockHasPendingBurst = jest.mocked(hasPendingBurst);
const mockFlushPendingBurst = jest.mocked(flushPendingBurst);

const STORY = { item_id: 'i1', priority: 7 } as CodeStory;

/** A write that stays in flight until the test settles it. */
function heldWrite() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const sent = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  const write: RankWrite = {
    send: jest.fn(() => sent),
    undo: jest.fn(),
    onFailure: jest.fn(),
  };
  return { write, resolve, reject };
}

/** A sync whose server reads stay in flight until the test answers them. */
function setUp() {
  const reads: ((stories: CodeStory[]) => void)[] = [];
  const fetchStories = jest.fn(
    () =>
      new Promise<CodeStory[]>((resolve) => {
        reads.push(resolve);
      }),
  );
  const applyPriority = jest.fn();
  const sync = createRankSync({ fetchStories, applyPriority });
  return { sync, reads, fetchStories, applyPriority };
}

const settle = () => jest.advanceTimersByTimeAsync(200);

beforeEach(() => {
  jest.useFakeTimers();
  mockHasPendingBurst.mockReturnValue(false);
  mockFlushPendingBurst.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('createRankSync', () => {
  it('applies the ranks it reads', async () => {
    const { sync, reads, applyPriority } = setUp();

    sync.requestSync();
    await settle();
    reads[0]?.([STORY]);
    await settle();

    expect(applyPriority).toHaveBeenCalledWith('i1', 7);
  });

  it('discards a read that a newer click overtook', async () => {
    const { sync, reads, applyPriority } = setUp();

    sync.requestSync();
    await settle();
    sync.touch();
    reads[0]?.([STORY]);
    await settle();

    expect(applyPriority).not.toHaveBeenCalled();
  });

  it('discards a read that a later read superseded', async () => {
    const { sync, reads, applyPriority } = setUp();

    sync.requestSync();
    await settle();
    sync.requestSync();
    await settle();
    reads[0]?.([STORY]);
    await settle();

    expect(applyPriority).not.toHaveBeenCalled();
  });

  it('neither reads nor trusts a response while a click is still debouncing', async () => {
    const { sync, fetchStories } = setUp();
    mockHasPendingBurst.mockReturnValue(true);
    let latest: boolean | undefined;

    sync.requestSync();
    await settle();
    await sync.enqueue([
      {
        send: (isLatest) => {
          latest = isLatest();
          return Promise.resolve();
        },
        undo: jest.fn(),
        onFailure: jest.fn(),
      },
    ]);
    await settle();

    expect(latest).toBe(false);
    expect(fetchStories).not.toHaveBeenCalled();
  });

  it('cancels a still-debouncing click along with a failed write (ALF-250)', async () => {
    const { sync } = setUp();
    const failed = heldWrite();
    const debouncing = heldWrite();
    // Flushing the burst is what puts it on the queue.
    mockFlushPendingBurst.mockImplementation(() => {
      void sync.enqueue([debouncing.write]);
    });

    const drained = sync.enqueue([failed.write]);
    failed.reject(new Error('offline'));
    await drained;

    expect(debouncing.write.undo).toHaveBeenCalledTimes(1);
    expect(debouncing.write.send).not.toHaveBeenCalled();
  });

  it('reads once for a drained queue and the echo that follows it', async () => {
    const { sync, fetchStories } = setUp();
    const held = heldWrite();

    const drained = sync.enqueue([held.write]);
    held.resolve();
    await drained;
    sync.requestSync();
    await settle();

    expect(fetchStories).toHaveBeenCalledTimes(1);
  });
});
