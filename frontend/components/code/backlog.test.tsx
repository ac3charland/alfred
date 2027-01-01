import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { renderWithProviders } from '@/lib/test-utils';
import type { CodeItem, CodeStory, Epic, Project } from '@/lib/types';

import { Backlog } from './backlog';

// The chevron reorder/move goes through the store → api-client; mock the seam.
jest.mock('@/lib/api-client');
const mockReorderCode = jest.mocked(api.reorderCode);
const mockMoveCode = jest.mocked(api.moveCode);
const mockMoveCodeInProject = jest.mocked(api.moveCodeInProject);
// The PR-ratio card fetches through the same seam. It now lives on the Dashboard, but the mock
// stays: answering it here proves the card is gone from this view because it was REMOVED, not
// because an unstubbed fetch happened to leave it unrendered.
const mockGetPrRatio = jest.mocked(api.getPrRatio);

// The realtime channel the CodeProvider subscribes — stub it so the provider mounts, capturing the
// `code_items` UPDATE handler so a test can deliver the echo of a write.
let mockCodeItemsHandler: ((payload: { new: CodeItem }) => void) | undefined;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = {
      on: (_event: string, filter: { table?: string }, handler: (payload: never) => void) => {
        if (filter.table === 'code_items') {
          mockCodeItemsHandler = handler as (payload: { new: CodeItem }) => void;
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

const PROJECT: Project = {
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 5,
  created_at: '2025-01-01T00:00:00Z',
};

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Refinement',
  notes: null,
  ref_number: 3,
  ref: 'ALF-3',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

const PROJECT_2: Project = {
  ...PROJECT,
  id: 'p2',
  key: 'RLP',
  name: 'Relay',
  repo_name: 'relay',
};

const EPIC_2: Epic = {
  ...EPIC,
  id: 'e2',
  project_id: 'p2',
  ref: 'RLP-1',
};

function makeStory(itemId: string, overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: `ALF-${itemId}`,
    factory_state: 'in_development',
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
    epic_name: 'Refinement',
    epic_ref: 'ALF-3',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

/** A saved `code_items` row; `priorityRev` is the revision the database stamped its rank with. */
function makeSidecar(itemId: string, priority: number, priorityRev = 0): CodeItem {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: `ALF-${itemId}`,
    factory_state: 'in_development',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    created_at: '2025-01-01T00:00:00Z',
    done_at: null,
    updated_at: '2025-01-02T00:00:00Z',
    priority,
    priority_rev: priorityRev,
  };
}

/** The current row order, read from the per-row "Move <ref> up" chevron labels. */
function rowOrder(): string[] {
  return screen
    .getAllByRole('button', { name: /Move .+ up/ })
    .map((button) => /Move (\S+) up/.exec(button.getAttribute('aria-label') ?? '')?.[1] ?? '');
}

/**
 * Open the "Filter by project" menu and toggle the `nth` project (1-based menu position), then
 * close it again. Radix portals set pointer-events:none on the body, so the menu is driven by
 * keyboard; and while it's open the rows are aria-hidden, so it must be closed before reading them.
 */
async function toggleProject(user: ReturnType<typeof userEvent.setup>, nth: number) {
  await user.click(screen.getByRole('button', { name: /filter by project/i }));
  await screen.findByRole('menu');
  await user.keyboard(`${'[ArrowDown]'.repeat(nth)}[Enter]`);
  await user.keyboard('[Escape]');
}

function renderBacklog(
  stories: CodeStory[],
  seed: { projects?: Project[]; epics?: Epic[]; finished?: string[] } = {},
) {
  return renderWithProviders(<Backlog />, {
    projects: seed.projects ?? [PROJECT],
    epics: seed.epics ?? [EPIC],
    stories,
    finished: seed.finished ?? ['all'],
  });
}

/**
 * p1 has two stories (a, c); p2 has one (other) ranked between them, so the project-scoped
 * chevron must not disturb — or be blocked by — the other project's story.
 */
function seedTwoProjects() {
  return renderBacklog(
    [
      makeStory('a', { priority: 10 }),
      makeStory('other', { priority: 20, project_id: 'p2', epic_id: 'e2', ref: 'RLP-1' }),
      makeStory('c', { priority: 30 }),
    ],
    { projects: [PROJECT, PROJECT_2], epics: [EPIC, EPIC_2] },
  );
}

/** A reply the test hands back when it chooses, so a later click can land while it's out. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Let every pending priority-sync timer fire and every reply already given land (fake timers). */
async function settle() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

describe('Backlog', () => {
  beforeEach(() => {
    mockReorderCode.mockReset();
    mockMoveCode.mockReset();
    mockMoveCodeInProject.mockReset();
    mockGetPrRatio.mockResolvedValue(undefined);
  });

  it('names itself plainly and offers a Filter by status control', () => {
    renderBacklog([makeStory('a', { priority: 1 })]);
    expect(screen.getByText('Backlog')).toBeInTheDocument();
    expect(
      screen.getByText('Every story across your projects, ranked by priority.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /filter by status/i })).toBeInTheDocument();
  });

  it('wears the Code teal on its heading glyph, not the Tasks accent (ALF-219)', () => {
    const { container } = renderBacklog([]);

    expect(container.querySelector('.text-accent-teal')).toBeInTheDocument();
    expect(container.querySelector('.text-accent-amber')).not.toBeInTheDocument();
  });

  it("tints each row's ref in its own project's colour, resolved from the creation order", () => {
    seedTwoProjects();

    // p1 is the first-created project (blue slot), p2 the second (amber).
    expect(screen.getByText('ALF-a')).toHaveClass('text-accent-blue');
    expect(screen.getByText('ALF-c')).toHaveClass('text-accent-blue');
    expect(screen.getByText('RLP-1')).toHaveClass('text-accent-amber');
  });

  it('hands the module hero name to the Dashboard rather than showing it twice', () => {
    renderBacklog([makeStory('a', { priority: 1 })]);
    expect(screen.queryByText('The Software Factory')).not.toBeInTheDocument();
  });

  it('no longer carries the PR-ratio card — it moved to the Dashboard', async () => {
    // A ratio that WOULD render, so a surviving copy of the card shows up rather than
    // silently rendering nothing the way an unconfigured deployment does.
    mockGetPrRatio.mockResolvedValue({
      week: {
        start: '2026-07-17T16:00:00-04:00',
        end: '2026-07-24T16:00:00-04:00',
        timezone: 'UTC',
      },
      total: 9,
      repos: [{ repo: 'ac3charland/alfred', label: 'Alfred', count: 9, percentage: 100 }],
    });

    renderBacklog([makeStory('a', { priority: 1 })]);

    await waitFor(() => {
      expect(screen.getByText('ALF-a')).toBeInTheDocument();
    });
    expect(screen.queryByText('PRs merged in the last 7 days')).not.toBeInTheDocument();
  });

  it('shows a count on the trigger only when the selection differs from the default', async () => {
    const user = userEvent.setup();
    renderBacklog([
      makeStory('a', { priority: 10, factory_state: 'needs_refinement' }),
      makeStory('b', { priority: 20, factory_state: 'in_development' }),
    ]);
    // The default selection (done/abandoned hidden) is the resting state — no count.
    expect(screen.getByRole('button', { name: 'Filter by status' })).toBeInTheDocument();

    // Uncheck one default status; the selection now differs from the default → a count appears.
    // "Needs Refinement" is the first menu item (the status list leads the menu now).
    await user.click(screen.getByRole('button', { name: 'Filter by status' }));
    await screen.findByRole('menu');
    await user.keyboard('[ArrowDown][Enter]');
    await user.keyboard('[Escape]');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /filter by status \(\d+\)/i })).toBeInTheDocument();
    });
  });

  it('lists stories in priority order with a status chip on every row', () => {
    renderBacklog([
      makeStory('a', { priority: 30 }),
      makeStory('b', { priority: 10 }),
      makeStory('c', { priority: 20 }),
    ]);
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);
    // The status is labelled for the happy-path state, not just blocked/abandoned.
    expect(screen.getAllByText('In Development')).toHaveLength(3);
  });

  it('hides done/abandoned by default and reveals Done when its status is checked', async () => {
    const user = userEvent.setup();
    renderBacklog([
      makeStory('a', { priority: 10, factory_state: 'in_development' }),
      makeStory('b', { priority: 20, factory_state: 'done' }),
      makeStory('c', { priority: 30, factory_state: 'abandoned' }),
    ]);
    expect(rowOrder()).toEqual(['ALF-a']);

    // Open the multi-select status filter. Radix portals set pointer-events:none on the body, so
    // drive the menu by keyboard (see folder-nav.test.tsx). The options follow ALL_FACTORY_STATES
    // order, so "Done" is the 7th item; toggling it on reveals the done story (priority order kept).
    await user.click(screen.getByRole('button', { name: /filter by status/i }));
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Done' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    await user.keyboard(`${'[ArrowDown]'.repeat(7)}[Enter]`);
    expect(screen.getByRole('menuitemcheckbox', { name: 'Done' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // The open menu marks the rows aria-hidden, so close it before reading the row order.
    await user.keyboard('[Escape]');
    await waitFor(() => {
      expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);
    });
    // Abandoned was never checked, so its story stays hidden.
    expect(rowOrder()).not.toContain('ALF-c');
  });

  it('narrows the list to a single status when the defaults are unchecked', async () => {
    const user = userEvent.setup();
    renderBacklog([
      makeStory('a', { priority: 10, factory_state: 'needs_refinement' }),
      makeStory('b', { priority: 20, factory_state: 'in_development' }),
    ]);
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);

    // Uncheck "Needs Refinement" (the first item) — only the in_development row stays.
    await user.click(screen.getByRole('button', { name: /filter by status/i }));
    await screen.findByRole('menu');
    await user.keyboard('[ArrowDown][Enter]');
    // Close the menu (it aria-hides the rows while open), then read the narrowed order.
    await user.keyboard('[Escape]');
    await waitFor(() => {
      expect(rowOrder()).toEqual(['ALF-b']);
    });
  });

  it('disables Up on the first row and Down on the last', () => {
    renderBacklog([makeStory('a', { priority: 1 }), makeStory('b', { priority: 2 })]);
    expect(screen.getByRole('button', { name: 'Move ALF-a up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-b down' })).toBeDisabled();
    // The middle of the boundary stays operable.
    expect(screen.getByRole('button', { name: 'Move ALF-a down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move ALF-b up' })).toBeEnabled();
  });

  it('reorders via the chevron: Up on the 2nd row swaps with the 1st and re-sorts INSTANTLY', async () => {
    const user = userEvent.setup();
    mockReorderCode.mockResolvedValue([makeSidecar('a', 2), makeSidecar('b', 1)]);
    renderBacklog([makeStory('a', { priority: 1 }), makeStory('b', { priority: 2 })]);
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);

    await user.click(screen.getByRole('button', { name: 'Move ALF-b up' }));

    // The row re-sorts on screen instantly — no waiting on the network for this.
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-a']);

    // Only the network SYNC waits (the store's priority queue), so the call lands after a delay.
    await waitFor(() => {
      expect(mockReorderCode).toHaveBeenCalledWith('ALF-b', 'ALF-a');
    });
  });

  it('a rapid Up+Down burst on the middle row reorders instantly on every click, using the LIVE neighbour each time', async () => {
    const user = userEvent.setup();
    mockReorderCode.mockResolvedValue([makeSidecar('a', 1), makeSidecar('b', 2)]);
    renderBacklog([
      makeStory('a', { priority: 1 }),
      makeStory('b', { priority: 2 }),
      makeStory('c', { priority: 3 }),
    ]);
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-b', 'ALF-c']);

    await user.click(screen.getByRole('button', { name: 'Move ALF-b up' }));
    // Instant: b swaps with its neighbour above, a.
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);

    await user.click(screen.getByRole('button', { name: 'Move ALF-b down' }));
    // Instant again: b's neighbour below is now a (NOT the original c), so this swap undoes
    // the first one exactly, back to the starting order — proving each click reorders against
    // the CURRENT on-screen order, not a stale snapshot from before the burst.
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-b', 'ALF-c']);

    // The network sync still debounces and flushes BOTH queued swaps, in order, once the burst
    // settles — even though their net visual effect cancelled out.
    await waitFor(() => {
      expect(mockReorderCode).toHaveBeenCalledTimes(2);
    });
    expect(mockReorderCode).toHaveBeenNthCalledWith(1, 'ALF-b', 'ALF-a');
    expect(mockReorderCode).toHaveBeenNthCalledWith(2, 'ALF-b', 'ALF-a');
  });

  it('disables to-top-of-list on the first row and to-bottom-of-list on the last', () => {
    renderBacklog([makeStory('a', { priority: 1 }), makeStory('b', { priority: 2 })]);
    expect(screen.getByRole('button', { name: 'Move ALF-a to top of list' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-b to bottom of list' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-a to bottom of list' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move ALF-b to top of list' })).toBeEnabled();
  });

  it('jumps to the top of the whole Backlog via the arrow-to-line icon, INSTANTLY: last row moves above the rest', async () => {
    const user = userEvent.setup();
    mockMoveCode.mockResolvedValue([makeSidecar('c', -1)]);
    renderBacklog([
      makeStory('a', { priority: 10 }),
      makeStory('b', { priority: 20 }),
      makeStory('c', { priority: 30 }),
    ]);
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-b', 'ALF-c']);

    await user.click(screen.getByRole('button', { name: 'Move ALF-c to top of list' }));

    // The row re-sorts on screen instantly — no waiting on the network for this.
    expect(rowOrder()).toEqual(['ALF-c', 'ALF-a', 'ALF-b']);

    // Only the network SYNC waits (the store's priority queue), so the call lands after a delay.
    await waitFor(() => {
      expect(mockMoveCode).toHaveBeenCalledWith('ALF-c', true);
    });
  });

  it('jumps to the bottom of the whole Backlog via the arrow-to-line icon, INSTANTLY: first row moves below the rest', async () => {
    const user = userEvent.setup();
    mockMoveCode.mockResolvedValue([makeSidecar('a', 31)]);
    renderBacklog([
      makeStory('a', { priority: 10 }),
      makeStory('b', { priority: 20 }),
      makeStory('c', { priority: 30 }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Move ALF-a to bottom of list' }));

    // The row re-sorts on screen instantly — no waiting on the network for this.
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);

    // Only the network SYNC waits (the store's priority queue), so the call lands after a delay.
    await waitFor(() => {
      expect(mockMoveCode).toHaveBeenCalledWith('ALF-a', false);
    });
  });

  describe('to top/bottom of project (ALF-110, the repurposed double chevron)', () => {
    it('disables to-top-of-project/to-bottom-of-project once a story already holds that slot', () => {
      seedTwoProjects();
      // a is p1's only-better story, c is p1's only-worse story — each already holds its slot.
      expect(screen.getByRole('button', { name: 'Move ALF-a to top of project' })).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Move ALF-c to bottom of project' }),
      ).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Move ALF-c to top of project' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Move ALF-a to bottom of project' })).toBeEnabled();
    });

    it('jumps to the top of its project via the double-up chevron, INSTANTLY, calling moveCodeInProject', async () => {
      const user = userEvent.setup();
      mockMoveCodeInProject.mockResolvedValue([makeSidecar('c', 5)]);
      seedTwoProjects();

      await user.click(screen.getByRole('button', { name: 'Move ALF-c to top of project' }));

      // c outranks a (top of p1) but the other project's story stays put — instantly, no
      // waiting on the network for this.
      expect(rowOrder()).toEqual(['ALF-c', 'ALF-a', 'RLP-1']);
      expect(mockMoveCode).not.toHaveBeenCalled();

      // Only the network SYNC waits (the store's priority queue), so the call lands after a delay.
      await waitFor(() => {
        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-c', true);
      });
    });

    it('jumps to the bottom of its project via the double-down chevron, INSTANTLY, calling moveCodeInProject', async () => {
      const user = userEvent.setup();
      mockMoveCodeInProject.mockResolvedValue([makeSidecar('a', 25)]);
      seedTwoProjects();

      await user.click(screen.getByRole('button', { name: 'Move ALF-a to bottom of project' }));

      // Instantly, no waiting on the network: the optimistic guess (max+1 over p1 = 31) ranks a
      // BEHIND c, since it doesn't yet know the server will land it at 25 (between c and other).
      expect(rowOrder()).toEqual(['RLP-1', 'ALF-c', 'ALF-a']);
      expect(mockMoveCode).not.toHaveBeenCalled();

      // Only the network SYNC waits (the store's priority queue). Once it lands, the reconciled
      // priority (25) corrects the order — a moves back ahead of c, still behind the other
      // project's story, which never moved.
      await waitFor(() => {
        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-a', false);
      });
      await waitFor(() => {
        expect(rowOrder()).toEqual(['RLP-1', 'ALF-a', 'ALF-c']);
      });
    });
  });

  describe('filter by project (ALF-156)', () => {
    it('renders a Filter by project control listing every project in creation order', async () => {
      const user = userEvent.setup();
      seedTwoProjects();

      await user.click(screen.getByRole('button', { name: 'Filter by project' }));
      await screen.findByRole('menu');

      expect(screen.getAllByRole('menuitemcheckbox').map((item) => item.textContent)).toEqual([
        'Alfred',
        'Relay',
      ]);
      // Nothing is checked at rest (ALF-201) — the Backlog is cross-project by default, and a
      // tap picks a project OUT of the crowd rather than dropping it from it.
      for (const item of screen.getAllByRole('menuitemcheckbox')) {
        expect(item).toHaveAttribute('aria-checked', 'false');
      }
    });

    it('lists every project while nothing is checked (ALF-201)', () => {
      seedTwoProjects();
      expect(rowOrder()).toEqual(['ALF-a', 'RLP-1', 'ALF-c']);
      // An empty selection is the resting state, not "show nothing" → no count on the trigger.
      expect(screen.getByRole('button', { name: 'Filter by project' })).toBeInTheDocument();
    });

    it('omits the control entirely when there are no projects to filter', () => {
      renderBacklog([], { projects: [], epics: [] });
      expect(screen.queryByRole('button', { name: /filter by project/i })).not.toBeInTheDocument();
      // The status filter is unconditional, so the header still carries one control.
      expect(screen.getByRole('button', { name: /filter by status/i })).toBeInTheDocument();
    });

    it('does not filter at all when the control is absent', () => {
      // With no projects there is no control, and the empty selection lists everything anyway.
      renderBacklog([makeStory('a', { priority: 1 })], { projects: [], epics: [] });
      expect(rowOrder()).toEqual(['ALF-a']);
    });

    it('narrows to just the checked project and shows a count on the trigger', async () => {
      const user = userEvent.setup();
      seedTwoProjects();
      expect(rowOrder()).toEqual(['ALF-a', 'RLP-1', 'ALF-c']);

      // Check "Relay" (the 2nd project) — one tap, and only its story is left.
      await toggleProject(user, 2);

      await waitFor(() => {
        expect(rowOrder()).toEqual(['RLP-1']);
      });
      expect(screen.getByRole('button', { name: 'Filter by project (1)' })).toBeInTheDocument();
    });

    it('widens to both projects when a second one is checked', async () => {
      const user = userEvent.setup();
      seedTwoProjects();

      await toggleProject(user, 2);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['RLP-1']);
      });

      // Adding Alfred widens the selection — the rows keep their global ranking.
      await toggleProject(user, 1);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['ALF-a', 'RLP-1', 'ALF-c']);
      });
      expect(screen.getByRole('button', { name: 'Filter by project (2)' })).toBeInTheDocument();
    });

    it('returns to the whole Backlog when the only checked project is unchecked', async () => {
      const user = userEvent.setup();
      seedTwoProjects();

      await toggleProject(user, 2);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['RLP-1']);
      });

      await toggleProject(user, 2);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['ALF-a', 'RLP-1', 'ALF-c']);
      });
      // Back at the empty resting selection → the trigger drops its count.
      expect(screen.getByRole('button', { name: 'Filter by project' })).toBeInTheDocument();
    });

    it('swaps with the VISIBLE neighbour, skipping a story the project filter hides', async () => {
      const user = userEvent.setup();
      mockReorderCode.mockResolvedValue([makeSidecar('a', 30), makeSidecar('c', 10)]);
      seedTwoProjects();

      // Narrow to Alfred: ALF-a and ALF-c are now adjacent on screen, though RLP-1 still ranks
      // between them globally.
      await toggleProject(user, 1);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['ALF-a', 'ALF-c']);
      });

      await user.click(screen.getByRole('button', { name: 'Move ALF-c up' }));

      expect(rowOrder()).toEqual(['ALF-c', 'ALF-a']);
      await waitFor(() => {
        // The swap partner is the visible neighbour (ALF-a), never the hidden RLP-1.
        expect(mockReorderCode).toHaveBeenCalledWith('ALF-c', 'ALF-a');
      });
    });

    it('scopes the chevron end-stops to the visible rows', async () => {
      const user = userEvent.setup();
      seedTwoProjects();
      // RLP-1 sits mid-list while everything is visible, so both its chevrons are live.
      expect(screen.getByRole('button', { name: 'Move RLP-1 up' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Move RLP-1 down' })).toBeEnabled();

      // Narrow to Relay: RLP-1 is now the only visible row, so it's both ends of the list.
      await toggleProject(user, 2);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['RLP-1']);
      });
      expect(screen.getByRole('button', { name: 'Move RLP-1 up' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Move RLP-1 down' })).toBeDisabled();
    });

    it('keeps the status filter working alongside it', async () => {
      const user = userEvent.setup();
      renderBacklog(
        [
          makeStory('a', { priority: 10, factory_state: 'in_development' }),
          makeStory('b', { priority: 20, factory_state: 'needs_refinement' }),
          makeStory('other', {
            priority: 30,
            project_id: 'p2',
            epic_id: 'e2',
            ref: 'RLP-1',
            factory_state: 'needs_refinement',
          }),
        ],
        { projects: [PROJECT, PROJECT_2], epics: [EPIC, EPIC_2] },
      );

      // Narrow to the Alfred project…
      await toggleProject(user, 1);
      await waitFor(() => {
        expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);
      });

      // …then drop "Needs Refinement" (the 1st status): both filters apply at once.
      await user.click(screen.getByRole('button', { name: /filter by status/i }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');
      await user.keyboard('[Escape]');
      await waitFor(() => {
        expect(rowOrder()).toEqual(['ALF-a']);
      });
    });
  });

  describe('nudging while earlier syncs are still landing (ALF-250)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("keeps the row where the latest click put it when an earlier nudge's reply lands late, so the next nudge still moves it", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const first = deferred<CodeItem[]>();
      mockReorderCode
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce([makeSidecar('a', 3, 3), makeSidecar('c', 2, 4)])
        .mockResolvedValueOnce([makeSidecar('a', 4, 5), makeSidecar('d', 3, 6)]);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
        makeStory('d', { priority: 4 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      // The first swap is on its way to the server…
      await settle();
      // …when the owner nudges again.
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);

      // The first reply describes the Backlog as it stood BEFORE the second click. It must not
      // drag ALF-a back up to share ALF-c's rank.
      await act(async () => {
        first.resolve([makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)]);
        await Promise.resolve();
      });
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);

      // So the next nudge moves it again, rather than swapping two equal ranks for nothing.
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);

      await settle();
      expect(mockReorderCode.mock.calls).toEqual([
        ['ALF-a', 'ALF-b'],
        ['ALF-a', 'ALF-c'],
        ['ALF-a', 'ALF-d'],
      ]);
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    });

    it('holds a nudge until the one before it has landed, so two swaps are never in flight at once', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const first = deferred<CodeItem[]>();
      mockReorderCode
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce([makeSidecar('a', 3, 3), makeSidecar('c', 2, 4)]);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await settle();
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await settle();

      // A swap is relative to whatever the server holds when it runs, so the second one must
      // not race the first there.
      expect(mockReorderCode).toHaveBeenCalledTimes(1);

      await act(async () => {
        first.resolve([makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)]);
        await Promise.resolve();
      });
      await settle();
      expect(mockReorderCode.mock.calls).toEqual([
        ['ALF-a', 'ALF-b'],
        ['ALF-a', 'ALF-c'],
      ]);
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);
    });

    it('sends nudges on different rows to the server in the order they were clicked', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockReorderCode
        .mockResolvedValueOnce([makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)])
        .mockResolvedValueOnce([makeSidecar('c', 2, 3), makeSidecar('a', 3, 4)])
        .mockResolvedValueOnce([makeSidecar('a', 2, 5), makeSidecar('c', 3, 6)]);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await user.click(screen.getByRole('button', { name: 'Move ALF-c up' }));
      await user.click(screen.getByRole('button', { name: 'Move ALF-a up' }));
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);

      await settle();
      // Swaps that share a row don't commute: replayed in any other order they leave the server
      // holding an order nobody clicked.
      expect(mockReorderCode.mock.calls).toEqual([
        ['ALF-a', 'ALF-b'],
        ['ALF-c', 'ALF-a'],
        ['ALF-a', 'ALF-c'],
      ]);
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);
    });

    it('ignores the realtime echo of an earlier nudge while a later one on the same row is still syncing', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const second = deferred<CodeItem[]>();
      mockReorderCode
        .mockResolvedValueOnce([makeSidecar('a', 2, 3), makeSidecar('b', 1, 2)])
        .mockReturnValueOnce(second.promise);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
        makeStory('d', { priority: 4 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await settle();
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);

      // The first swap's row changes stream back only now: ALF-a parked above everything, ALF-b
      // given ALF-a's old rank, then ALF-a given ALF-b's. None of them may move a row the owner
      // has since moved again.
      for (const row of [makeSidecar('a', 0, 1), makeSidecar('b', 1, 2), makeSidecar('a', 2, 3)]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
        expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);
      }

      await act(async () => {
        second.resolve([makeSidecar('a', 3, 5), makeSidecar('c', 2, 4)]);
        await Promise.resolve();
      });
      await settle();
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);
    });

    it('ignores an echo that trails the reply of a later nudge on the same row, but still lands a rank another tab set', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockReorderCode
        .mockResolvedValueOnce([makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)])
        .mockResolvedValueOnce([makeSidecar('a', 3, 3), makeSidecar('c', 2, 4)]);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
        makeStory('d', { priority: 4 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      // Both swaps reach the server and both replies land — nothing is pending any more…
      await settle();
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);

      // …before realtime delivers the first swap's changes. They describe ALF-a before the second
      // click, so they must not pull it back up level with ALF-c.
      for (const row of [makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
        expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);
      }
      for (const row of [makeSidecar('a', 3, 3), makeSidecar('c', 2, 4)]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
      }
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a', 'ALF-d']);

      // A rank nothing here wrote is someone else's move, and lands as ever.
      act(() => {
        mockCodeItemsHandler?.({ new: makeSidecar('a', 0, 5) });
      });
      expect(rowOrder()).toEqual(['ALF-a', 'ALF-b', 'ALF-c', 'ALF-d']);
    });

    it("lands a rank another tab committed after this tab's nudge, even when its echo beats the nudge's reply", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const reply = deferred<CodeItem[]>();
      mockReorderCode.mockReturnValueOnce(reply.promise);
      renderBacklog([
        makeStory('a', { priority: 1 }),
        makeStory('b', { priority: 2 }),
        makeStory('c', { priority: 3 }),
      ]);

      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await settle();
      // The swap commits and its changes stream back — then, before its reply lands, another tab
      // jumps ALF-a to the top of the Backlog.
      for (const row of [makeSidecar('a', 2, 1), makeSidecar('b', 1, 2), makeSidecar('a', 0, 3)]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
      }
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);

      // The reply describes the Backlog before that jump, so the jump must survive it.
      await act(async () => {
        reply.resolve([makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)]);
        await Promise.resolve();
      });
      await settle();
      expect(rowOrder()).toEqual(['ALF-a', 'ALF-b', 'ALF-c']);
    });

    it('lands the echo of a nudge whose reply was lost, though earlier echoes carried the same ranks', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const down = deferred<CodeItem[]>();
      const up = deferred<CodeItem[]>();
      mockReorderCode
        .mockReturnValueOnce(down.promise)
        .mockReturnValueOnce(up.promise)
        .mockRejectedValueOnce(new Error('the reply never came back'));
      renderBacklog([makeStory('a', { priority: 1 }), makeStory('b', { priority: 2 })]);

      /** One nudge whose changes stream back before its reply does. */
      async function nudge(
        button: string,
        reply: ReturnType<typeof deferred<CodeItem[]>>,
        rows: CodeItem[],
      ) {
        await user.click(screen.getByRole('button', { name: button }));
        await settle();
        for (const row of rows) {
          act(() => {
            mockCodeItemsHandler?.({ new: row });
          });
        }
        await act(async () => {
          reply.resolve(rows);
          await Promise.resolve();
        });
        await settle();
      }

      await nudge('Move ALF-a down', down, [makeSidecar('a', 2, 1), makeSidecar('b', 1, 2)]);
      await nudge('Move ALF-a up', up, [makeSidecar('a', 1, 3), makeSidecar('b', 2, 4)]);
      expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);

      // The third nudge reaches the server and commits, but its reply is lost: the screen rolls
      // back and says so.
      await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
      await settle();
      expect(rowOrder()).toEqual(['ALF-a', 'ALF-b']);

      // Its changes still stream in. They carry ranks the first nudge's echoes carried too, but
      // they are the newest the server holds, so the screen must end where the server did.
      for (const row of [makeSidecar('a', 2, 5), makeSidecar('b', 1, 6)]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
      }
      expect(rowOrder()).toEqual(['ALF-b', 'ALF-a']);
    });

    it("keeps the Backlog in the order the owner clicked while a server respace renumbers every story ahead of the jump's reply", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const reply = deferred<CodeItem[]>();
      mockMoveCodeInProject.mockReturnValueOnce(reply.promise);
      renderBacklog(
        [
          makeStory('other', { priority: 5, project_id: 'p2', epic_id: 'e2', ref: 'RLP-1' }),
          makeStory('a', { priority: 10 }),
          makeStory('c', { priority: 30 }),
        ],
        { projects: [PROJECT, PROJECT_2], epics: [EPIC, EPIC_2] },
      );
      const relay = (priority: number, rev: number): CodeItem => ({
        ...makeSidecar('other', priority, rev),
        project_id: 'p2',
        epic_id: 'e2',
        ref: 'RLP-1',
      });

      await user.click(screen.getByRole('button', { name: 'Move ALF-c to top of project' }));
      await settle();
      expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-c', true);
      expect(rowOrder()).toEqual(['RLP-1', 'ALF-c', 'ALF-a']);

      // The database ran out of float room for the jump, so it respaced EVERY story to 1..N —
      // and only then landed ALF-c between the first two. All of it is one commit, streamed back
      // before the jump's reply. A story with no write of its own must not land its new rank
      // while ALF-c still holds the old scale: 1, 2 and 7.5 would put ALF-c last.
      for (const row of [
        relay(1, 1),
        makeSidecar('a', 2, 2),
        makeSidecar('c', 3, 3),
        makeSidecar('c', 1.5, 4),
      ]) {
        act(() => {
          mockCodeItemsHandler?.({ new: row });
        });
        expect(rowOrder()).toEqual(['RLP-1', 'ALF-c', 'ALF-a']);
      }

      // The reply settles the queue, and the server's ranks land together.
      await act(async () => {
        reply.resolve([makeSidecar('c', 1.5, 4)]);
        await Promise.resolve();
      });
      await settle();
      expect(rowOrder()).toEqual(['RLP-1', 'ALF-c', 'ALF-a']);

      // They are the ranks that landed: a story another tab ranks between ALF-c (1.5) and ALF-a
      // (2) falls between them, where it would sit above both had the old scale stayed.
      act(() => {
        mockCodeItemsHandler?.({ new: relay(1.75, 5) });
      });
      expect(rowOrder()).toEqual(['ALF-c', 'RLP-1', 'ALF-a']);
    });

    it("takes only the rank from a respacing jump's reply for a story the jump didn't move, keeping a status the Worker moved meanwhile", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const reply = deferred<CodeItem[]>();
      mockMoveCodeInProject.mockReturnValueOnce(reply.promise);
      renderBacklog(
        [
          makeStory('other', { priority: 5, project_id: 'p2', epic_id: 'e2', ref: 'RLP-1' }),
          makeStory('a', { priority: 10 }),
          makeStory('c', { priority: 30 }),
        ],
        { projects: [PROJECT, PROJECT_2], epics: [EPIC, EPIC_2] },
      );
      const relay = (priority: number, rev: number, factoryState: CodeItem['factory_state']) => ({
        ...makeSidecar('other', priority, rev),
        project_id: 'p2',
        epic_id: 'e2',
        ref: 'RLP-1',
        factory_state: factoryState,
      });
      /** The status chip RLP-1's row shows. */
      const relayStatus = () =>
        within(screen.getByRole('link', { name: /^Open RLP-1/ }).closest('li') as HTMLElement)
          .getAllByText(/^(In Development|Ready for Review)$/)
          .map((chip) => chip.textContent);

      await user.click(screen.getByRole('button', { name: 'Move ALF-c to top of project' }));
      await settle();
      expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-c', true);
      expect(relayStatus()).toEqual(['In Development']);

      // The jump respaced every story (RLP-1 is now rank 1), and right after it committed the
      // Worker moved RLP-1 to review. That row change streams back before the jump's reply does.
      act(() => {
        mockCodeItemsHandler?.({ new: relay(1, 1, 'ready_for_review') });
      });
      expect(relayStatus()).toEqual(['Ready for Review']);

      // The reply lists EVERY story, RLP-1 as the jump's transaction saw it — before the Worker's
      // write. RLP-1 is there for its rank, not its status, so the older status must not land.
      await act(async () => {
        reply.resolve([
          relay(1, 1, 'in_development'),
          makeSidecar('a', 2, 2),
          makeSidecar('c', 1.5, 4),
        ]);
        await Promise.resolve();
      });
      await settle();
      expect(relayStatus()).toEqual(['Ready for Review']);
      expect(rowOrder()).toEqual(['RLP-1', 'ALF-c', 'ALF-a']);

      // The ranks the reply gave ALF-c (1.5) and ALF-a (2) are the ones that landed: a story
      // another tab ranks between them falls between them, where it would sit above both had the
      // old scale stayed.
      act(() => {
        mockCodeItemsHandler?.({ new: relay(1.75, 5, 'ready_for_review') });
      });
      expect(rowOrder()).toEqual(['ALF-c', 'RLP-1', 'ALF-a']);
      expect(relayStatus()).toEqual(['Ready for Review']);
    });
  });

  it('shows the empty state when there are no stories', () => {
    renderBacklog([]);
    expect(screen.getByText(/No stories yet/)).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('the row body deep-links to the story modal on its board', () => {
    renderBacklog([makeStory('a', { priority: 1 })]);
    const link = screen.getByRole('link', { name: /Open ALF-a/ });
    expect(link).toHaveAttribute('href', '/code/p1?story=ALF-a');
    // Sanity: the chevrons are siblings of the link, not nested inside it (no nested interactive).
    expect(within(link).queryByRole('button')).not.toBeInTheDocument();
  });
});

