import { createPrioritySync } from '@/lib/code/priority-sync';

const done = () => Promise.resolve();

/** Let every queued write and re-read run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createPrioritySync', () => {
  it('reads again when a click lands while it is re-reading, and applies only the fresh read', async () => {
    const applied: string[] = [];
    let release!: () => void;
    const reread = jest
      .fn<Promise<() => void>, []>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => {
              resolve(() => applied.push('read before the click'));
            };
          }),
      )
      .mockImplementation(() => Promise.resolve(() => applied.push('read after the click')));
    const sync = createPrioritySync(reread);

    sync.markStale();
    await sync.send('a', done);
    await flush();
    sync.hold('click');
    release();
    await flush();
    expect(applied).toEqual([]);

    await sync.send('click', done);
    await flush();
    expect(applied).toEqual(['read after the click']);
  });

  it('keeps sending after a write or a re-read fails', async () => {
    const reread = jest.fn<Promise<() => void>, []>().mockRejectedValue(new Error('offline'));
    const sync = createPrioritySync(reread);
    const next = jest.fn(done);

    sync.markStale();
    await expect(sync.send('a', () => Promise.reject(new Error('lost')))).rejects.toThrow('lost');
    await sync.send('b', next);
    await flush();

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('does not re-read while a re-rank is unsent or a write unanswered', async () => {
    const reread = jest.fn(() => Promise.resolve(() => {}));
    const sync = createPrioritySync(reread);
    sync.hold('first');
    sync.hold('second');

    sync.markStale();
    await sync.send('first', done);
    await flush();
    expect(reread).not.toHaveBeenCalled();

    await sync.send('second', done);
    await flush();
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it('tries a failed re-read again after the next write', async () => {
    const applied = jest.fn();
    const reread = jest
      .fn<Promise<() => void>, []>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(applied);
    const sync = createPrioritySync(reread);

    sync.markStale();
    await flush();
    await sync.send('next', done);
    await flush();

    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('runs one re-read at a time however many ranks are set aside during it', async () => {
    let release!: () => void;
    const reread = jest.fn<Promise<() => void>, []>(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(() => {});
          };
        }),
    );
    const sync = createPrioritySync(reread);

    sync.markStale();
    sync.markStale();
    sync.markStale();
    expect(reread).toHaveBeenCalledTimes(1);
    release();
    await flush();

    expect(reread).toHaveBeenCalledTimes(2);
  });
});
