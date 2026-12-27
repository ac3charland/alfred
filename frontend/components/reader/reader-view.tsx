'use client';

import { usePathname } from 'next/navigation';
import * as React from 'react';

import { ArchiveView } from '@/components/reader/archive-view';
import { DocsView } from '@/components/reader/docs-view';
import { PublicationsView } from '@/components/reader/publications-view';
import { ReadingListView } from '@/components/reader/reading-list-view';
import { useCodeActions } from '@/lib/stores/code-store';
import { useReaderDocsActions } from '@/lib/stores/reader-docs-store';
import { useReaderActions } from '@/lib/stores/reader-store';

/** The module's root; everything else hangs off it as `/reader/<segment>`. */
export const READER_PREFIX = '/reader';

const DOCS_SEGMENT = 'docs';
const ARCHIVE_SEGMENT = 'archive';
const PUBLICATIONS_SEGMENT = 'publications';

/**
 * Client-side view router for the Reader module — the counterpart to `TaskViews` / `CodeView` /
 * `CommsView`. Every Reader page renders this one component, which derives the active view
 * purely from the URL, the same `pushState`-driven pattern the other modules use.
 *
 * The bare `/reader` (and any unrecognised segment) is the reading list — the module's default
 * and the reason it exists. Every other segment owns its own component, so this stays a router: which segment renders what, and nothing else.
 *
 * The store already re-reads the list and health on the tab returning to the foreground, but
 * neither fires on an in-app navigation (the document never hides). So on every navigation
 * within the module — keyed on `pathname`, which also covers entry to it — trigger both, and
 * the Specs & spikes list's two, for the same reason
 * (ALF-246, mirroring the Code module's `refreshStatuses`, ALF-69). All are stable and swallow
 * their own errors, so this is a fire-and-forget reconcile that never blocks the view.
 */
export function ReaderView() {
  const pathname = usePathname();
  const { refresh, reconcileHealth } = useReaderActions();
  const { refresh: refreshDocs } = useReaderDocsActions();
  const { refreshStatuses } = useCodeActions();

  React.useEffect(() => {
    refresh();
    reconcileHealth();
    refreshDocs();
    // A spec is unread only while its story waits to be built, so the statuses decide the count.
    void refreshStatuses();
  }, [pathname, refresh, reconcileHealth, refreshDocs, refreshStatuses]);

  const segment = pathname.startsWith(`${READER_PREFIX}/`)
    ? pathname.slice(READER_PREFIX.length + 1)
    : '';

  if (segment === DOCS_SEGMENT) return <DocsView />;

  if (segment === ARCHIVE_SEGMENT) return <ArchiveView />;

  if (segment === PUBLICATIONS_SEGMENT) return <PublicationsView />;

  // The reading list: bare `/reader` and any unrecognised segment, so a stale link lands
  // somewhere useful rather than blank.
  return <ReadingListView />;
}
