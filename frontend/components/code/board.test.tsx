import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { CodeFilterProvider } from '@/lib/stores/code-filter-store';
import { CodeProvider } from '@/lib/stores/code-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { CodeItem, CodeStory, Epic, Project } from '@/lib/types';

import { Board } from './board';

// The board now mounts the detail modal, which statically imports react-markdown (pure ESM,
// not transformed by jest). Mock the seam so the module loads. (See story-detail-modal.test.)
jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children?: string }) => <div data-testid="markdown">{children}</div>,
}));
jest.mock('remark-gfm', () => ({ __esModule: true, default: () => {} }));

// The board reads a `?story=<ref>` deep-link via useSearchParams; drive it from a test variable.
let mockStoryParam: string | null = null;
jest.mock('next/navigation', () => ({
  useSearchParams: () =>
    new URLSearchParams(mockStoryParam === null ? '' : `story=${mockStoryParam}`),
}));

// The epic-header archive/notes controls go through the store's updateEpic → api-client.
jest.mock('@/lib/api-client');
const mockUpdateEpic = jest.mocked(api.updateEpic);
const mockUpdateProject = jest.mocked(api.updateProject);
const mockCreateCodeStory = jest.mocked(api.createCodeStory);
const mockCreateEpic = jest.mocked(api.createEpic);

// Capture the realtime UPDATE handler the CodeProvider subscribes, so a test can emit a
// simulated `code_items` change and assert the card moves swimlanes with no user interaction.
// The provider subscribes an `epics` channel too, so key the capture on the filter's table —
// capturing whichever handler registered last would silently hand back the wrong one.
let mockRealtimeHandler: ((payload: { new: CodeItem }) => void) | undefined;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = {
      on: (_event: string, filter: { table?: string }, handler: (payload: never) => void) => {
        if (filter.table === 'code_items') {
          mockRealtimeHandler = handler as (payload: { new: CodeItem }) => void;
        }
        return channel;
      },
      subscribe: () => channel,
    };
    return {
      realtime: { setAuth: () => Promise.resolve() },
      channel: () => channel,
      removeChannel: () => Promise.resolve('ok'),
    };
  },
}));

beforeEach(() => {
  mockRealtimeHandler = undefined;
  mockStoryParam = null;
});

/** A saved `code_items` sidecar row (the realtime UPDATE payload shape). */
function makeSidecar(overrides: Partial<CodeItem> = {}): CodeItem {
  return {
    item_id: 'i1',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: 'ALF-i1',
    factory_state: 'needs_refinement',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    done_at: null,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    priority: 1,
    priority_rev: 0,
    ...overrides,
  };
}

const PROJECT: Project = {
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 9,
  created_at: '2025-01-01T00:00:00Z',
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
};

/** A second-created project — so its creation-slot colour is amber, not blue. */
const SECOND: Project = { ...PROJECT, id: 'p2', name: 'Sapling', key: 'SAP' };

/** The project with a description — the "already has text" state of the board header line. */
const DESCRIBED_PROJECT: Project = { ...PROJECT, description: 'My capture-first task system.' };

