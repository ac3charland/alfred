/**
 * Story fixtures only. The store reads finished stories and spec text through `fetch`, so a story
 * pins a loading state with a request that never settles, and a failed one with a rejection.
 */
export function stubFetch(outcome: 'pending' | 'failed'): void {
  globalThis.fetch = () =>
    outcome === 'pending' ? Promise.race([]) : Promise.reject(new Error('offline'));
}
