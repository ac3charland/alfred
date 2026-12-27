import { createRankQueue } from '@/lib/stores/rank-queue';
import type { CodeItem } from '@/lib/types';

const settle = () => new Promise((resolve) => globalThis.setTimeout(resolve, 0));

function setup() {
  const applyPriority = jest.fn();
  const onFailure = jest.fn();
  const queue = createRankQueue({ applyRow: jest.fn(), applyPriority, onFailure });
  return { queue, applyPriority, onFailure };
}

/** A write whose server call the test finishes by hand. */
function write(replaces?: string) {
  let finish!: (rows: CodeItem[]) => void;
  let fail!: (error: Error) => void;
  const response = new Promise<CodeItem[]>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return {
    send: jest.fn(() => response),
    undo: jest.fn(),
    failureMessage: 'nope',
    ...(replaces === undefined ? {} : { replaces }),
    finish,
    fail,
  };
}

describe('createRankQueue', () => {
  it('folds repeated jumps still waiting into the latest one, keeping the first undo', async () => {
    const { queue } = setup();
    const inFlight = write();
    const first = write('project:ALF-1');
    const second = write('project:ALF-1');
    queue.enqueue(inFlight);
    queue.enqueue(first);
    queue.enqueue(second);

    inFlight.finish([]);
    await settle();
    expect(first.send).not.toHaveBeenCalled();
    expect(second.send).toHaveBeenCalledTimes(1);

    second.fail(new Error('nope'));
    await settle();
    expect(first.undo).toHaveBeenCalled();
    expect(second.undo).not.toHaveBeenCalled();
  });

  it('never folds into a write already sent', async () => {
    const { queue } = setup();
    const first = write('backlog:ALF-1');
    const second = write('backlog:ALF-1');
    queue.enqueue(first);
    queue.enqueue(second);

    first.finish([]);
    await settle();

    expect(second.send).toHaveBeenCalledTimes(1);
  });

  it('holds incoming ranks while a write is outstanding', async () => {
    const { queue, applyPriority } = setup();
    const pending = write();
    queue.enqueue(pending);

    queue.receive({ item_id: 'i1', priority: 7, updated_at: '2026-01-01T00:00:00Z' } as CodeItem);
    expect(applyPriority).not.toHaveBeenCalled();

    pending.finish([]);
    await settle();
    expect(applyPriority).toHaveBeenCalledWith('i1', 7);
  });
});
