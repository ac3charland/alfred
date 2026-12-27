'use client';

import * as React from 'react';

/** One read in the air: which local rows its answer must not overwrite, and how to end it. */
export interface GuardedRead {
  /** The ids whose LOCAL row wins over this read's answer. */
  keep: () => string[];
  /** Stop collecting: the read has answered, or failed. */
  close: () => void;
}

export interface WriteGuard {
  /** Register a write: protected from every read already in the air, and from every later one. */
  beginWrite: (id: string) => void;
  /** The write has answered, so there is one fewer reason to hold a read's row back. */
  endWrite: (id: string) => void;
  /** Issue a read. */
  beginRead: () => GuardedRead;
}

/**
 * What keeps a store's background re-read from undoing a write this tab just made: a read that left
 * the server before the write arrived answers with the old row, and taking it would put a
 * just-archived post back on the list. The Reader's two stores share it.
 */
export function useWriteGuard(): WriteGuard {
  /**
   * Ids with a write in flight, as a REFCOUNT rather than a flag: two writes can overlap on one
   * row (an Open stamp and an archive), and a read's answer must stay held back until the LAST
   * of them settles, not the first.
   */
  const mutatingRef = React.useRef(new Map<string, number>());
  /**
   * One set per read currently in the air. Each is seeded, at the instant its read is ISSUED, with
   * whatever was pending right then, and every write started afterwards is added to all of them. So
   * each answer is held back for exactly the writes IT left too early to know about, and a write
   * that settles and reconciles while a read is still out stays held back for that read (which
   * `mutatingRef` alone would have forgotten by the time the answer landed) without holding back
   * the next one.
   */
  const openReadsRef = React.useRef(new Set<Set<string>>());

  const beginWrite = React.useCallback((id: string) => {
    const counts = mutatingRef.current;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const since of openReadsRef.current) since.add(id);
  }, []);

  const endWrite = React.useCallback((id: string) => {
    const counts = mutatingRef.current;
    const left = (counts.get(id) ?? 1) - 1;
    if (left > 0) counts.set(id, left);
    else counts.delete(id);
  }, []);

  const beginRead = React.useCallback((): GuardedRead => {
    const since = new Set(mutatingRef.current.keys());
    openReadsRef.current.add(since);
    return {
      keep: () => [...new Set([...mutatingRef.current.keys(), ...since])],
      close: () => {
        openReadsRef.current.delete(since);
      },
    };
  }, []);

  return React.useMemo(
    () => ({ beginWrite, endWrite, beginRead }),
    [beginWrite, endWrite, beginRead],
  );
}
