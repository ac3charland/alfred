import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { cn } from '@/lib/utils';

/** A failed read, said where its content would be, with the way to ask again. */
export function LoadError({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => void;
  className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground',
        className,
      )}
    >
      <span role="alert">{message}</span>
      <Button variant="ghost" size="sm" className="touch:min-h-11" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
