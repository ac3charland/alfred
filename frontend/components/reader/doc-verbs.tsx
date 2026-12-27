'use client';

import { ExternalLink } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { CHIP_TONE_CLASSES } from '@/components/atoms/card-chip';
import { LaunchButton } from '@/components/atoms/launch-button';
import { type DocEntry, implementable, reviewPrUrl } from '@/lib/reader/docs';
import { cn } from '@/lib/utils';

import { verbButtonClass } from './post-row.styles';

/**
 * What a spec asks for next, on its row and in the viewer alike: Review PR while its PR is open,
 * then Implement once it has merged and its story is ready to build. Never both, and nothing for
 * findings or a spec already being built.
 */
export function SpecVerb({
  entry,
  onImplement,
}: {
  entry: DocEntry;
  /** Run the board's own launch for the document's story. */
  onImplement: () => Promise<void>;
}) {
  const pr = reviewPrUrl(entry);
  if (pr !== undefined) {
    return (
      <Button
        variant="outline"
        size="sm"
        className={cn(verbButtonClass, 'gap-1.5', CHIP_TONE_CLASSES.link)}
        asChild
      >
        <a href={pr} target="_blank" rel="noreferrer">
          <ExternalLink size={14} />
          Review PR
        </a>
      </Button>
    );
  }
  if (entry.story === undefined || !implementable(entry)) return null;
  return (
    <LaunchButton
      story={entry.story}
      phase="implementation"
      variant="solid"
      compact
      className={verbButtonClass}
      onOpenSession={onImplement}
    />
  );
}
