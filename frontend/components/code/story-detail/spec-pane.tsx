import * as React from 'react';

import { LoadError } from '@/components/atoms/load-error';
import { Skeleton } from '@/components/atoms/skeleton';
import { SpecHeading, SpecView, type SpecViewProperties } from '@/components/code/spec-view';
import type { SpecLoad } from '@/lib/stores/code-store';

/** What the pane says while a spec's text is being read. */
export const LOADING_SPEC = 'Loading spec';
export const SPEC_FAILED = 'Couldn’t load the spec.';

type SpecPaneProperties = Omit<SpecViewProperties, 'spec'> & { load: SpecLoad };

/**
 * The spec section while its text is read on demand: a placeholder the height of the rendered
 * frame (so nothing below it jumps), then the shared `SpecView`, or a retry. The heading and its
 * "View in repo" link stand in every state.
 */
export function SpecPane({ load, ...view }: SpecPaneProperties) {
  const { heading = 'Spec', repoUrl, headingClassName } = view;
  if (load.status === 'loaded') return <SpecView {...view} spec={load.text} />;
  return (
    <div className="flex flex-col gap-2">
      <SpecHeading heading={heading} repoUrl={repoUrl} className={headingClassName} />
      {load.status === 'loading' ? (
        <>
          <span role="status" className="sr-only">
            {LOADING_SPEC}
          </span>
          <Skeleton className="h-[28rem] w-full" />
        </>
      ) : (
        <LoadError message={SPEC_FAILED} onRetry={load.retry} />
      )}
    </div>
  );
}
