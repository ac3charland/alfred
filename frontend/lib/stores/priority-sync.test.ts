import {
  type PriorityRow,
  type PriorityWrite,
  SERVER_TIMEOUT_MS,
  createPrioritySync,
} from './priority-sync';

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup() {
  const sent: string[] = [];
  const undone: string[] = [];
  const sends: ReturnType<typeof deferred<undefined>>[] = [];
  const reads: ReturnType<typeof deferred<PriorityRow[]>>[] = [];
  const applyRows = jest.fn<undefined, [PriorityRow[]]>();
  const onFailure = jest.fn<undefined, [string]>();
  const sync = createPrioritySync({
    fetchRows: () => {
      const read = deferred<PriorityRow[]>();
      reads.push(read);
      return read.promise;
    },
    applyRows,
  });
  const write = (name: string, collapseKey?: string): PriorityWrite => ({
    ...(collapseKey === undefined ? {} : { collapseKey }),
    send: () => {
      sent.push(name);
      const send = deferred<undefined>();
      sends.push(send);
      return send.promise;
    },
    undo: () => {
      undone.push(name);
    },
    onFailure: () => {
      onFailure(name);
    },
  });
  const settle = async (index: number, ok = true) => {
    if (ok) sends[index]?.resolve(undefined);
    else sends[index]?.reject(new Error('nope'));
    await tick();
  };
  return { sync, write, sent, undone, reads, applyRows, onFailure, settle };
}

const row = (priority: number): PriorityRow => ({ item_id: 'i1', priority });

describe('createPrioritySync', () => {
  it('sends one write at a time, in the order they were queued', async () => {
    const { sync, write, sent, reads, settle } = setup();
    sync.enqueue(write('a'));
    sync.enqueue(write('b'));
    expect(sent).toEqual(['a']);

    await settle(0);
    expect(sent).toEqual(['a', 'b']);
    expect(reads).toHaveLength(0);

    await settle(1);
    expect(reads).toHaveLength(1);
  });

  it('collapses consecutive unsent writes of one key into the newest, keeping the oldest undo', async () => {
    const { sync, write, sent, undone, settle } = setup();
    sync.enqueue(write('first'));
    sync.enqueue(write('top', 'jump'));
    sync.enqueue(write('bottom', 'jump'));

    await settle(0);
    await settle(1, false);

    expect(sent).toEqual(['first', 'bottom']);
    expect(undone).toEqual(['top']);
  });

  it('keeps same-key writes apart when another write sits between them', async () => {
    const { sync, write, sent, settle } = setup();
    sync.enqueue(write('first'));
    sync.enqueue(write('top', 'jump'));
    sync.enqueue(write('swap'));
    sync.enqueue(write('bottom', 'jump'));

    for (const index of [0, 1, 2, 3]) await settle(index);

    expect(sent).toEqual(['first', 'top', 'swap', 'bottom']);
  });

  it('on a failure undoes the failed write and all behind it, newest first, and still saves later ones', async () => {
    const { sync, write, sent, undone, onFailure, settle } = setup();
    sync.enqueue(write('a'));
    sync.enqueue(write('b'));

    await settle(0, false);
    expect(undone).toEqual(['b', 'a']);
    expect(onFailure.mock.calls).toEqual([['a']]);

    sync.enqueue(write('c'));
    expect(sent).toEqual(['a', 'c']);
  });

  it('drops a read that a later write overtook', async () => {
    const { sync, write, reads, applyRows, settle } = setup();
    void sync.refresh();
    sync.enqueue(write('a'));

    reads[0]?.resolve([row(1)]);
    await tick();
    expect(applyRows).not.toHaveBeenCalled();

    await settle(0);
    reads[1]?.resolve([row(2)]);
    await tick();
    expect(applyRows.mock.calls).toEqual([[[row(2)]]]);
  });

  it('reads once more when asked again during a read, applying only the newer answer', async () => {
    const { sync, reads, applyRows } = setup();
    void sync.refresh();
    void sync.refresh();
    void sync.refresh();
    expect(reads).toHaveLength(1);

    reads[0]?.resolve([row(1)]);
    await tick();
    reads[1]?.resolve([row(2)]);
    await tick();

    expect(reads).toHaveLength(2);
    expect(applyRows.mock.calls).toEqual([[[row(2)]]]);
  });

  it('survives a failed read and reads again when next asked', async () => {
    const { sync, reads, applyRows } = setup();
    void sync.refresh();
    reads[0]?.reject(new Error('offline'));
    await tick();

    void sync.refresh();
    reads[1]?.resolve([row(3)]);
    await tick();

    expect(applyRows.mock.calls).toEqual([[[row(3)]]]);
  });

  it('ignores a borrowed read that a write overtook', async () => {
    const { sync, write, applyRows, settle } = setup();
    const adopt = sync.beginRead();
    sync.enqueue(write('a'));
    adopt([row(1)]);
    await settle(0);
    adopt([row(1)]);

    expect(applyRows).not.toHaveBeenCalled();
  });

  it('applies a borrowed read nothing overtook', () => {
    const { sync, applyRows } = setup();
    sync.beginRead()([row(4)]);

    expect(applyRows.mock.calls).toEqual([[[row(4)]]]);
  });

  describe('when the server never answers', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('gives a write up as failed, so later writes are not stuck behind it', async () => {
      const { sync, write, sent, undone, onFailure } = setup();
      sync.enqueue(write('a'));

      await jest.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS);
      sync.enqueue(write('b'));

      expect(undone).toEqual(['a']);
      expect(onFailure.mock.calls).toEqual([['a']]);
      expect(sent).toEqual(['a', 'b']);
    });

    it('gives a read up, so later reads still happen', async () => {
      const { sync, reads } = setup();
      void sync.refresh();

      await jest.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS);
      void sync.refresh();

      expect(reads).toHaveLength(2);
    });
  });
});
