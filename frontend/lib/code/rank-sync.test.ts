import { RANK_ECHO_TTL_MS, createRankSync } from './rank-sync';

describe('createRankSync', () => {
  it('holds a story until every applied re-rank is answered', () => {
    const sync = createRankSync();
    sync.hold('i1');
    sync.hold('i1');
    expect(sync.release('i1')).toBe(true);
    expect(sync.isHeld('i1')).toBe(true);
    expect(sync.release('i1')).toBe(false);
    expect(sync.isHeld('i1')).toBe(false);
  });

  it('hands a coalescing burst its clicks once, for its one commit to release together', () => {
    const sync = createRankSync();
    sync.hold('i1', 'move');
    sync.hold('i1', 'move');
    sync.hold('i1');
    expect(sync.takeBurst('move', 'i1')).toBe(2);
    expect(sync.takeBurst('move', 'i1')).toBe(0);
    expect(sync.release('i1', 2)).toBe(true);
  });

  it('consumes exactly the echoes a write owes, and no more', () => {
    const sync = createRankSync();
    sync.expectEchoes('i1', 2);
    expect(sync.takeEcho('i1')).toBe(true);
    expect(sync.takeEcho('i1')).toBe(true);
    expect(sync.takeEcho('i1')).toBe(false);
    expect(sync.takeEcho('i2')).toBe(false);
  });

  it('forgets the echoes of a write that failed', () => {
    const sync = createRankSync();
    sync.expectEchoes('i1', 3);
    sync.forgetEchoes('i1', 2);
    expect(sync.takeEcho('i1')).toBe(true);
    expect(sync.takeEcho('i1')).toBe(false);
  });

  it('lets an owed echo lapse, so a dropped realtime feed cannot swallow a later write', () => {
    let clock = 0;
    const sync = createRankSync(() => clock);
    sync.expectEchoes('i1', 1);
    clock = RANK_ECHO_TTL_MS;
    expect(sync.takeEcho('i1')).toBe(false);
  });
});
