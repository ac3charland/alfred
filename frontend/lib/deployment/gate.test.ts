import { DeploymentGate } from './gate';

const OLD = 'dpl_old';
const NEW = 'dpl_new';

function setup({ currentId = OLD } = {}) {
  const deps = {
    currentId,
    fetchServerId: jest.fn<Promise<string>, []>().mockResolvedValue(OLD),
    reload: jest.fn(),
    hasDraft: jest.fn(() => false),
    lastActivityAt: jest.fn(() => 0),
    onDraftHold: jest.fn(),
  };
  return { deps, gate: new DeploymentGate(deps) };
}

/** Let everything already resolvable resolve, without moving the clock. */
const settle = () => jest.advanceTimersByTimeAsync(0);

/** Record when data waiting on the gate is let through. */
function landing(gate: DeploymentGate): jest.Mock {
  const land = jest.fn();
  gate.land(land);
  return land;
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('before the tab has been away', () => {
  it('lands data at once and asks the server nothing', () => {
    const { deps, gate } = setup();
    expect(landing(gate)).toHaveBeenCalledTimes(1);
    expect(deps.fetchServerId).not.toHaveBeenCalled();
  });
});

describe('on return', () => {
  it('holds data until the server confirms the same deployment, in arrival order', async () => {
    const answers: ((id: string) => void)[] = [];
    const { deps, gate } = setup();
    deps.fetchServerId.mockReturnValue(
      new Promise<string>((resolve) => {
        answers.push(resolve);
      }),
    );
    gate.tabReturned();
    const landed: string[] = [];
    gate.land(() => landed.push('first'));
    gate.land(() => landed.push('second'));
    await settle();
    expect(landed).toEqual([]);

    for (const answer of answers) answer(OLD);
    await settle();
    expect(landed).toEqual(['first', 'second']);
    expect(deps.reload).not.toHaveBeenCalled();
    // Settled: back to landing at once.
    expect(landing(gate)).toHaveBeenCalledTimes(1);
  });

  it('reloads on a new deployment, and never lands the waiting data', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    gate.tabReturned();
    const land = landing(gate);
    await settle();
    expect(deps.reload).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(land).not.toHaveBeenCalled();
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(deps.onDraftHold).not.toHaveBeenCalled();
  });

  it('asks once for the events one return fires together', async () => {
    const { deps, gate } = setup();
    gate.tabReturned();
    gate.tabReturned();
    await settle();
    expect(deps.fetchServerId).toHaveBeenCalledTimes(1);
  });

  it('asks again on the next return', async () => {
    const { deps, gate } = setup();
    gate.tabReturned();
    await settle();
    gate.tabReturned();
    await settle();
    expect(deps.fetchServerId).toHaveBeenCalledTimes(2);
  });

  it('does nothing in a build that has no deployment id', async () => {
    const { deps, gate } = setup({ currentId: '' });
    gate.tabReturned();
    expect(landing(gate)).toHaveBeenCalledTimes(1);
    await settle();
    expect(deps.fetchServerId).not.toHaveBeenCalled();
  });
});

describe('when the check itself fails', () => {
  it('lets the data through, and checks again before the next data lands', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockRejectedValueOnce(new Error('offline'));
    gate.tabReturned();
    const first = landing(gate);
    await settle();
    expect(first).toHaveBeenCalledTimes(1);

    deps.fetchServerId.mockResolvedValue(NEW);
    const second = landing(gate);
    await settle();
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('when a reload would lose something', () => {
  it('waits for the draft to go, saying so once, with new data still held', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    deps.hasDraft.mockReturnValue(true);
    gate.tabReturned();
    const land = landing(gate);
    await jest.advanceTimersByTimeAsync(60_000);
    gate.tabReturned();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.onDraftHold).toHaveBeenCalledTimes(1);
    expect(land).not.toHaveBeenCalled();

    deps.hasDraft.mockReturnValue(false);
    await jest.advanceTimersByTimeAsync(300);
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(land).not.toHaveBeenCalled();
  });

  it('waits for a write in flight, however it ends', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    const failures: ((error: Error) => void)[] = [];
    const write = gate.trackWrite(
      new Promise<never>((_resolve, reject) => {
        failures.push(reject);
      }),
    );
    gate.tabReturned();
    await jest.advanceTimersByTimeAsync(5000);
    expect(deps.reload).not.toHaveBeenCalled();

    for (const fail of failures) fail(new Error('502'));
    await expect(write).rejects.toThrow('502');
    await jest.advanceTimersByTimeAsync(300);
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it('says so, too, when the draft begins only after the reload was due', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    deps.lastActivityAt.mockReturnValue(Date.now());
    gate.tabReturned();
    await jest.advanceTimersByTimeAsync(400);
    expect(deps.onDraftHold).not.toHaveBeenCalled();
    deps.hasDraft.mockReturnValue(true);
    await jest.advanceTimersByTimeAsync(5000);
    expect(deps.onDraftHold).toHaveBeenCalledTimes(1);
    expect(deps.reload).not.toHaveBeenCalled();
  });

  it('stops waiting for a write that never answers', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    void gate.trackWrite(new Promise<never>(() => {}));
    gate.tabReturned();
    await jest.advanceTimersByTimeAsync(29_000);
    expect(deps.reload).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2000);
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it('gives a debounced write a second to go out after the last press', async () => {
    const { deps, gate } = setup();
    deps.fetchServerId.mockResolvedValue(NEW);
    deps.lastActivityAt.mockReturnValue(Date.now());
    gate.tabReturned();
    await jest.advanceTimersByTimeAsync(900);
    expect(deps.reload).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(400);
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });
});
