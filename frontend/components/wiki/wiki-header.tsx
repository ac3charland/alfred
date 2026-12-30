import { ExternalLink, Library } from 'lucide-react';
import * as React from 'react';

import { ViewHeading } from '@/components/atoms/view-heading';
import { useWikiIngestPull, useWikiPages, useWikiSync } from '@/lib/stores/wiki-store';

import { wikiHeaderDescription, wikiIngestPullLine, wikiSyncFailureLine } from './wiki-format';
import { ingestPullClass } from './wiki.styles';

/**
 * The module's heading: how many pages the snapshot holds and how fresh it is, and — when the
 * last sync failed after the last one that worked — an amber line saying the view is showing an
 * older snapshot, and how much older. Under it, a link to the wiki repo's latest ingest PR,
 * picked out while that PR waits for review.
 */
export function WikiHeader({ now }: { now: Date }) {
  const pages = useWikiPages();
  const sync = useWikiSync();
  const pull = useWikiIngestPull();
  const failure = wikiSyncFailureLine(sync, now);

  return (
    <div className="flex flex-col gap-2">
      <ViewHeading
        icon={Library}
        title="Wiki"
        description={wikiHeaderDescription(pages.length, sync, now)}
        accent="wiki"
      />
      {pull === null ? null : (
        <a
          href={pull.url}
          target="_blank"
          rel="noopener noreferrer"
          className={ingestPullClass(pull.state)}
        >
          {wikiIngestPullLine(pull)}
          <ExternalLink aria-hidden className="ml-1.5 inline size-3.5 shrink-0" />
        </a>
      )}
      {failure === undefined ? null : <p className="text-sm text-accent-amber">{failure}</p>}
    </div>
  );
}
