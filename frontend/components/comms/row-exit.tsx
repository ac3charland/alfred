'use client';

import * as React from 'react';

import { type AnimatedRowExit, useAnimatedRowExit } from '@/lib/hooks/use-animated-row-exit';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { cn } from '@/lib/utils';

import { rowCollapseClass, rowCollapseInnerClass, rowFadeClass } from './message-row.styles';

/**
 * The exit a verb plays before its mutation commits — shared by a message row and a queue thread,
 * so clearing a whole thread collapses it exactly the way clearing one row does.
 *
 * `runExit` starts the animation and commits `mutation` when the collapse ends. A second verb
 * pressed inside the first one's exit window is dropped rather than retargeting the pending
 * commit — `begin()` is a no-op once already exiting, so without the guard the first mutation
 * would never run while its animation kept playing.
 */
export function useRowExit(): {
  exit: AnimatedRowExit;
  runExit: (mutation: () => Promise<unknown>) => void;
} {
  const prefersReducedMotion = usePrefersReducedMotion();
  // Held in a ref so the commit callback stays stable across renders while still running
  // whichever verb started the exit.
  const commitRef = React.useRef<(() => Promise<unknown>) | null>(null);
  const commit = React.useCallback(async () => {
    await commitRef.current?.();
  }, []);
  const exit = useAnimatedRowExit(commit, prefersReducedMotion);
  const { begin, isExiting } = exit;

  const runExit = React.useCallback(
    (mutation: () => Promise<unknown>) => {
      if (isExiting) return;
      commitRef.current = mutation;
      begin();
    },
    [begin, isExiting],
  );

  return { exit, runExit };
}

/** The collapse-and-fade wrapper an exiting row or thread plays inside. */
export function RowCollapse({
  exit,
  children,
}: {
  exit: AnimatedRowExit;
  children: React.ReactNode;
}) {
  return (
    <div
      data-testid="comms-row-collapse"
      className={cn(rowCollapseClass, exit.isExiting ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]')}
      onTransitionEnd={exit.onCollapseEnd}
    >
      <div className={cn('overflow-hidden', rowCollapseInnerClass)}>
        <div className={cn(rowFadeClass, exit.isExiting && 'opacity-0')}>{children}</div>
      </div>
    </div>
  );
}
