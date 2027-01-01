import { render } from '@testing-library/react';
import * as React from 'react';

import { ToastViewport } from '@/components/shell/toast-viewport';
import { NO_READER_HEALTH } from '@/lib/reader/fixtures';
import { CodeProvider } from '@/lib/stores/code-store';
import { ExpansionProvider } from '@/lib/stores/expansion-store';
import { InstapaperConfigProvider } from '@/lib/stores/instapaper-config';
import { ReaderDocsProvider } from '@/lib/stores/reader-docs-store';
import { ReaderSettingsProvider } from '@/lib/stores/reader-settings-store';
import { ReaderProvider } from '@/lib/stores/reader-store';
import { ResearchConfigProvider } from '@/lib/stores/research-config';
import { TasksProvider } from '@/lib/stores/tasks-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import { WikiProvider } from '@/lib/stores/wiki-store';
import type {
  CodeSessionLink,
  CodeStory,
  Item,
  Project,
  ProjectDocListItem,
  ReaderHealthSnapshot,
  ReaderPostListItem,
  ReaderPublicationListItem,
} from '@/lib/types';

export interface RenderReaderOptions {
  /**
   * Whether this deployment can write into the wiki. Off by default, as on an unconfigured
   * deployment, so a test sees a send affordance only when it asks for one.
   */
  wikiWritable?: boolean;
  /** Whether the deployment can send to Instapaper. On by default, as in production. */
  instapaperConfigured?: boolean;
  /** The roster the shell seeds — what names an article linked to a publication. Empty by default. */
  publications?: ReaderPublicationListItem[];
  /** Whether the deployment can research a question (Retry research). Defaults to true. */
  researchConfigured?: boolean;
  /** The Tasks store's seed — what the row's Add-to-Inbox field writes into. Empty by default. */
  tasks?: Item[];
  /** The Specs & spikes list, and what its rows join to. Empty by default. */
  docs?: ProjectDocListItem[];
  stories?: CodeStory[];
  projects?: Project[];
  sessions?: CodeSessionLink[];
}

/**
 * Render a Reader component inside `ReaderProvider` + `ReaderSettingsProvider` + `ToastProvider` +
 * `WikiProvider` + `TasksProvider` (the row's Add-to-Inbox field writes through it), and
 * `CodeProvider` + `ReaderDocsProvider` for Specs & spikes. Mirrors
 * `renderWithProviders` in `lib/test-utils.tsx`, scoped to this module's own tests rather than
 * extending the shared cross-module helper for a store no other module reads. The wiki provider sits outside the Reader's and the settings provider inside it, as in
 * the shell layout.
 */
export function renderReader(
  ui: React.ReactElement,
  initialPosts: ReaderPostListItem[] = [],
  /** Nothing read yet — the state before the tick has ever run. */
  initialHealth: ReaderHealthSnapshot = NO_READER_HEALTH,
  {
    wikiWritable = false,
    instapaperConfigured = true,
    publications = [],
    researchConfigured = true,
    tasks = [],
    docs = [],
    stories = [],
    projects = [],
    sessions = [],
  }: RenderReaderOptions = {},
) {
  // Via RTL's own `wrapper` option, not inlined around `ui` directly: only that way does the
  // result's `rerender` re-wrap a new element in the same providers rather than replacing the
  // whole tree (and losing the provider state) with the bare element it's given.
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <ToastProvider>
        <ResearchConfigProvider configured={researchConfigured}>
          <InstapaperConfigProvider configured={instapaperConfigured}>
            <WikiProvider
              initialPages={[]}
              initialSync={null}
              config={{
                repo: wikiWritable ? 'ac3charland/knowledge' : null,
                writable: wikiWritable,
              }}
            >
              <ExpansionProvider>
                <TasksProvider initialTasks={tasks}>
                  <ReaderProvider initialPosts={initialPosts} initialHealth={initialHealth}>
                    <ReaderSettingsProvider
                      initialPublications={publications}
                      initialCandidates={[]}
                    >
                      <CodeProvider
                        initialProjects={projects}
                        initialEpics={[]}
                        initialStories={stories}
                        initialFinished={['all']}
                        initialSessions={sessions}
                      >
                        <ReaderDocsProvider initialDocs={docs}>{children}</ReaderDocsProvider>
                      </CodeProvider>
                    </ReaderSettingsProvider>
                  </ReaderProvider>
                </TasksProvider>
              </ExpansionProvider>
            </WikiProvider>
          </InstapaperConfigProvider>
        </ResearchConfigProvider>
        <ToastViewport />
      </ToastProvider>
    );
  }
  return render(ui, { wrapper: Wrapper });
}
