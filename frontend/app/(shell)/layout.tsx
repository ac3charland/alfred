import * as React from 'react';

import { AppShell } from '@/components/shell/app-shell';
import { TaskDndProvider } from '@/components/tasks/task-dnd-provider';
import { requireUser } from '@/lib/auth/require-user';
import { getCodeSessionLinks, getCodeStories, getEpics, getProjects } from '@/lib/data/code';
import { getCommsSeed, getCommsSettingsSeed } from '@/lib/data/comms';
import { getDigestPause } from '@/lib/data/digest-pause';
import { getFolders } from '@/lib/data/folders';
import { getHabitSeed } from '@/lib/data/habits';
import { getAllItems } from '@/lib/data/items';
import { getReaderHealthSeed, getReaderSeed } from '@/lib/data/reader';
import { getReaderDocsSeed } from '@/lib/data/reader-docs';
import { getReaderSettingsSeed } from '@/lib/data/reader-publications';
import { getLatestWeeklyPlan, getWeeklyPlanIndex } from '@/lib/data/weekly-plans';
import { getWikiSeed } from '@/lib/data/wiki';
import { todayIn } from '@/lib/habits';
import { getInstapaperConfig } from '@/lib/instapaper/config';
import { getResearchConfig } from '@/lib/research/config';
import { ActiveEditorProvider } from '@/lib/stores/active-editor-store';
import { CodeFilterProvider } from '@/lib/stores/code-filter-store';
import { CodeProvider } from '@/lib/stores/code-store';
import { CommsSettingsProvider } from '@/lib/stores/comms-settings-store';
import { CommsProvider } from '@/lib/stores/comms-store';
import { DepartingItemsProvider } from '@/lib/stores/departing-items-store';
import { DigestPauseProvider } from '@/lib/stores/digest-pause-store';
import { ExpansionProvider } from '@/lib/stores/expansion-store';
import { FolderSortProvider } from '@/lib/stores/folder-sort-store';
import { FoldersProvider } from '@/lib/stores/folders-store';
import { HabitsProvider } from '@/lib/stores/habits-store';
import { InboxSelectionProvider } from '@/lib/stores/inbox-selection-store';
import { InstapaperConfigProvider } from '@/lib/stores/instapaper-config';
import { ReaderDocsProvider } from '@/lib/stores/reader-docs-store';
import { ReaderSettingsProvider } from '@/lib/stores/reader-settings-store';
import { ReaderProvider } from '@/lib/stores/reader-store';
import { ResearchConfigProvider } from '@/lib/stores/research-config';
import { SearchProvider } from '@/lib/stores/search-store';
import { TasksProvider } from '@/lib/stores/tasks-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import { WeeklyPlanProvider } from '@/lib/stores/weekly-plan-store';
import { WikiProvider } from '@/lib/stores/wiki-store';
import { getWikiClientConfig } from '@/lib/wiki/writer/config';

/**
 * Shared shell layout (Server Component) — the single parent of every module's route group
 * (`(tasks)`, `(code)`, `(firewall)`, `(reader)` and `(wiki)`), introduced by ALF-27 so switching modules
 * is a client-side URL change with no SSR / RSC round-trip.
 *
 * It absorbs everything the two old per-module layouts duplicated:
 * - `requireUser()` — the single auth gate (middleware is defense-in-depth only). An
 *   unauthenticated visit to ANY module path redirects to /login here.
 * - Fetches every module's data in parallel and seeds every provider once, nesting the
 *   existing trees. At MVP scale (hundreds of rows) the eager fetch of the other module's
 *   data is the accepted "fetch-all, seed-once" tradeoff (see the data-flow skill); a lazy
 *   per-module client fetch is the deferred future revisit.
 *
 * Every page under here renders the shared `ModuleRouter`, so a `pushState` between modules
 * just re-derives the view from the URL — the providers never unmount, so optimistic state
 * in both modules survives a switch.
 */
