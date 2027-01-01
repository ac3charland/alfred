import { type RenderOptions, render } from '@testing-library/react';
import * as React from 'react';

import { ToastViewport } from '@/components/shell/toast-viewport';
import { makeCommsSeed } from '@/lib/comms/fixtures';
import type { HabitStats } from '@/lib/habits';
import { ActiveEditorProvider } from '@/lib/stores/active-editor-store';
import { CodeFilterProvider } from '@/lib/stores/code-filter-store';
import { CodeProvider } from '@/lib/stores/code-store';
import { CommsSettingsProvider } from '@/lib/stores/comms-settings-store';
import { CommsProvider } from '@/lib/stores/comms-store';
import { DepartingItemsProvider } from '@/lib/stores/departing-items-store';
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
import { TasksProvider } from '@/lib/stores/tasks-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import { WeeklyPlanProvider } from '@/lib/stores/weekly-plan-store';
import { WikiProvider } from '@/lib/stores/wiki-store';
import type {
  CodeStory,
  CommAccount,
  CommClassifierHealth,
  CommCorrection,
  CommMessage,
  CommPersonWithHandles,
  CommRubric,
  CommVerdict,
  Epic,
  Folder,
  Habit,
  HabitEntry,
  Item,
  Project,
  ProjectDocListItem,
  ReaderCandidate,
  ReaderHealth,
  ReaderPostListItem,
  ReaderPublicationListItem,
  WeeklyPlan,
  WeeklyPlanSummary,
  WikiPageIndexRow,
  WikiSync,
} from '@/lib/types';

/**
 * Render a component inside the alfred providers (FoldersProvider + TasksProvider +
 * ActiveEditorProvider + ExpansionProvider + CodeProvider + ToastProvider), seeded with
 * optional folders/tasks/projects/epics/stories. Components that read from the stores
 * (FolderNav, TaskRow, TaskList, CaptureBox, …) need this instead of a naked `render()`,
 * which would throw on the missing context. ToastProvider is here because the gate (TaskRow)
 * toasts the new ref on success; CodeProvider because the gate now reads the project/epic
 * lists from it (since ALF-27 the shell seeds it around the Tasks view too).
 */
interface ProviderRenderOptions extends Omit<RenderOptions, 'wrapper'> {
  folders?: Folder[];
  tasks?: Item[];
  projects?: Project[];
  epics?: Epic[];
  stories?: CodeStory[];
  /** The finished-story scopes `stories` already holds; by default, all of them. */
  finished?: readonly string[];
  /** The weekly plan archive: the picker index plus the latest plan's document. */
  weeklyPlans?: { index: WeeklyPlanSummary[]; latest: WeeklyPlan | undefined };
  /**
   * The habit definitions, their logged days, and the date the store treats as today.
   * `stats` are the server's all-history baselines; leaving them out takes the same path a
   * habit created in-session does, where the window walk is the whole truth.
   */
  habits?: {
    habits: Habit[];
    entries: HabitEntry[];
    today: string;
    stats?: Record<string, HabitStats>;
  };
  /** The Comms queue's data: the accounts, their messages, the verdicts behind them, health. */
  comms?: {
    accounts?: CommAccount[];
    messages?: CommMessage[];
    verdicts?: CommVerdict[];
    health?: CommClassifierHealth;
    /** The shell's read failed: nothing has loaded yet. */
    failed?: boolean;
  };
  /** The Comms settings data: the roster, the rubric versions (newest first), the example set. */
  commsSettings?: {
    people?: CommPersonWithHandles[];
    rubrics?: CommRubric[];
    corrections?: CommCorrection[];
  };
  /**
   * The Reader's list seed: the unarchived posts (bodies omitted) and the tick's health row.
   * Leaving `health` out is the state before the tick has ever run.
   */
  reader?: {
    posts?: ReaderPostListItem[];
    health?: ReaderHealth;
  };
  /** The specs and spike findings the Reader lists; their stories come from `stories`. */
  readerDocs?: ProjectDocListItem[];
  /** The Reader's roster seed: the publications and the off-roster senders offered beside them. */
  readerSettings?: {
    publications?: ReaderPublicationListItem[];
    candidates?: ReaderCandidate[];
  };
  /**
   * The wiki's page index and sync row, plus what the shell knows about the repo. The default —
   * no pages, no repo, not writable — is an unconfigured wiki, and it is what keeps every
   * existing test rendering exactly as before: a not-writable wiki shows no send affordance anywhere.
   */
  wiki?: {
    pages?: WikiPageIndexRow[];
    sync?: WikiSync | null;
    repo?: string | null;
    writable?: boolean;
  };
  /**
   * Whether the deployment can research a question. Defaults to false — an unconfigured
   * deployment, which offers Research nowhere — so every existing test renders exactly as before.
   */
  researchConfigured?: boolean;
  /**
   * Whether the deployment can save to Instapaper. Defaults to false — which offers Article nowhere
   * in the Inbox and draws the Reader's Send verbs disabled.
   */
  instapaperConfigured?: boolean;
}

