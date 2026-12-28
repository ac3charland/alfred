'use client';

import { ScrollText } from 'lucide-react';
import * as React from 'react';

import { EmptyState } from '@/components/atoms/empty-state';
import { ToggleButton } from '@/components/atoms/toggle-button';
import { ViewHeading } from '@/components/atoms/view-heading';
import { useNow } from '@/lib/hooks/use-now';
import { type DocEntry, type DocTab, groupDocs } from '@/lib/reader/docs';
import { settle } from '@/lib/settle';
import { useCodeActions } from '@/lib/stores/code-store';
import { useDocEntries, useReaderDocsActions } from '@/lib/stores/reader-docs-store';
import { SECTION_HEADING_CLASS } from '@/lib/ui/section-heading-class';

import { DocRow } from './doc-row';
import { DocViewer } from './doc-viewer';
import { useRowSelection } from './use-row-selection';

/** What each tab says about how many it holds, and what it says when it holds none. */
const TABS: Readonly<
  Record<
    DocTab,
    { label: string; count: (n: number) => string; empty: string; description?: string }
  >
> = {
  unread: {
    label: 'Unread',
    count: (n) => `${String(n)} to read`,
    empty: 'Nothing to read',
    description: 'Specs land here when their PR opens, spikes when theirs merges.',
  },
  read: { label: 'Read', count: (n) => `${String(n)} read`, empty: 'Nothing read yet' },
};

/**
 * Specs & spikes (`/reader/docs`): the documents Claude Code sessions wrote in every project's
 * repo, in two groups, and the full-screen viewer that reads them. One selection runs down both
 * groups, so `j` walks from the last spec onto the first spike.
 */
export function DocsView({
  now: pinnedNow,
}: {
  /** Pinned by stories and tests; the app reads the ticking clock. */
  now?: Date | undefined;
}) {
  const entries = useDocEntries();
  const { setRead } = useReaderDocsActions();
  const { openClaudeSession } = useCodeActions();
  const ticking = useNow();
  const now = pinnedNow ?? ticking;
  const [tab, setTab] = React.useState<DocTab>('unread');
  /**
   * The document in the viewer. Kept once it closes, for the dialog's fade; `opening` keys each
   * mount, so opening the same document again reads its text again.
   */
  const [viewer, setViewer] = React.useState<{ id: string; opening: number; open: boolean }>();

  const { specs, spikes } = React.useMemo(() => groupDocs(entries, tab), [entries, tab]);
  const rows = React.useMemo(() => [...specs, ...spikes].map(({ doc }) => doc), [specs, spikes]);
  const { selectedId, select, onExit } = useRowSelection(rows);

  const { count, empty, description } = TABS[tab];
  // Looked up in every document rather than the tab's rows: one read here stays open when a
  // launch or another device moves it to the other tab.
  const viewed = entries.find(({ doc }) => doc.id === viewer?.id);

  const read = (id: string) => {
    setViewer((current) => ({ id, opening: (current?.opening ?? 0) + 1, open: true }));
  };
  const closeViewer = () => {
    setViewer((current) => current && { ...current, open: false });
  };
  /** The board's own launch. Starting a build is what clears a spec from Unread. */
  const implement = async (entry: DocEntry) => {
    const ref = entry.story?.ref;
    if (ref == null) return;
    if (tab === 'unread') onExit(entry.doc.id);
    await openClaudeSession(ref, 'implementation');
  };

  const group = (heading: string, listed: readonly DocEntry[]) =>
    listed.length > 0 && (
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_HEADING_CLASS}>
          {heading} · {listed.length}
        </h3>
        {/* On touch the rows give up their own inset, to line up with the heading. */}
        <div className="flex flex-col gap-2 touch:-mx-3">
          {listed.map((entry) => (
            <DocRow
              key={entry.doc.id}
              entry={entry}
              now={now}
              selected={selectedId === entry.doc.id}
              onSelect={select}
              onExit={onExit}
              onRead={read}
              onImplement={() => implement(entry)}
            />
          ))}
        </div>
      </section>
    );

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewHeading
          icon={ScrollText}
          title="Specs & spikes"
          description={rows.length === 0 ? empty : count(rows.length)}
          accent="reader"
        />
        <div role="group" aria-label="Show" className="flex items-center gap-1.5">
          {(['unread', 'read'] as const).map((value) => (
            <ToggleButton
              key={value}
              pressed={tab === value}
              onToggle={() => {
                setTab(value);
              }}
            >
              {TABS[value].label}
            </ToggleButton>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title={empty} {...(description !== undefined && { description })} />
      ) : (
        <>
          {group('Specs', specs)}
          {group('Spikes', spikes)}
        </>
      )}

      {viewer !== undefined && viewed !== undefined && (
        <DocViewer
          key={viewer.opening}
          entry={viewed}
          open={viewer.open}
          onClose={closeViewer}
          onMarkRead={() => {
            closeViewer();
            if (tab === 'unread') onExit(viewed.doc.id);
            void settle(setRead(viewed.doc.id, true));
          }}
          onImplement={() => implement(viewed)}
        />
      )}
    </div>
  );
}
