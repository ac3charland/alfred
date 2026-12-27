/**
 * The chunked send a bulk dispatch uses for a destination that takes a bounded batch per request
 * (the wiki takes 50 ids, research 5, articles 10).
 *
 * Every id in a dispatch is still its own bulk unit — `applyBulkSettled` settles and rolls back
 * per unit — but the units of one chunk all await that chunk's ONE shared send, so they succeed or
 * fail together, unless a unit brings a `check` to read its own outcome out of the shared answer.
 * A chunk's send starts lazily, on its first unit's request: by then the dispatch
 * has registered every id, so the chunk holds all it will ever hold and the request goes out once.
 */
export function chunkedSend<Answer>(max: number, send: (ids: string[]) => Promise<Answer>) {
  const ids: string[] = [];
  const sends = new Map<number, Promise<Answer>>();

  return {
    /** Every id registered so far, in order — what a caller removes optimistically. */
    ids,
    /**
     * Register `id`; its request settles with its chunk's send and adds no rows of its own.
     * `check` sees the chunk's answer and throws when it says this id did not go.
     */
    add(id: string, check?: (answer: Answer) => void): () => Promise<never[]> {
      const chunk = Math.floor(ids.length / max);
      ids.push(id);
      return async () => {
        let started = sends.get(chunk);
        if (started === undefined) {
          const start = chunk * max;
          started = send(ids.slice(start, start + max));
          sends.set(chunk, started);
        }
        const answer = await started;
        check?.(answer);
        return [];
      };
    },
  };
}