const tickDone = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /status/i }));
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Done' }));
  await user.keyboard('{Escape}');
};

describe('Backlog while finished stories are read on demand', () => {
  const mockListFinishedCode = jest.mocked(api.listFinishedCode);
  beforeEach(() => {
    localStorage.clear();
  });

  it('asks for nothing by default', () => {
    renderBacklog([makeStory('a')], { finished: [] });

    expect(mockListFinishedCode).not.toHaveBeenCalled();
    expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
  });

  it('adds placeholder rows under the open ones until the ticked status lands', async () => {
    const user = userEvent.setup();
    let land: ((stories: CodeStory[]) => void) | undefined;
    mockListFinishedCode.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    );
    renderBacklog([makeStory('a', { title: 'Still open' })], { finished: [] });

    await tickDone(user);

    expect(screen.getByText('Still open')).toBeInTheDocument();
    expect(screen.getAllByTestId('skeleton')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('Loading finished stories');

    await act(async () => {
      land?.([
        makeStory('old', { title: 'Shipped long ago', factory_state: 'done', priority: 99 }),
      ]);
      await Promise.resolve();
    });

    expect(screen.getByText('Shipped long ago')).toBeInTheDocument();
    expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
    expect(mockListFinishedCode.mock.calls).toEqual([[undefined]]);
  });

  it('reads only the picked project’s history, and lists it in rank order', async () => {
    const user = userEvent.setup();
    mockListFinishedCode.mockReset();
    mockListFinishedCode.mockResolvedValue([
      makeStory('later', { title: 'Shipped later', factory_state: 'done', priority: 30 }),
      makeStory('sooner', { title: 'Shipped sooner', factory_state: 'done', priority: 5 }),
    ]);
    renderBacklog([makeStory('a', { title: 'Still open', priority: 10 })], {
      projects: [PROJECT, PROJECT_2],
      epics: [EPIC, EPIC_2],
      finished: [],
    });

    await toggleProject(user, 1);
    await tickDone(user);

    await screen.findByText('Shipped sooner');
    expect(mockListFinishedCode.mock.calls).toEqual([[PROJECT.id]]);
    const titles = screen.getAllByText(/^(Shipped sooner|Still open|Shipped later)$/);
    expect(titles.map((title) => title.textContent)).toEqual([
      'Shipped sooner',
      'Still open',
      'Shipped later',
    ]);
  });

  it('says the read failed below the list, and reads again on "Try again"', async () => {
    const user = userEvent.setup();
    mockListFinishedCode.mockRejectedValueOnce(new Error('offline'));
    mockListFinishedCode.mockResolvedValueOnce([]);
    renderBacklog([], { finished: [] });

    await tickDone(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load finished stories.');
    expect(screen.queryByText(/no stories yet/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/no stories yet/i)).toBeInTheDocument();
  });
});
