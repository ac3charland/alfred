import * as React from 'react';

import * as api from '@/lib/api-client';
import type { CodeSessionLink, CodeStory } from '@/lib/types';

/**
 * What the Code store reads after the page loads, and where each read stands: a project's (or
 * every project's) finished stories, and one ticket's or epic's spec snapshot.
 */

export type LoadState = 'loading' | 'loaded' | 'failed';

/** Which finished stories: one project's (its id), or every project's. */
export type FinishedScope = string;
export const ALL_PROJECTS: FinishedScope = 'all';

/** One ticket's or epic's spec in the cache. */
export interface SpecEntry {
  status: LoadState;
  /**
   * The last snapshot that landed, kept while a newer one is fetched. `shas` are the row versions
   * it answers for: the one it was asked at and the one the server replied with.
   */
  data?: { shas: (string | null)[]; text: string | null } | undefined;
}

/** Specs already in hand, keyed by story `item_id` or epic id. */
export type SeededSpecs = Readonly<Record<string, { sha: string | null; text: string | null }>>;

export interface SpecRequest {
  /** The story's `item_id` or the epic's id. */
  id: string;
  sha: string | null;
  fetch: () => Promise<{ sha: string | null; text: string | null }>;
}

export interface CodeLoads {
  finished: ReadonlyMap<FinishedScope, LoadState>;
  specs: ReadonlyMap<string, SpecEntry>;
  loadFinished: (scope: FinishedScope) => Promise<void>;
  loadSpec: (request: SpecRequest) => Promise<void>;
  /** The ticket's spec and sessions in one request. */
  loadDetail: (id: string, ref: string, sha: string | null) => Promise<void>;
}

export function useCodeLoads({
  initialFinished,
  initialSpecs,
  onStories,
  onSessions,
}: {
  initialFinished: readonly FinishedScope[];
  initialSpecs: SeededSpecs;
  /** Land a finished read's rows. Must be stable. */
  onStories: (stories: CodeStory[]) => void;
  /** Land a detail read's sessions. Must be stable. */
  onSessions: (sessions: CodeSessionLink[]) => void;
}): CodeLoads {
  // The maps live in refs, which the stable loaders read without going stale; the state copies are
  // what renders.
  const finishedRef = React.useRef(
    new Map<FinishedScope, LoadState>(initialFinished.map((scope) => [scope, 'loaded'])),
  );
  const [finished, setFinished] = React.useState<ReadonlyMap<FinishedScope, LoadState>>(
    () => new Map(initialFinished.map((scope) => [scope, 'loaded'])),
  );
  const seededSpecs = React.useCallback(
    () =>
      new Map<string, SpecEntry>(
        Object.entries(initialSpecs).map(([id, { sha, text }]) => [
          id,
          { status: 'loaded', data: { shas: [sha], text } },
        ]),
      ),
    [initialSpecs],
  );
  const specsRef = React.useRef<Map<string, SpecEntry> | null>(null);
  specsRef.current ??= seededSpecs();
  const [specs, setSpecs] = React.useState<ReadonlyMap<string, SpecEntry>>(seededSpecs);

  const finishedFlights = React.useRef(new Map<FinishedScope, Promise<void>>());
  const specFlights = React.useRef(new Map<string, Promise<void>>());
  /** The version most recently asked for per id: an older reply that arrives late is dropped. */
  const wanted = React.useRef(new Map<string, string>());

  const loaders = React.useMemo(() => {
    function setScope(scope: FinishedScope, state: LoadState | undefined) {
      if (state === undefined) finishedRef.current.delete(scope);
      else finishedRef.current.set(scope, state);
      setFinished(new Map(finishedRef.current));
    }

    function loadFinished(scope: FinishedScope): Promise<void> {
      const held = finishedRef.current;
      if (held.get(scope) === 'loaded' || held.get(ALL_PROJECTS) === 'loaded') {
        return Promise.resolve();
      }
      const running = finishedFlights.current.get(scope);
      if (running !== undefined) return running;
      const everything = finishedFlights.current.get(ALL_PROJECTS);
      if (everything !== undefined) {
        // Joined: the scope keeps no state of its own, so it reads as the whole read does.
        setScope(scope, undefined);
        return everything;
      }

      setScope(scope, 'loading');
      const flight = (async () => {
        try {
          onStories(await api.listFinishedCode(scope === ALL_PROJECTS ? undefined : scope));
          setScope(scope, 'loaded');
        } catch {
          setScope(scope, 'failed');
        } finally {
          finishedFlights.current.delete(scope);
        }
      })();
      finishedFlights.current.set(scope, flight);
      return flight;
    }

    function setSpec(id: string, entry: SpecEntry) {
      specsRef.current?.set(id, entry);
      setSpecs(new Map(specsRef.current));
    }

    function loadSpec({ id, sha, fetch }: SpecRequest): Promise<void> {
      const held = specsRef.current?.get(id);
      const key = `${id}:${sha ?? ''}`;
      wanted.current.set(id, key);
      if (held?.data?.shas.includes(sha) === true) return Promise.resolve();
      const running = specFlights.current.get(key);
      if (running !== undefined) return running;

      setSpec(id, { status: 'loading', data: held?.data });
      const flight = (async () => {
        try {
          const reply = await fetch();
          if (wanted.current.get(id) === key) {
            setSpec(id, { status: 'loaded', data: { shas: [sha, reply.sha], text: reply.text } });
          }
        } catch {
          if (wanted.current.get(id) === key) {
            setSpec(id, { status: 'failed', data: specsRef.current?.get(id)?.data });
          }
        } finally {
          specFlights.current.delete(key);
        }
      })();
      specFlights.current.set(key, flight);
      return flight;
    }

    function loadDetail(id: string, ref: string, sha: string | null): Promise<void> {
      return loadSpec({
        id,
        sha,
        fetch: async () => {
          const detail = await api.fetchStoryDetail(ref);
          onSessions(detail.sessions);
          return { sha: detail.spec_sha, text: detail.spec_markdown };
        },
      });
    }

    return { loadFinished, loadSpec, loadDetail };
  }, [onStories, onSessions]);

  return { finished, specs, ...loaders };
}