export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  // Real auth gate — redirects to /login if no session. The user (its email) feeds the
  // account menu header, so keep the return rather than discarding it.
  const user = await requireUser();

  const [
    folders,
    items,
    projects,
    epics,
    stories,
    sessions,
    weeklyPlanIndex,
    latestWeeklyPlan,
    habitSeed,
    commsSeed,
    commsSettingsSeed,
    readerSeed,
    readerSettingsSeed,
    readerHealthSeed,
    readerDocs,
    wikiSeed,
    digestPause,
  ] = await Promise.all([
    getFolders(),
    getAllItems(),
    getProjects(),
    getEpics(),
    getCodeStories(),
    // The story detail's session links: slim columns only, never a prompt or a session record.
    getCodeSessionLinks(),
    getWeeklyPlanIndex(),
    getLatestWeeklyPlan(),
    // One read backs the habit definitions, the windowed entries and the all-history stats the
    // stats rail rests on — the baseline needs full history, so windowing the entry read too
    // would re-fetch rows it already returned.
    getHabitSeed(),
    // Two Comms reads, not one: the queue's data moves every few minutes and the queue store
    // polls to catch up, while the roster and the rubric change only when the owner edits them.
    getCommsSeed(),
    getCommsSettingsSeed(),
    // The reading list, without post bodies: the owner reads in Instapaper, not in the row.
    getReaderSeed(),
    // Three Reader reads for the same reason Comms takes two: the list moves on the tick's
    // clock, the roster only when the owner edits it, and health is its own surface.
    getReaderSettingsSeed(),
    getReaderHealthSeed(),
    // The specs and spike findings, without their text: a body is fetched when it is opened.
    getReaderDocsSeed(),
    // The wiki's page index, without bodies: a body is fetched when its page opens.
    getWikiSeed(),
    // The morning digest's pause, for the account menu: one row or none.
    getDigestPause(),
  ]);

  return (
    // ToastProvider is the OUTERMOST provider so all three optimistic stores
    // (Folders / Tasks / Code) sit inside it and can fire an error toast from their
    // rollback path via useToastActions (ALF-33). AppShell renders the ToastViewport.
    <ToastProvider>
      {/* ResearchConfigProvider, like WikiProvider below it, sits OUTSIDE every other store: the
      tasks store (readiness), both Classify menus and the Reader read it. Only whether research is
      configured crosses to the browser — never the fire token or the delivery key. */}
      <ResearchConfigProvider configured={getResearchConfig() !== undefined}>
        {/* InstapaperConfigProvider sits here for the same reason: the tasks store (capture and
      readiness), both Classify menus and the Reader's Send verbs read it. Again only whether the
      credentials exist crosses to the browser, never the credentials. */}
        <InstapaperConfigProvider configured={getInstapaperConfig() !== null}>
          {/* WikiProvider sits directly inside ToastProvider, OUTSIDE every other store: it depends
      on none of them, and three of them read it — ⌘P (wiki pages in global search), the Reader
      (whether ideas can be sent) and TasksProvider itself (whether a knowledge row is
      dispatchable). `config` is the repo name and a writable flag, never the token. */}
          <WikiProvider
            initialPages={wikiSeed.pages}
            initialSync={wikiSeed.sync}
            config={getWikiClientConfig()}
          >
            <FoldersProvider initialFolders={folders}>
              {/* ExpansionProvider wraps TasksProvider (rather than nesting inside it, where the other
        coordination stores sit) so the tasks store can hand it a create's temp id → saved id
        swap and keep the row's open disclosures across it — ALF-199. */}
              <ExpansionProvider>
                <TasksProvider initialTasks={items}>
                  <TaskDndProvider>
                    <ActiveEditorProvider>
                      <InboxSelectionProvider>
                        <DepartingItemsProvider>
                          <CodeProvider
                            initialProjects={projects}
                            initialEpics={epics}
                            initialStories={stories}
                            initialSessions={sessions}
                          >
                            <CodeFilterProvider>
                              <FolderSortProvider>
                                <SearchProvider>
                                  {/* Only the index + the latest document are seeded — an older week's
                            HTML is pulled on demand (see the weekly plan store). */}
                                  <WeeklyPlanProvider
                                    initialIndex={weeklyPlanIndex}
                                    initialLatest={latestWeeklyPlan}
                                  >
                                    {/* The server can't know the browser's zone, so today is seeded in
                              UTC and corrected in a mount effect (see the habits store). */}
                                    <HabitsProvider
                                      initialHabits={habitSeed.habits}
                                      initialEntries={habitSeed.entries}
                                      initialStats={habitSeed.stats}
                                      serverToday={todayIn('UTC')}
                                    >
                                      <CommsProvider
                                        initialSeed={commsSeed.seed}
                                        initialFailed={commsSeed.failed}
                                      >
                                        <CommsSettingsProvider
                                          initialPeople={commsSettingsSeed.people}
                                          initialRubrics={commsSettingsSeed.rubrics}
                                          initialCorrections={commsSettingsSeed.corrections}
                                        >
                                          <ReaderProvider
                                            initialPosts={readerSeed.posts}
                                            initialHealth={readerHealthSeed}
                                          >
                                            <ReaderSettingsProvider
                                              initialPublications={readerSettingsSeed.publications}
                                              initialCandidates={readerSettingsSeed.candidates}
                                            >
                                              {/* Inside CodeProvider: whether a spec is unread
                                              depends on its story, which it reads from there. */}
                                              <ReaderDocsProvider initialDocs={readerDocs}>
                                                <DigestPauseProvider initialPause={digestPause}>
                                                  <AppShell email={user.email ?? null}>
                                                    {children}
                                                  </AppShell>
                                                </DigestPauseProvider>
                                              </ReaderDocsProvider>
                                            </ReaderSettingsProvider>
                                          </ReaderProvider>
                                        </CommsSettingsProvider>
                                      </CommsProvider>
                                    </HabitsProvider>
                                  </WeeklyPlanProvider>
                                </SearchProvider>
                              </FolderSortProvider>
                            </CodeFilterProvider>
                          </CodeProvider>
                        </DepartingItemsProvider>
                      </InboxSelectionProvider>
                    </ActiveEditorProvider>
                  </TaskDndProvider>
                </TasksProvider>
              </ExpansionProvider>
            </FoldersProvider>
          </WikiProvider>
        </InstapaperConfigProvider>
      </ResearchConfigProvider>
    </ToastProvider>
  );
}
