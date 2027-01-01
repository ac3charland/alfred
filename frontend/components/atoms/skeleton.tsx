import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * A pulsing block standing in for content still being read; size it with `className`. Hidden from
 * assistive tech: the surface it sits on announces the wait once, in a `role="status"`.
 */
export function Skeleton({ className }: { className?: string | undefined }) {
  return (
    <div
      aria-hidden="true"
      data-testid="skeleton"
      className={cn('animate-pulse rounded-md bg-border motion-reduce:animate-none', className)}
    />
  );
}
