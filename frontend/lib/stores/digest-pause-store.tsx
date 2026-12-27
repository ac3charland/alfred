'use client';

import * as React from 'react';

import { deleteDigestPause, putDigestPause } from '@/lib/api-client';
import { formatResumeShort } from '@/lib/digest-pause';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { useToastActions } from '@/lib/stores/toast-store';
import type { DigestPause } from '@/lib/types';

/**
 * The morning digest's pause — one stored row or none, seeded once by the shell layout and
 * written optimistically from the account menu. The pause is enforced in the database; this store
 * only mirrors it so the menu, its dot and the dialog update at once.
 *
 * The value can be an EXPIRED pause (its `resume_on` already reached): readers decide "paused"
 * with `isDigestPaused`, never from the row's presence.
 */

interface DigestPauseState {
  pause: DigestPause | null;
}

export interface DigestPauseActions {
  /** Pause until `resumeOn` (the first day the digest arrives again), or with no end (`null`). */
  pause: (resumeOn: string | null) => Promise<DigestPause>;
  /** Resume now: the stored pause goes. */
  resume: () => Promise<void>;
}

const { StateContext, ActionsContext, useStateValue, useActions } = createContextPair<
  DigestPauseState,
  DigestPauseActions
>('a DigestPauseProvider');

export function DigestPauseProvider({
  initialPause,
  children,
}: {
  initialPause: DigestPause | null;
  children: React.ReactNode;
}) {
  const [pause, setPause] = React.useState<DigestPause | null>(initialPause);

  const pauseRef = React.useRef(pause);
  React.useEffect(() => {
    pauseRef.current = pause;
  }, [pause]);

  const { showToast } = useToastActions();
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  // The single value has no ids for the per-id race rule, so each write takes a ticket and only
  // the latest one may reconcile or roll back: a slow pause answering after a later resume must
  // not bring the pause back.
  const latestWrite = React.useRef(0);

  const actions = React.useMemo<DigestPauseActions>(() => {
    const write = async <R,>(
      next: DigestPause | null,
      apiCall: () => Promise<R>,
      reconcile: (result: R) => DigestPause | null,
      success: (result: R) => string,
      errorMessage: string,
    ): Promise<R> => {
      const previous = pauseRef.current;
      latestWrite.current += 1;
      const ticket = latestWrite.current;
      const result = await runOptimisticMutation({
        optimistic: () => {
          setPause(next);
        },
        apiCall,
        reconcile: (saved) => {
          if (ticket === latestWrite.current) setPause(reconcile(saved));
        },
        rollback: () => {
          if (ticket === latestWrite.current) setPause(previous);
        },
        onError: () => {
          showToastRef.current(errorMessage);
        },
      });
      showToastRef.current(success(result));
      return result;
    };

    return {
      pause: (resumeOn) =>
        write(
          { paused_at: new Date().toISOString(), resume_on: resumeOn },
          () => putDigestPause(resumeOn),
          (saved) => saved,
          (saved) =>
            saved.resume_on === null
              ? 'Morning digest paused indefinitely'
              : `Morning digest paused until ${formatResumeShort(saved.resume_on)}`,
          "Couldn't pause the morning digest",
        ),
      resume: () =>
        write(
          null,
          deleteDigestPause,
          () => null,
          () => 'Morning digest resumed',
          "Couldn't resume the morning digest",
        ),
    };
  }, []);

  const state = React.useMemo(() => ({ pause }), [pause]);

  return (
    <StateContext.Provider value={state}>
      <ActionsContext.Provider value={actions}>{children}</ActionsContext.Provider>
    </StateContext.Provider>
  );
}

/** The stored pause (possibly expired — see `isDigestPaused`), or `null`. */
export function useDigestPause(): DigestPause | null {
  return useStateValue('useDigestPause').pause;
}

export function useDigestPauseActions(): DigestPauseActions {
  return useActions('useDigestPauseActions');
}