function makeEpic(id: string, overrides: Partial<Epic> = {}): Epic {
  return {
    id,
    project_id: 'p1',
    name: `Epic ${id}`,
    notes: null,
    ref_number: 1,
    ref: `ALF-${id}`,
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeStory(itemId: string, epicId: string, overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: epicId,
    ref_number: 1,
    ref: `ALF-${itemId}`,
    factory_state: 'needs_refinement',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    code_created_at: '2025-01-01T00:00:00Z',
    code_updated_at: '2025-01-01T00:00:00Z',
    title: `Story ${itemId}`,
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: `Epic ${epicId}`,
    epic_ref: `ALF-${epicId}`,
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

/** The description line's two faces: the placeholder that advertises it, and the open editor. */
const descriptionPlaceholder = () =>
  screen.getByRole('button', { name: 'Add project description…' });
const descriptionEditor = () => screen.getByRole('textbox', { name: 'Edit project description' });
/** The cloud environment line's open editor (ALF-279). */
const environmentEditor = () => screen.getByRole('textbox', { name: 'Edit cloud environment' });

/** Open the board toolbar's mobile ⋯ filter menu. */
async function openFilterMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Board filters' }));
  return screen.findByRole('menu');
}

/**
 * Dismiss the ⋯ menu (and any open submenu) before asserting on the board. The menu is modal, so
 * while it's open Radix `aria-hidden`s the rest of the tree and every role-based query behind it
 * comes back empty — a closed menu is the only honest place to assert the board's state from.
 */
async function closeFilterMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('[Escape][Escape]');
  await waitFor(() => {
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
}

function renderBoard(seed: {
  projects?: Project[];
  epics?: Epic[];
  stories?: CodeStory[];
  projectId?: string;
  finished?: string[];
}) {
  return render(
    <ToastProvider>
      <CodeProvider
        initialProjects={seed.projects ?? [PROJECT]}
        initialEpics={seed.epics ?? []}
        initialStories={seed.stories ?? []}
        initialFinished={seed.finished ?? ['all']}
      >
        <CodeFilterProvider>
          <Board projectId={seed.projectId ?? 'p1'} />
        </CodeFilterProvider>
      </CodeProvider>
    </ToastProvider>,
  );
}

/** The second project's board (`p2`) holding one in-development story, `SAP-1`. */
function renderSecondBoard(second: Project = SECOND) {
  renderBoard({
    projects: [PROJECT, second],
    projectId: 'p2',
    epics: [makeEpic('e1', { project_id: 'p2' })],
    stories: [
      makeStory('i1', 'e1', {
        project_id: 'p2',
        ref: 'SAP-1',
        factory_state: 'in_development',
      }),
    ],
  });
}

describe('Board', () => {
  it('shows the project name and key in the header', () => {
    renderBoard({ epics: [makeEpic('e1')] });

    expect(screen.getByRole('heading', { name: 'Alfred' })).toBeInTheDocument();
    expect(screen.getByText('ALF')).toBeInTheDocument();
  });

  it('renders a not-found message for an unknown project id', () => {
    renderBoard({ projectId: 'nope' });

    expect(screen.getByText(/could not be found/i)).toBeInTheDocument();
  });

  it('shows an empty state when the project has no epics', () => {
    renderBoard({ epics: [] });

    expect(screen.getByText(/no epics yet/i)).toBeInTheDocument();
  });

  it('renders an epic header with its name and ref', () => {
    renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing', ref: 'ALF-3' })] });

    expect(screen.getByRole('button', { name: /^plumbing/i })).toBeInTheDocument();
    expect(screen.getByText('ALF-3')).toBeInTheDocument();
  });

  it('renders the happy-path swimlanes, in order, for an expanded epic', () => {
    renderBoard({ epics: [makeEpic('e1')] });

    const labels = [
      'Needs Refinement',
      'In Refinement',
      'Ready for Dev',
      'In Development',
      'Agent Review',
      'Ready for Review',
      'Done',
    ];
    const lanes = screen
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-label') ?? '')
      .filter((name) => labels.includes(name));
    expect(lanes).toEqual(labels);
  });

  it('places a story card (ref + title) in the swimlane matching its state', () => {
    renderBoard({
      epics: [makeEpic('e1')],
      stories: [makeStory('i1', 'e1', { ref: 'ALF-7', factory_state: 'in_development' })],
    });

    const lane = screen.getByRole('region', { name: 'In Development' });
    expect(within(lane).getByText('ALF-7')).toBeInTheDocument();
    expect(within(lane).getByText('Story i1')).toBeInTheDocument();

    // It is NOT in the Needs Refinement lane.
    const other = screen.getByRole('region', { name: 'Needs Refinement' });
    expect(within(other).queryByText('ALF-7')).not.toBeInTheDocument();
  });

  it('collapses and re-expands an epic via its header toggle', async () => {
    const user = userEvent.setup();
    renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

    const header = screen.getByRole('button', { name: /^plumbing/i });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Needs Refinement' })).toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Needs Refinement' })).not.toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Needs Refinement' })).toBeInTheDocument();
  });

  it('tracks collapsed state per epic (collapsing one leaves the other open)', async () => {
    const user = userEvent.setup();
    renderBoard({ epics: [makeEpic('e1', { name: 'Alpha' }), makeEpic('e2', { name: 'Beta' })] });

    await user.click(screen.getByRole('button', { name: /^alpha/i }));

    expect(screen.getByRole('button', { name: /^alpha/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // Beta stays open and still shows its swimlanes.
    expect(screen.getByRole('button', { name: /^beta/i })).toHaveAttribute('aria-expanded', 'true');
    // Beta's lanes are still present (one region per state per open epic).
    expect(screen.getAllByRole('region', { name: 'Needs Refinement' })).toHaveLength(1);
  });

  it('hides archived epics by default and reveals them with Show archived', async () => {
    const user = userEvent.setup();
    renderBoard({
      epics: [
        makeEpic('e1', { name: 'Active epic' }),
        makeEpic('e2', { name: 'Old epic', archived_at: '2025-02-01T00:00:00Z' }),
      ],
    });

    expect(screen.queryByRole('button', { name: /^old epic/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /show archived/i }));

    expect(screen.getByRole('button', { name: /^old epic/i })).toBeInTheDocument();
  });

  it('does not offer Show archived when no epic is archived', () => {
    renderBoard({ epics: [makeEpic('e1')] });

    expect(screen.queryByRole('button', { name: /show archived/i })).not.toBeInTheDocument();
  });

  // ALF-136: the Show-blocked toggle is gone; blocked work is always on the board.
  it('offers no Show blocked toggle', () => {
    renderBoard({ epics: [makeEpic('e1')] });

    expect(screen.queryByRole('button', { name: /show blocked/i })).not.toBeInTheDocument();
  });

  it('shows a blocked story with no toggling, in the lane it was blocked from', () => {
    renderBoard({
      epics: [makeEpic('e1')],
      stories: [
        makeStory('i1', 'e1', {
          ref: 'ALF-blocked',
          factory_state: 'blocked',
          blocked_from: 'in_development',
        }),
      ],
    });

    // Visible immediately, carrying its Blocked treatment, inside the In Development swimlane.
    const lane = screen.getByRole('region', { name: 'In Development' });
    expect(within(lane).getByText('ALF-blocked')).toBeInTheDocument();
    expect(within(lane).getByText('Blocked')).toBeInTheDocument();
    // Blocked still never gets a swimlane of its own.
    expect(screen.queryByRole('region', { name: /^blocked$/i })).not.toBeInTheDocument();
  });

  it('badges the epic header with the number of blocked stories', () => {
    renderBoard({
      epics: [makeEpic('e1')],
      stories: [
        makeStory('i1', 'e1', { ref: 'ALF-b1', factory_state: 'blocked', blocked_from: 'done' }),
        makeStory('i2', 'e1', {
          ref: 'ALF-b2',
          factory_state: 'blocked',
          blocked_from: 'in_development',
        }),
      ],
    });

    expect(screen.getByText('2 blocked')).toBeInTheDocument();
  });

  it('hides abandoned stories until Show abandoned is toggled on', async () => {
    const user = userEvent.setup();
    renderBoard({
      epics: [makeEpic('e1')],
      stories: [makeStory('i1', 'e1', { ref: 'ALF-gone', factory_state: 'abandoned' })],
    });

    expect(screen.queryByText('ALF-gone')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /show abandoned/i }));

    expect(screen.getByText('ALF-gone')).toBeInTheDocument();
    // The card keeps its Abandoned pill, under the bucket's "Abandoned" heading.
    expect(screen.getByRole('heading', { name: 'Abandoned' })).toBeInTheDocument();
    expect(screen.getAllByText('Abandoned')).toHaveLength(2);
    // Abandoned is a bucket, never a swimlane.
    expect(screen.queryByRole('region', { name: /^abandoned$/i })).not.toBeInTheDocument();
  });

  describe('the status filter', () => {
    it('renders a Filter by status control', () => {
      renderBoard({ epics: [makeEpic('e1')] });

      expect(screen.getByRole('button', { name: /filter by status/i })).toBeInTheDocument();
    });

    it('shows every swimlane and no count at the default (all statuses shown)', () => {
      renderBoard({ epics: [makeEpic('e1')] });

      // The resting default matches the pre-filter board, so the trigger carries no count.
      expect(screen.getByRole('button', { name: 'Filter by status' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Needs Refinement' })).toBeInTheDocument();
    });

    it('hides a swimlane column across every epic when its status is unchecked', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1'), makeEpic('e2')] });

      // Both epics show every lane by default.
      expect(screen.getAllByRole('region', { name: 'Needs Refinement' })).toHaveLength(2);

      // Uncheck "Needs Refinement" (the 1st happy-path option). Radix portals set
      // pointer-events:none on the body, so drive the menu by keyboard (see backlog.test.tsx).
      await user.click(screen.getByRole('button', { name: /filter by status/i }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');
      await user.keyboard('[Escape]');

      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Needs Refinement' })).not.toBeInTheDocument();
      });
      // The remaining lanes stay on both epics; only the unchecked column is gone.
      expect(screen.getAllByRole('region', { name: 'In Development' })).toHaveLength(2);
    });

    it('surfaces a count on the trigger once a status is unchecked', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });
      expect(screen.getByRole('button', { name: 'Filter by status' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /filter by status/i }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');
      await user.keyboard('[Escape]');

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /filter by status \(\d+\)/i }),
        ).toBeInTheDocument();
      });
    });

    it('hides a blocked card along with the lane it was blocked from', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [
          makeStory('i1', 'e1', {
            ref: 'ALF-blocked',
            factory_state: 'blocked',
            blocked_from: 'needs_refinement',
          }),
        ],
      });

      expect(screen.getByText('ALF-blocked')).toBeInTheDocument();

      // A blocked card now lives IN a lane (ALF-136), so unchecking that lane takes it with it —
      // the opposite of the old off-track bucket, which the column filter never touched.
      await user.click(screen.getByRole('button', { name: /filter by status/i }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');
      await user.keyboard('[Escape]');

      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Needs Refinement' })).not.toBeInTheDocument();
      });
      expect(screen.queryByText('ALF-blocked')).not.toBeInTheDocument();
    });

    it('leaves the abandoned bucket unaffected by the column filter', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-gone', factory_state: 'abandoned' })],
      });

      await user.click(screen.getByRole('button', { name: /show abandoned/i }));
      expect(screen.getByText('ALF-gone')).toBeInTheDocument();

      // Abandoned is never a lane, so no column can filter it away.
      await user.click(screen.getByRole('button', { name: /filter by status/i }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');
      await user.keyboard('[Escape]');

      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Needs Refinement' })).not.toBeInTheDocument();
      });
      expect(screen.getByText('ALF-gone')).toBeInTheDocument();
    });
  });

  // Below `md` the three view filters fold into a single ⋯ menu (ALF-134). The desktop controls
  // stay in the DOM under jsdom (media queries don't apply), so these drive the menu copies and
  // assert the board itself reacts — the wiring, not just the toolbar's own callbacks.
  describe('the mobile ⋯ filter menu', () => {
    it('reveals abandoned stories from the menu', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-gone', factory_state: 'abandoned' })],
      });

      expect(screen.queryByText('ALF-gone')).not.toBeInTheDocument();

      const menu = await openFilterMenu(user);
      await user.click(within(menu).getByRole('menuitemcheckbox', { name: /show abandoned/i }));
      await closeFilterMenu(user);

      expect(screen.getByText('ALF-gone')).toBeInTheDocument();
    });

    it('reveals archived epics from the menu', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [
          makeEpic('e1', { name: 'Active epic' }),
          makeEpic('e2', { name: 'Old epic', archived_at: '2025-02-01T00:00:00Z' }),
        ],
      });

      expect(screen.queryByRole('button', { name: /^old epic/i })).not.toBeInTheDocument();

      const menu = await openFilterMenu(user);
      await user.click(within(menu).getByRole('menuitemcheckbox', { name: /show archived/i }));
      await closeFilterMenu(user);

      expect(screen.getByRole('button', { name: /^old epic/i })).toBeInTheDocument();
    });

    it('hides a swimlane from the menu’s status submenu', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      expect(screen.getByRole('region', { name: 'Needs Refinement' })).toBeInTheDocument();

      await openFilterMenu(user);
      // Keyboard-driven (Radix portals set pointer-events:none on the body): ↓ lands on the
      // submenu trigger, → opens it onto its first option, ↵ unchecks it.
      await user.keyboard('[ArrowDown][ArrowRight][Enter]');
      await closeFilterMenu(user);

      expect(screen.queryByRole('region', { name: 'Needs Refinement' })).not.toBeInTheDocument();
      // The remaining lanes are untouched.
      expect(screen.getByRole('region', { name: 'In Development' })).toBeInTheDocument();
    });
  });

  describe('the detail modal', () => {
    it('opens the modal for the clicked story card', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-7', title: 'Open me' })],
      });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /open ALF-7/i }));

      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('ALF-7')).toBeInTheDocument();
      expect(dialog.getByText('Open me')).toBeInTheDocument();
    });

    it('opens the modal for a story named by the ?story= deep-link param', () => {
      mockStoryParam = 'ALF-7';
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-7', title: 'Deep linked' })],
      });

      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('ALF-7')).toBeInTheDocument();
      expect(dialog.getByText('Deep linked')).toBeInTheDocument();
    });

    it('ignores a ?story= ref that is not in this project', () => {
      mockStoryParam = 'ALF-999';
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-7' })],
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('clears the ?story= param when the deep-linked modal is closed', async () => {
      const user = userEvent.setup();
      mockStoryParam = 'ALF-7';
      const replaceState = jest.spyOn(globalThis.history, 'replaceState');
      renderBoard({
        projectId: 'p1',
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-7', title: 'Deep linked' })],
      });

      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(replaceState).toHaveBeenCalledWith(null, '', '/code/p1');
      replaceState.mockRestore();
    });
  });

  describe('Collapse all / Open all button', () => {
    it('shows "Collapse all" when at least one epic is expanded', () => {
      renderBoard({ epics: [makeEpic('e1'), makeEpic('e2')] });

      expect(screen.getByRole('button', { name: /collapse all/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /open all/i })).not.toBeInTheDocument();
    });

    it('collapses all visible epics when "Collapse all" is clicked', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1', { name: 'Alpha' }), makeEpic('e2', { name: 'Beta' })],
      });

      await user.click(screen.getByRole('button', { name: /collapse all/i }));

      expect(screen.getByRole('button', { name: /^alpha/i })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(screen.getByRole('button', { name: /^beta/i })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    it('switches to "Open all" once all visible epics are collapsed', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: /collapse all/i }));

      expect(screen.getByRole('button', { name: /open all/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /collapse all/i })).not.toBeInTheDocument();
    });

    it('expands all visible epics when "Open all" is clicked', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1', { name: 'Alpha' }), makeEpic('e2', { name: 'Beta' })],
      });

      await user.click(screen.getByRole('button', { name: /collapse all/i }));
      await user.click(screen.getByRole('button', { name: /open all/i }));

      expect(screen.getByRole('button', { name: /^alpha/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(screen.getByRole('button', { name: /^beta/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });

    it('is not shown when there are no epics', () => {
      renderBoard({ epics: [] });

      expect(screen.queryByRole('button', { name: /collapse all/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /open all/i })).not.toBeInTheDocument();
    });

    it('does not collapse hidden archived epics when show archived is off', async () => {
      const user = userEvent.setup();
      renderBoard({
        epics: [
          makeEpic('e1', { name: 'Active' }),
          makeEpic('e2', { name: 'Old', archived_at: '2025-02-01T00:00:00Z' }),
        ],
      });

      await user.click(screen.getByRole('button', { name: /collapse all/i }));

      // Reveal the archived epic — it was not in the visible set, so it starts expanded.
      await user.click(screen.getByRole('button', { name: /show archived/i }));
      expect(screen.getByRole('button', { name: /^old/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  });

  describe('the project colour', () => {
    it('glows the title in the creation-slot colour when there is no pick', () => {
      renderBoard({ projects: [PROJECT, SECOND], projectId: 'p2' });

      // Second-created project → the palette's second colour.
      const title = screen.getByRole('heading', { name: 'Sapling' });
      expect(title).toHaveClass('text-accent-amber', 'title-glow-amber');
      expect(title).not.toHaveClass('text-foreground');
    });

    it("glows the title in the owner's pick", () => {
      renderBoard({ projects: [PROJECT, { ...SECOND, color: 'teal' }], projectId: 'p2' });

      expect(screen.getByRole('heading', { name: 'Sapling' })).toHaveClass(
        'text-accent-teal',
        'title-glow-teal',
      );
    });

    it('falls back to the slot colour for a stored value outside the palette', () => {
      renderBoard({ projects: [PROJECT, { ...SECOND, color: 'violet' }], projectId: 'p2' });

      expect(screen.getByRole('heading', { name: 'Sapling' })).toHaveClass('text-accent-amber');
      expect(
        screen.getByRole('button', { name: 'Project color: Amber (automatic)' }),
      ).toBeInTheDocument();
    });

    it('recolours the title at once on a pick and saves it through the store', async () => {
      mockUpdateProject.mockReturnValue(new Promise<Project>(() => {}));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'Project color: Blue (automatic)' }));
      await user.click(await screen.findByRole('button', { name: 'Green' }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', { color: 'green' });
      expect(screen.getByRole('heading', { name: 'Alfred' })).toHaveClass('text-accent-green');
      expect(screen.getByRole('button', { name: 'Project color: Green' })).toBeInTheDocument();
    });

    it('rolls the colour back when the save fails', async () => {
      mockUpdateProject.mockRejectedValue(new Error('patch failed'));
      const user = userEvent.setup();
      renderBoard({ projects: [{ ...PROJECT, color: 'red' }], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'Project color: Red' }));
      await user.click(await screen.findByRole('button', { name: 'Automatic (blue)' }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', { color: null });
      // The failure's toast is the store's to show (covered in code-store.test).
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Alfred' })).toHaveClass('text-accent-red');
      });
      expect(screen.getByRole('button', { name: 'Project color: Red' })).toBeInTheDocument();
    });

    describe('on the story cards', () => {
      it("tints each card's ref in the project's creation-slot colour when there is no pick", () => {
        renderSecondBoard();

        const ref = within(screen.getByRole('region', { name: 'In Development' })).getByText(
          'SAP-1',
        );
        expect(ref).toHaveClass('text-accent-amber');
        expect(ref).not.toHaveClass('text-accent-teal');
      });

      it("tints each card's ref in the owner's pick", () => {
        renderSecondBoard({ ...SECOND, color: 'green' });

        expect(screen.getByText('SAP-1')).toHaveClass('text-accent-green');
      });

      it('tints the refs of abandoned cards too', async () => {
        const user = userEvent.setup();
        renderBoard({
          projects: [PROJECT, SECOND],
          projectId: 'p2',
          epics: [makeEpic('e1', { project_id: 'p2' })],
          stories: [
            makeStory('i1', 'e1', {
              project_id: 'p2',
              ref: 'SAP-9',
              factory_state: 'abandoned',
            }),
          ],
        });

        await user.click(screen.getByRole('button', { name: /show abandoned/i }));

        expect(screen.getByText('SAP-9')).toHaveClass('text-accent-amber');
      });

      it('gives the modal it opens the same colour as the card it opened from', async () => {
        const user = userEvent.setup();
        renderSecondBoard();

        await user.click(screen.getByRole('button', { name: /^open sap-1/i }));

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('SAP-1')).toHaveClass('text-accent-amber');
      });

      it('recolours the refs at once when a new colour is picked', async () => {
        mockUpdateProject.mockReturnValue(new Promise<Project>(() => {}));
        const user = userEvent.setup();
        renderBoard({
          epics: [makeEpic('e1')],
          stories: [makeStory('i1', 'e1', { ref: 'ALF-7', factory_state: 'in_development' })],
        });
        expect(screen.getByText('ALF-7')).toHaveClass('text-accent-blue');

        await user.click(screen.getByRole('button', { name: 'Project color: Blue (automatic)' }));
        await user.click(await screen.findByRole('button', { name: 'Red' }));

        expect(screen.getByText('ALF-7')).toHaveClass('text-accent-red');
        expect(screen.getByText('ALF-7')).not.toHaveClass('text-accent-blue');
      });
    });

    it('renders no title and no colour button for an unknown project', () => {
      renderBoard({ projectId: 'nope' });

      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^project color/i })).not.toBeInTheDocument();
    });
  });

  describe('the cloud environment line', () => {
    it('labels the line and invites setting one when the project names none', () => {
      renderBoard({ epics: [makeEpic('e1')] });

      expect(screen.getByText('Cloud environment')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Set cloud environment…' })).toBeInTheDocument();
    });

    it('shows the environment the project names', () => {
      renderBoard({
        projects: [{ ...PROJECT, cloud_environment: 'RealPlay' }],
        epics: [makeEpic('e1')],
      });

      expect(screen.getByRole('button', { name: 'RealPlay' })).toBeInTheDocument();
    });

    it('saves the trimmed environment through the store', async () => {
      mockUpdateProject.mockResolvedValue({ ...PROJECT, cloud_environment: 'alfred' });
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'Set cloud environment…' }));
      await user.type(environmentEditor(), '  alfred  ');
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', { cloud_environment: 'alfred' });
      expect(await screen.findByRole('button', { name: 'alfred' })).toBeInTheDocument();
    });

    it('clears the environment to null when emptied', async () => {
      mockUpdateProject.mockResolvedValue(PROJECT);
      const user = userEvent.setup();
      renderBoard({
        projects: [{ ...PROJECT, cloud_environment: 'alfred' }],
        epics: [makeEpic('e1')],
      });

      await user.click(screen.getByRole('button', { name: 'alfred' }));
      await user.clear(environmentEditor());
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', { cloud_environment: null });
    });
  });

  describe('the project description line', () => {
    it('shows the placeholder when the project has no description', () => {
      renderBoard({ epics: [makeEpic('e1')] });

      expect(descriptionPlaceholder()).toBeInTheDocument();
    });

    it('shows the placeholder when the description is an empty string, not just null', () => {
      renderBoard({ projects: [{ ...PROJECT, description: '' }], epics: [makeEpic('e1')] });

      expect(descriptionPlaceholder()).toBeInTheDocument();
    });

    it('shows the description when the project has one', () => {
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      expect(
        screen.getByRole('button', { name: 'My capture-first task system.' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('Add project description…')).not.toBeInTheDocument();
    });

    it('opens the editor in place, seeded with the current description', async () => {
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));

      expect(descriptionEditor()).toHaveValue('My capture-first task system.');
    });

    it('saves the trimmed description through the store', async () => {
      mockUpdateProject.mockResolvedValue(DESCRIBED_PROJECT);
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      await user.click(descriptionPlaceholder());
      await user.type(descriptionEditor(), '  My capture-first task system.  ');
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', {
        description: 'My capture-first task system.',
      });
      expect(
        await screen.findByRole('button', { name: 'My capture-first task system.' }),
      ).toBeInTheDocument();
    });

    it('stores null — not an empty string — when the description is emptied', async () => {
      mockUpdateProject.mockResolvedValue(PROJECT);
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));
      await user.clear(descriptionEditor());
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateProject).toHaveBeenCalledWith('p1', { description: null });
      expect(await screen.findByRole('button', { name: 'Add project description…' })).toBeVisible();
    });

    it('issues no request when the description is saved unchanged', async () => {
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateProject).not.toHaveBeenCalled();
    });

    it('restores the display on Cancel without writing', async () => {
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));
      await user.type(descriptionEditor(), ' and more');
      await user.click(screen.getByRole('button', { name: /^cancel$/i }));

      expect(mockUpdateProject).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'My capture-first task system.' }),
      ).toBeInTheDocument();
    });

    it('restores the display on Escape without writing', async () => {
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));
      await user.type(descriptionEditor(), ' and more{Escape}');

      expect(mockUpdateProject).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'My capture-first task system.' }),
      ).toBeInTheDocument();
    });

    it('restores the previous description when the save fails', async () => {
      mockUpdateProject.mockRejectedValue(new Error('network'));
      const user = userEvent.setup();
      renderBoard({ projects: [DESCRIBED_PROJECT], epics: [makeEpic('e1')] });

      await user.click(screen.getByRole('button', { name: 'My capture-first task system.' }));
      await user.clear(descriptionEditor());
      await user.type(descriptionEditor(), 'Replaced');
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(
        await screen.findByRole('button', { name: 'My capture-first task system.' }),
      ).toBeInTheDocument();
    });

    it('caps the editor at the 500 characters the API and the DB accept', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      await user.click(descriptionPlaceholder());

      expect(descriptionEditor()).toHaveAttribute('maxLength', '500');
    });

    it('adds no button or menu entry to the board header — the line is the only way in', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')] });

      // The toolbar row keeps exactly its own controls: the description line sits on its own row
      // beneath, and adds nothing here.
      const createEpic = screen.getByRole('button', { name: 'Create epic' });
      const toolbarRow = createEpic.parentElement ?? createEpic;
      expect(
        within(toolbarRow)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label') ?? button.textContent),
      ).toStrictEqual([
        'Create epic',
        'Project color: Blue (automatic)',
        'Collapse all',
        'Filter by status',
        'Show abandoned',
        'Board filters',
      ]);
      expect(within(toolbarRow).queryByText('Add project description…')).not.toBeInTheDocument();

      // And the ⋯ menu still holds exactly what it holds today.
      await user.click(within(toolbarRow).getByRole('button', { name: 'Board filters' }));
      const menu = await screen.findByRole('menu');
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toStrictEqual(['Filter by status']);
      expect(
        within(menu)
          .getAllByRole('menuitemcheckbox')
          .map((item) => item.textContent),
      ).toStrictEqual(['Show abandoned']);
    });
  });

  describe('the epic header controls', () => {
    it('edits the epic notes via updateEpic', async () => {
      mockUpdateEpic.mockResolvedValue(makeEpic('e1', { notes: 'New notes' }));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      await user.click(screen.getByRole('button', { name: /add epic notes/i }));
      await user.type(screen.getByRole('textbox', { name: /edit epic notes/i }), 'New notes');
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateEpic).toHaveBeenCalledWith('e1', { notes: 'New notes' });
    });

    it('archives an epic via the 3-dot menu (sets archived_at)', async () => {
      mockUpdateEpic.mockResolvedValue(makeEpic('e1', { archived_at: '2026-02-01T00:00:00Z' }));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      // Open the epic actions dropdown, then click Archive.
      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /^archive$/i }));

      await waitFor(() => {
        expect(mockUpdateEpic).toHaveBeenCalledTimes(1);
      });
      const [id, patch] = mockUpdateEpic.mock.calls[0] ?? [];
      expect(id).toBe('e1');
      expect((patch as { archived_at?: string | null }).archived_at).toEqual(expect.any(String));
    });

    it('un-archives an archived epic via the 3-dot menu (clears archived_at)', async () => {
      mockUpdateEpic.mockResolvedValue(makeEpic('e1', { archived_at: null }));
      const user = userEvent.setup();
      renderBoard({
        epics: [makeEpic('e1', { name: 'Old epic', archived_at: '2026-01-01T00:00:00Z' })],
      });

      // Reveal the archived epic, expand it, then un-archive via the actions menu.
      await user.click(screen.getByRole('button', { name: /show archived/i }));
      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /^unarchive$/i }));

      expect(mockUpdateEpic).toHaveBeenCalledWith('e1', { archived_at: null });
    });

    it('renames an epic inline via the 3-dot menu "Edit title"', async () => {
      mockUpdateEpic.mockResolvedValue(makeEpic('e1', { name: 'New Name' }));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Old Name' })] });

      // Open menu → Edit title → type new name → press Enter to save.
      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /edit title/i }));

      // Wait for the input to appear (Radix closes the dropdown after onSelect fires).
      const input = await screen.findByRole('textbox', { name: /edit epic title/i });
      expect(input).toBeInTheDocument();

      await user.clear(input);
      await user.type(input, 'New Name');
      await user.keyboard('{Enter}');

      expect(mockUpdateEpic).toHaveBeenCalledWith('e1', { name: 'New Name' });
    });

    it('cancels the title edit when Escape is pressed', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Keep This' })] });

      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /edit title/i }));

      // Wait for the input to appear.
      const input = await screen.findByRole('textbox', { name: /edit epic title/i });
      await user.type(input, ' changed');
      await user.keyboard('{Escape}');

      // The input disappears and the original title is still shown.
      await waitFor(() => {
        expect(screen.queryByRole('textbox', { name: /edit epic title/i })).not.toBeInTheDocument();
      });
      expect(screen.getByText('Keep This')).toBeInTheDocument();
      expect(mockUpdateEpic).not.toHaveBeenCalled();
    });

    it('cancels the title edit when clicking outside the editor', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Keep This' })] });

      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /edit title/i }));

      const input = await screen.findByRole('textbox', { name: /edit epic title/i });
      await user.type(input, ' changed');

      // A pointerdown outside the editor dismisses it (survives Radix focus restoration, which
      // a blur-based dismiss would trip over when opening from the dropdown menu).
      await user.click(document.body);

      await waitFor(() => {
        expect(screen.queryByRole('textbox', { name: /edit epic title/i })).not.toBeInTheDocument();
      });
      expect(screen.getByText('Keep This')).toBeInTheDocument();
      expect(mockUpdateEpic).not.toHaveBeenCalled();
    });

    it('saves the title when the confirm check is clicked', async () => {
      mockUpdateEpic.mockResolvedValue(makeEpic('e1', { name: 'New Name' }));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Old Name' })] });

      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /edit title/i }));

      const input = await screen.findByRole('textbox', { name: /edit epic title/i });
      await user.clear(input);
      await user.type(input, 'New Name');
      // The confirm check sits inside the editor's form, so clicking it commits (it does not
      // register as an outside click).
      await user.click(screen.getByRole('button', { name: /confirm title/i }));

      await waitFor(() => {
        expect(mockUpdateEpic).toHaveBeenCalledWith('e1', { name: 'New Name' });
      });
    });
  });

  describe('the new-story "+" button', () => {
    it('renders a "+" naming the epic, to the left of the actions menu', () => {
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      expect(screen.getByRole('button', { name: /new story in plumbing/i })).toBeInTheDocument();
    });

    it('opens the new-story dialog scoped to that epic', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /new story in plumbing/i }));

      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(/new story in/i)).toBeInTheDocument();
      expect(dialog.getByText('Plumbing')).toBeInTheDocument();
      expect(dialog.getByLabelText(/title/i)).toBeInTheDocument();
    });

    it('hides the "+" while the epic title is being renamed', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      await user.click(screen.getByRole('button', { name: /epic actions/i }));
      await user.click(screen.getByRole('menuitem', { name: /edit title/i }));

      await screen.findByRole('textbox', { name: /edit epic title/i });
      expect(
        screen.queryByRole('button', { name: /new story in plumbing/i }),
      ).not.toBeInTheDocument();
    });

    it('creates a story through the store when the dialog is submitted', async () => {
      mockCreateCodeStory.mockResolvedValue(makeSidecar({ item_id: 'new-1', ref: 'ALF-12' }));
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      await user.click(screen.getByRole('button', { name: /new story in plumbing/i }));
      await user.type(screen.getByLabelText(/title/i), 'A fresh story');
      await user.click(screen.getByRole('button', { name: /^create$/i }));

      await waitFor(() => {
        expect(mockCreateCodeStory).toHaveBeenCalledWith('p1', 'e1', 'A fresh story', null, true);
      });
    });

    it('threads an unchecked "Needs refinement" box through to the create call', async () => {
      mockCreateCodeStory.mockResolvedValue(
        makeSidecar({
          item_id: 'new-2',
          ref: 'ALF-13',
          factory_state: 'ready_for_dev',
          requires_refinement: false,
        }),
      );
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1', { name: 'Plumbing' })] });

      await user.click(screen.getByRole('button', { name: /new story in plumbing/i }));
      await user.type(screen.getByLabelText(/title/i), 'No spec needed');
      await user.click(screen.getByRole('checkbox', { name: /needs refinement/i }));
      await user.click(screen.getByRole('button', { name: /^create$/i }));

      await waitFor(() => {
        expect(mockCreateCodeStory).toHaveBeenCalledWith('p1', 'e1', 'No spec needed', null, false);
      });
      // The card lands in Ready for Dev, not Needs Refinement — no tab, no launch.
      const readyForDev = screen.getByRole('region', { name: 'Ready for Dev' });
      expect(within(readyForDev).getByText('ALF-13')).toBeInTheDocument();
    });
  });

  describe('the "Create epic" button', () => {
    it('renders in the toolbar even when the project has no epics', () => {
      renderBoard({ epics: [] });

      expect(screen.getByRole('button', { name: /create epic/i })).toBeInTheDocument();
    });

    it('opens the new-epic dialog scoped to the project', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [] });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /create epic/i }));

      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(/new epic/i)).toBeInTheDocument();
      // The dialog names the project the epic lands in.
      expect(dialog.getByText('Alfred')).toBeInTheDocument();
      expect(dialog.getByLabelText(/epic name/i)).toBeInTheDocument();
    });

    it('creates an epic through the store when the dialog is submitted', async () => {
      mockCreateEpic.mockResolvedValue(makeEpic('new-1', { name: 'Comms', ref: 'ALF-9' }));
      const user = userEvent.setup();
      renderBoard({ epics: [] });

      await user.click(screen.getByRole('button', { name: /create epic/i }));

      const dialog = within(screen.getByRole('dialog'));
      await user.type(dialog.getByLabelText(/epic name/i), 'Comms');
      await user.click(dialog.getByRole('button', { name: /create epic/i }));

      await waitFor(() => {
        expect(mockCreateEpic).toHaveBeenCalledWith('p1', 'Comms');
      });
    });
  });

  describe('the Done lane collapse (ALF-81)', () => {
    // Five done stories with ascending completion timestamps; d5 is the most recent.
    const doneStories = Array.from({ length: 5 }, (_, index) => {
      const n = String(index + 1);
      return makeStory(`d${n}`, 'e1', {
        ref: `ALF-d${n}`,
        title: `Done ${n}`,
        factory_state: 'done',
        code_updated_at: `2025-0${n}-01T00:00:00Z`,
      });
    });

    it('shows only the latest 3 completions, newest first, with a Show more control', () => {
      renderBoard({ epics: [makeEpic('e1')], stories: doneStories });

      const lane = screen.getByRole('region', { name: 'Done' });
      const shown = within(lane)
        .getAllByRole('button', { name: /^open /i })
        .map((card) => card.getAttribute('aria-label'));
      // Latest three by code_updated_at: d5, d4, d3 (not d1/d2), in recency order.
      expect(shown).toHaveLength(3);
      expect(shown[0]).toContain('ALF-d5');
      expect(shown[1]).toContain('ALF-d4');
      expect(shown[2]).toContain('ALF-d3');
      expect(within(lane).getByText('5')).toBeInTheDocument();
      expect(within(lane).getByRole('button', { name: /show \d+ more/i })).toBeInTheDocument();
    });

    it('reveals the remaining completions when Show more is clicked', async () => {
      const user = userEvent.setup();
      renderBoard({ epics: [makeEpic('e1')], stories: doneStories });

      const lane = screen.getByRole('region', { name: 'Done' });
      await user.click(within(lane).getByRole('button', { name: /show \d+ more/i }));

      expect(within(lane).getAllByRole('button', { name: /^open /i })).toHaveLength(5);
      expect(
        within(lane).queryByRole('button', { name: /show \d+ more/i }),
      ).not.toBeInTheDocument();
    });
  });

  describe('realtime swimlane updates', () => {
    it('moves a card to its new swimlane on an external code_items UPDATE, no refresh', () => {
      renderBoard({
        epics: [makeEpic('e1')],
        stories: [makeStory('i1', 'e1', { ref: 'ALF-7', factory_state: 'in_refinement' })],
      });

      // Seeded in the In Refinement lane.
      const before = screen.getByRole('region', { name: 'In Refinement' });
      expect(within(before).getByText('ALF-7')).toBeInTheDocument();

      // A second writer (the webhook Worker) advances the story; the realtime UPDATE arrives.
      act(() => {
        mockRealtimeHandler?.({
          new: makeSidecar({ item_id: 'i1', ref: 'ALF-7', factory_state: 'ready_for_dev' }),
        });
      });

      // The card has moved to Ready for Dev with no user interaction or navigation.
      const after = screen.getByRole('region', { name: 'Ready for Dev' });
      expect(within(after).getByText('ALF-7')).toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'In Refinement' })).queryByText('ALF-7'),
      ).not.toBeInTheDocument();
    });
  });
});