export function renderWithProviders(
  ui: React.ReactElement,
  {
    folders = [],
    tasks = [],
    projects = [],
    epics = [],
    stories = [],
    finished = ['all'],
    weeklyPlans = { index: [], latest: undefined },
    habits = { habits: [], entries: [], today: '2026-07-28' },
    comms = {},
    commsSettings = {},
    reader = {},
    readerDocs = [],
    readerSettings = {},
    wiki = {},
    researchConfigured = false,
    instapaperConfigured = false,
    ...options
  }: ProviderRenderOptions = {},
) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <ToastProvider>
        <ResearchConfigProvider configured={researchConfigured}>
          <InstapaperConfigProvider configured={instapaperConfigured}>
            {/* Directly inside ToastProvider and outside every other store, as in the shell layout:
        the Reader overview and the Inbox menus read `writable` from it, and TasksProvider does
        too. */}
            <WikiProvider
              initialPages={wiki.pages ?? []}
              initialSync={wiki.sync ?? null}
              config={{ repo: wiki.repo ?? null, writable: wiki.writable ?? false }}
            >
              <FoldersProvider initialFolders={folders}>
                {/* Above TasksProvider, as in the shell layout — the store calls its remapId when a
          create reconciles (ALF-199). */}
                <ExpansionProvider>
                  <TasksProvider initialTasks={tasks}>
                    <ActiveEditorProvider>
                      <InboxSelectionProvider>
                        <DepartingItemsProvider>
                          <CodeProvider
                            initialProjects={projects}
                            initialEpics={epics}
                            initialStories={stories}
                            initialFinished={finished}
                          >
                            <CodeFilterProvider>
                              <FolderSortProvider>
                                <WeeklyPlanProvider
                                  initialIndex={weeklyPlans.index}
                                  initialLatest={weeklyPlans.latest}
                                >
                                  <HabitsProvider
                                    initialHabits={habits.habits}
                                    initialEntries={habits.entries}
                                    initialStats={habits.stats ?? {}}
                                    serverToday={habits.today}
                                  >
                                    <CommsProvider
                                      initialSeed={makeCommsSeed(comms)}
                                      initialFailed={comms.failed ?? false}
                                    >
                                      <CommsSettingsProvider
                                        initialPeople={commsSettings.people ?? []}
                                        initialRubrics={commsSettings.rubrics ?? []}
                                        initialCorrections={commsSettings.corrections ?? []}
                                      >
                                        <ReaderProvider
                                          initialPosts={reader.posts ?? []}
                                          initialHealth={{
                                            health: reader.health,
                                            account: undefined,
                                          }}
                                        >
                                          <ReaderSettingsProvider
                                            initialPublications={readerSettings.publications ?? []}
                                            initialCandidates={readerSettings.candidates ?? []}
                                          >
                                            <ReaderDocsProvider initialDocs={readerDocs}>
                                              {children}
                                            </ReaderDocsProvider>
                                          </ReaderSettingsProvider>
                                        </ReaderProvider>
                                      </CommsSettingsProvider>
                                    </CommsProvider>
                                  </HabitsProvider>
                                </WeeklyPlanProvider>
                              </FolderSortProvider>
                            </CodeFilterProvider>
                          </CodeProvider>
                        </DepartingItemsProvider>
                      </InboxSelectionProvider>
                    </ActiveEditorProvider>
                  </TasksProvider>
                </ExpansionProvider>
              </FoldersProvider>
            </WikiProvider>
          </InstapaperConfigProvider>
        </ResearchConfigProvider>
        {/* The toast viewport (normally mounted in AppShell) so components that fire a
            toast — e.g. the gate in TaskRow — render their message under test. */}
        <ToastViewport />
      </ToastProvider>
    );
  }
  return render(ui, { wrapper: Wrapper, ...options });
}
