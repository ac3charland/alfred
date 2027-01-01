import type { CodeFactoryState } from '@/lib/types';

/**
 * The one definition of "finished": done or abandoned. A finished story is not part of the
 * up-front load — it is fetched when a screen shows it — so the server's readers and the client
 * store both import this. A blocked story is still open.
 */
export const FINISHED_STATES = ['done', 'abandoned'] as const satisfies readonly CodeFactoryState[];

export function isFinished(state: CodeFactoryState | null): boolean {
  const finished: readonly (CodeFactoryState | null)[] = FINISHED_STATES;
  return finished.includes(state);
}
