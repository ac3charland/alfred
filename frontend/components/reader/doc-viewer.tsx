'use client';

import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { FullScreenDialog } from '@/components/atoms/dialog';
import { EmptyState } from '@/components/atoms/empty-state';
import { Spinner } from '@/components/atoms/spinner';
import { SpecDocument } from '@/components/code/spec-view';
import { markdownWrapClass } from '@/components/wiki/wiki-markdown.styles';
import * as api from '@/lib/api-client';
import { type DocEntry, docGithubUrl, docTitle, isUnread } from '@/lib/reader/docs';
import { useReaderDocsActions } from '@/lib/stores/reader-docs-store';
import type { ProjectDocBody } from '@/lib/types';
import { cn } from '@/lib/utils';

import { SpecVerb } from './doc-verbs';

type Load =
  | { status: 'loading' }
  | { status: 'failed' }
  /** `version` counts the texts shown, so a new one starts from its top. */
  | { status: 'ready'; text: string; path: string; version: number };

function loaded(current: Load, { markdown: text, path }: ProjectDocBody): Load {
  if (current.status !== 'ready') return { status: 'ready', text, path, version: 0 };
  // The same text again (the row caught up with what was already on screen) must not scroll.
  if (current.text === text) return current;
  return { status: 'ready', text, path, version: current.version + 1 };
}

/**
 * One document, full screen. Its text is read here rather than seeded, because documents run to
 * tens of kilobytes each.
 *
 * Opening it clears the Updated badge and never marks it read; the button does that, and closes
 * the viewer. The text holds still while it is being read: a new version arrives only when the
 * store's own re-read, on a return to the tab, brings the row a new `sha`.
 *
 * Mounted once per opening, so each one reads the text afresh.
 */
export function DocViewer({
  entry,
  open,
  onClose,
  onMarkRead,
  onImplement,
}: {
  entry: DocEntry;
  open: boolean;
  onClose: () => void;
  onMarkRead: () => void;
  onImplement: () => Promise<void>;
}) {
  const { doc } = entry;
  const { markSeen } = useReaderDocsActions();
  const [load, setLoad] = React.useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = React.useState(0);
  const { id, sha } = doc;

  React.useEffect(() => {
    // Still mounted while the dialog fades out, when a new version is no longer being looked at.
    if (!open) return;
    let current = true;
    markSeen(id);
    api.fetchReaderDocBody(id).then(
      (body) => {
        if (current) setLoad((previous) => loaded(previous, body));
      },
      () => {
        // A newer version that won't load leaves the one being read alone.
        if (current) setLoad((shown) => (shown.status === 'ready' ? shown : { status: 'failed' }));
      },
    );
    return () => {
      current = false;
    };
  }, [id, sha, attempt, open, markSeen]);

  const github = docGithubUrl(entry);

  return (
    <FullScreenDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={docTitle(entry)}
      closeLabel="Close document"
      actions={
        <>
          <SpecVerb
            entry={entry}
            onImplement={() => {
              onClose();
              return onImplement();
            }}
          />
          {isUnread(entry) && (
            <Button variant="outline" size="sm" onClick={onMarkRead}>
              Mark read
            </Button>
          )}
        </>
      }
    >
      {load.status === 'loading' && (
        <div className="flex h-full items-center justify-center">
          <Spinner size={20} label="Loading document" />
        </div>
      )}
      {load.status === 'failed' && (
        <EmptyState
          title="Couldn’t load this document"
          description="It may still be on its way from GitHub. Try again, or read it there."
          action={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoad({ status: 'loading' });
                  setAttempt((count) => count + 1);
                }}
              >
                Try again
              </Button>
              {github !== undefined && (
                <Button variant="ghost" size="sm" asChild>
                  <a href={github} target="_blank" rel="noreferrer">
                    Open on GitHub
                  </a>
                </Button>
              )}
            </div>
          }
        />
      )}
      {load.status === 'ready' && (
        <div className={cn('h-full', markdownWrapClass)}>
          <SpecDocument
            key={load.version}
            spec={load.text}
            path={load.path}
            heading={doc.kind === 'spec' ? 'Spec' : 'Findings'}
            fill
          />
        </div>
      )}
    </FullScreenDialog>
  );
}