const doneLane = () => within(screen.getByRole('region', { name: 'Done' }));

function renderUnread(stories: CodeStory[] = []) {
  return renderBoard({ epics: [makeEpic('e1')], stories, finished: [] });
}

describe('Board while the finished stories are read on demand', () => {
  const mockListFinishedCode = jest.mocked(api.listFinishedCode);
  const held = makeStory('i-held', 'e1', { ref: 'ALF-3', factory_state: 'done' });
  const landed = makeStory('i-old', 'e1', {
    ref: 'ALF-2',
    title: 'Shipped long ago',
    factory_state: 'done',
  });
  beforeEach(() => {
    mockStoryParam = null;
  });

  it('holds a place in the Done lane, with no count or false "No stories", then fills it', async () => {
    let land: ((stories: CodeStory[]) => void) | undefined;
    mockListFinishedCode.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    );
    renderUnread();

    expect(screen.getByText('Loading finished stories')).toHaveAttribute('role', 'status');
    expect(doneLane().queryByText('No stories')).not.toBeInTheDocument();
    expect(doneLane().getAllByTestId('skeleton')).toHaveLength(3);

    await act(async () => {
      land?.([landed]);
      await Promise.resolve();
    });

    expect(doneLane().getByText('Shipped long ago')).toBeInTheDocument();
    expect(doneLane().queryByTestId('skeleton')).not.toBeInTheDocument();
    expect(mockListFinishedCode.mock.calls).toEqual([['p1']]);
  });

  it('shows the rest of Done and the abandoned stories from that one read', async () => {
    const user = userEvent.setup();
    const done = ['d1', 'd2', 'd3', 'd4'].map((id) =>
      makeStory(id, 'e1', { ref: `ALF-${id}`, factory_state: 'done' }),
    );
    const abandoned = makeStory('gone', 'e1', { ref: 'ALF-gone', factory_state: 'abandoned' });
    mockListFinishedCode.mockResolvedValue([...done, abandoned]);
    renderUnread();

    await user.click(await doneLane().findByRole('button', { name: /show 1 more/i }));
    await user.click(screen.getByRole('button', { name: /show abandoned/i }));

    expect(doneLane().getAllByRole('button', { name: /^open /i })).toHaveLength(4);
    expect(screen.getByText('ALF-gone')).toBeInTheDocument();
    expect(mockListFinishedCode).toHaveBeenCalledTimes(1);
  });

  it('keeps a held Done card up while the rest loads, with no "Show more"', () => {
    mockListFinishedCode.mockReturnValue(new Promise(() => {}));
    renderUnread([held]);

    expect(doneLane().getByText('ALF-3')).toBeInTheDocument();
    expect(doneLane().queryByRole('button', { name: /show .*more/i })).not.toBeInTheDocument();
  });

  it('says once that the read failed, and reads again on "Try again"', async () => {
    const user = userEvent.setup();
    mockListFinishedCode.mockRejectedValueOnce(new Error('offline'));
    mockListFinishedCode.mockResolvedValueOnce([landed]);
    renderUnread();

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load finished stories.');
    expect(doneLane().getByText('Not loaded')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await doneLane().findByText('Shipped long ago')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens a finished story’s deep link once the history lands', async () => {
    mockStoryParam = 'ALF-2';
    mockListFinishedCode.mockResolvedValue([landed]);
    renderUnread();

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Shipped long ago');
  });

  it('opens the linked story after "Try again" when the history first failed', async () => {
    const user = userEvent.setup();
    mockStoryParam = 'ALF-2';
    mockListFinishedCode.mockRejectedValueOnce(new Error('offline'));
    mockListFinishedCode.mockResolvedValueOnce([landed]);
    renderUnread();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('Shipped long ago');
  });

  it('opens the linked story when the board is revisited after its history failed', async () => {
    mockListFinishedCode.mockRejectedValueOnce(new Error('offline'));
    mockListFinishedCode.mockResolvedValueOnce([landed]);
    const tree = (shown: boolean) => (
      <ToastProvider>
        <CodeProvider
          initialProjects={[PROJECT]}
          initialEpics={[makeEpic('e1')]}
          initialStories={[]}
        >
          <CodeFilterProvider>{shown && <Board projectId="p1" />}</CodeFilterProvider>
        </CodeProvider>
      </ToastProvider>
    );
    const { rerender } = render(tree(true));
    await screen.findByRole('alert');
    rerender(tree(false));

    mockStoryParam = 'ALF-2';
    rerender(tree(true));

    expect(await screen.findByRole('dialog')).toHaveTextContent('Shipped long ago');
  });

  it('lets a story the owner opens replace a link still waiting on the history', async () => {
    const user = userEvent.setup();
    mockStoryParam = 'ALF-2';
    mockListFinishedCode.mockRejectedValueOnce(new Error('offline'));
    mockListFinishedCode.mockResolvedValueOnce([landed]);
    renderUnread([held]);
    await screen.findByRole('alert');

    await user.click(doneLane().getByRole('button', { name: /^open /i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await doneLane().findByText('Shipped long ago')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('ignores an unknown ref once the history has landed', async () => {
    mockStoryParam = 'ALF-999';
    mockListFinishedCode.mockResolvedValue([landed]);
    renderUnread();

    expect(await doneLane().findByText('Shipped long ago')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
