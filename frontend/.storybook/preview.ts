import type { Preview } from '@storybook/nextjs';
import React from 'react';

import '../app/globals.css';
import { makeCommsSeed } from '../lib/comms/fixtures';
import { ActiveEditorProvider } from '../lib/stores/active-editor-store';
import { CodeFilterProvider } from '../lib/stores/code-filter-store';
import { CommsSettingsProvider } from '../lib/stores/comms-settings-store';
import { CommsProvider } from '../lib/stores/comms-store';
import { DepartingItemsProvider } from '../lib/stores/departing-items-store';
import { ExpansionProvider } from '../lib/stores/expansion-store';
import { FoldersProvider } from '../lib/stores/folders-store';
import { HabitsProvider } from '../lib/stores/habits-store';
import { InboxSelectionProvider } from '../lib/stores/inbox-selection-store';
import { InstapaperConfigProvider } from '../lib/stores/instapaper-config';
import { ResearchConfigProvider } from '../lib/stores/research-config';
import { TasksProvider } from '../lib/stores/tasks-store';
import { ToastProvider } from '../lib/stores/toast-store';
import { WeeklyPlanProvider } from '../lib/stores/weekly-plan-store';
import { WikiProvider } from '../lib/stores/wiki-store';
import type {
  CommAccount,
  CommClassifierHealth,
  CommCorrection,
  CommMessage,
  CommPersonWithHandles,
  CommRubric,
  CommVerdict,
  Folder,
  Habit,
  HabitEntry,
  Item,
  WeeklyPlan,
  WeeklyPlanSummary,
  WikiPageIndexRow,
  WikiSync,
} from '../lib/types';

/** Per-story seeds for the data providers, set via `parameters.store`. */
interface StoreSeed {
  folders?: Folder[];
  tasks?: Item[];
  /** The weekly plan archive: the picker index plus the latest plan's document. */
  weeklyPlans?: { index: WeeklyPlanSummary[]; latest?: WeeklyPlan };
  /** The habit definitions, their logged days, and the date the store treats as today. */
  habits?: { habits?: Habit[]; entries?: HabitEntry[]; today?: string };
  /** The Comms queue's data: the accounts, their messages, the verdicts behind them, health. */
  comms?: {
    accounts?: CommAccount[];
    messages?: CommMessage[];
    verdicts?: CommVerdict[];
    health?: CommClassifierHealth;
  };
  /** The Comms settings data: the roster, the rubric versions (newest first), the example set. */
  commsSettings?: {
    people?: CommPersonWithHandles[];
    rubrics?: CommRubric[];
    corrections?: CommCorrection[];
  };
  /**
   * The wiki's page index and what the shell knows about the repo. Defaults to no pages, no
   * repo, not writable — so a story shows a send affordance only when it opts in with
   * `writable: true`.
   */
  wiki?: {
    pages?: WikiPageIndexRow[];
    sync?: WikiSync | null;
    repo?: string | null;
    writable?: boolean;
  };
  /**
   * Whether the deployment can research a question. Defaults to false, so a story shows Research
   * only when it opts in.
   */
  researchConfigured?: boolean;
  /**
   * Whether the deployment can save to Instapaper. Defaults to false, so a story shows Article and
   * the Reader's live Send verbs only when it opts in.
   */
  instapaperConfigured?: boolean;
}

const preview: Preview = {
  decorators: [
    (Story, context) => {
      const seed = (context.parameters as { store?: StoreSeed }).store ?? {};
      // Every story renders inside the data providers so components that read the
      // stores (FolderNav, TaskRow, TaskList, CaptureBox) work without boilerplate.
      // ToastProvider is included because TaskRow fires a toast from the gate.
      return React.createElement(
        ToastProvider,
        null,
        // The config providers directly inside ToastProvider, outside every other store, as in
        // the shell layout — the Reader and Inbox components read them.
        React.createElement(
          ResearchConfigProvider,
          { configured: seed.researchConfigured ?? false },
          React.createElement(
            InstapaperConfigProvider,
            { configured: seed.instapaperConfigured ?? false },
            React.createElement(
              WikiProvider,
              {
                initialPages: seed.wiki?.pages ?? [],
                initialSync: seed.wiki?.sync ?? null,
                config: { repo: seed.wiki?.repo ?? null, writable: seed.wiki?.writable ?? false },
              },
              React.createElement(
                FoldersProvider,
                { initialFolders: seed.folders ?? [] },
                // ExpansionProvider wraps TasksProvider, as in the shell layout: the store calls its
                // remapId when a create reconciles (ALF-199).
                React.createElement(
                  ExpansionProvider,
                  null,
                  React.createElement(
                    TasksProvider,
                    { initialTasks: seed.tasks ?? [] },
                    React.createElement(
                      ActiveEditorProvider,
                      null,
                      React.createElement(
                        InboxSelectionProvider,
                        null,
                        React.createElement(
                          DepartingItemsProvider,
                          null,
                          // CodeFilterProvider mirrors the shell layout: a server-data-free coordination
                          // store the Backlog/board views read for their persisted status filter.
                          React.createElement(
                            CodeFilterProvider,
                            null,
                            React.createElement(
                              WeeklyPlanProvider,
                              {
                                initialIndex: seed.weeklyPlans?.index ?? [],
                                initialLatest: seed.weeklyPlans?.latest,
                              },
                              React.createElement(
                                HabitsProvider,
                                {
                                  initialHabits: seed.habits?.habits ?? [],
                                  initialEntries: seed.habits?.entries ?? [],
                                  // A fixed date, so a grid baseline doesn't move with the calendar.
                                  serverToday: seed.habits?.today ?? '2026-07-30',
                                },
                                React.createElement(
                                  CommsProvider,
                                  {
                                    initialSeed: makeCommsSeed(seed.comms),
                                  },
                                  React.createElement(
                                    CommsSettingsProvider,
                                    {
                                      initialPeople: seed.commsSettings?.people ?? [],
                                      initialRubrics: seed.commsSettings?.rubrics ?? [],
                                      initialCorrections: seed.commsSettings?.corrections ?? [],
                                    },
                                    React.createElement(
                                      'div',
                                      {
                                        className:
                                          'dark min-h-screen bg-background text-foreground p-8',
                                      },
                                      React.createElement(Story),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /date$/i,
      },
    },
    nextjs: {
      appDirectory: true,
    },
  },
};

export default preview;
