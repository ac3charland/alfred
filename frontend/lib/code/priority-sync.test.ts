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
    await sync.send([], done);
    await flush();
    sync.hold('click');
    release();
    await flush();
    expect(applied).toEqual([]);

    await sync.send(['click'], done);
    await flush();
    expect(applied).toEqual(['read after the click']);
  });

  it('keeps sending after a write or a re-read fails', async () => {
    const reread = jest.fn<Promise<() => void>, []>().mockRejectedValue(new Error('offline'));
    const sync = createPrioritySync(reread);
    const next = jest.fn(done);

    sync.markStale();
    await expect(sync.send([], () => Promise.reject(new Error('lost')))).rejects.toThrow('lost');
    await sync.send([], next);
    await flush();

    expect(next).toHaveBeenCalledTimes(1);
    expect(sync.isAhead()).toBe(false);
  });

  it('counts an unsent click and another write as ahead, but not a write’s own reply', async () => {
    const sync = createPrioritySync(() => Promise.resolve(() => {}));
    sync.hold('click');
    expect(sync.isAhead(1)).toBe(true);

    const seen: boolean[] = [];
    await sync.send(['click'], () => {
      seen.push(sync.isAhead(1), sync.isAhead());
      return done();
    });

    expect(seen).toEqual([false, true]);
  });
});
