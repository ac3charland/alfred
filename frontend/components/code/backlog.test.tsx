import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { stableSorted } from '@/lib/sort';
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

// The realtime channel the CodeProvider subscribes — stub it so the provider mounts.
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel };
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
  spec_markdown: null,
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
    spec_markdown: null,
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
    priority: 1,
    ...overrides,
  };
}

function makeSidecar(itemId: string, priority: number): CodeItem {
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

function renderBacklog(stories: CodeStory[], seed: { projects?: Project[]; epics?: Epic[] } = {}) {
  return renderWithProviders(<Backlog />, {
    projects: seed.projects ?? [PROJECT],
    epics: seed.epics ?? [EPIC],
    stories,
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

/**
 * A stand-in for the database behind `swap_code_priority`: a swap is RELATIVE (it exchanges
 * whatever the two rows hold when it runs), and each response is held until the test releases it.
 */
function fakeSwapServer(seed: Record<string, number>) {
  const ranks = new Map(Object.entries(seed));
  const held: (() => void)[] = [];
  mockReorderCode.mockImplementation(
    (a, b) =>
      new Promise((resolve) => {
        held.push(() => {
          const [idA, idB] = [a.replace('ALF-', ''), b.replace('ALF-', '')];
          const rankA = ranks.get(idA) ?? 0;
          const rankB = ranks.get(idB) ?? 0;
          ranks.set(idA, rankB);
          ranks.set(idB, rankA);
          resolve([makeSidecar(idA, rankB), makeSidecar(idB, rankA)]);
        });
      }),
  );
  return {
    order: () => stableSorted([...ranks], (x, y) => x[1] - y[1]).map(([id]) => `ALF-${id}`),
    /** Answer the oldest unanswered request, waiting for one to be sent. */
    async releaseNext() {
      await waitFor(() => {
        expect(held.length).toBeGreaterThan(0);
      });
      await act(async () => {
        held.shift()?.();
        await Promise.resolve();
      });
    },
  };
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
    // order, so "Done" is the 6th item; toggling it on reveals the done story (priority order kept).
    await user.click(screen.getByRole('button', { name: /filter by status/i }));
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Done' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    await user.keyboard(
      '[ArrowDown][ArrowDown][ArrowDown][ArrowDown][ArrowDown][ArrowDown][Enter]',
    );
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

    // Only the network SYNC is debounced (backlog-row.tsx), so the call lands after a short delay.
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

  it('a swap response arriving after a later click leaves the later click on screen (ALF-250)', async () => {
    const user = userEvent.setup();
    const server = fakeSwapServer({ a: 1, b: 2, c: 3 });
    renderBacklog([
      makeStory('a', { priority: 1 }),
      makeStory('b', { priority: 2 }),
      makeStory('c', { priority: 3 }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
    await waitFor(() => {
      expect(mockReorderCode).toHaveBeenCalledTimes(1);
    });
    // The second click lands while the first is still in flight.
    await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);

    await server.releaseNext();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);

    await server.releaseNext();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('sends swaps clicked on different rows in click order, one at a time (ALF-250)', async () => {
    const user = userEvent.setup();
    const server = fakeSwapServer({ a: 1, b: 2, c: 3 });
    renderBacklog([
      makeStory('a', { priority: 1 }),
      makeStory('b', { priority: 2 }),
      makeStory('c', { priority: 3 }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
    await user.click(screen.getByRole('button', { name: 'Move ALF-c up' }));
    await user.click(screen.getByRole('button', { name: 'Move ALF-a up' }));
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);

    for (let sent = 1; sent <= 3; sent += 1) {
      await waitFor(() => {
        expect(mockReorderCode).toHaveBeenCalledTimes(sent);
      });
      await server.releaseNext();
    }

    expect(mockReorderCode.mock.calls).toEqual([
      ['ALF-a', 'ALF-b'],
      ['ALF-c', 'ALF-a'],
      ['ALF-a', 'ALF-c'],
    ]);
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-a', 'ALF-c']);
    expect(server.order()).toEqual(rowOrder());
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

    // Only the network SYNC is debounced (backlog-row.tsx), so the call lands after a short delay.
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

    // Only the network SYNC is debounced (backlog-row.tsx), so the call lands after a short delay.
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

      // Only the network SYNC is debounced (backlog-row.tsx), so the call lands after a delay.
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

      // Only the network SYNC is debounced (backlog-row.tsx). Once it lands, the reconciled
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
