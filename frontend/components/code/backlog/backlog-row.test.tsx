import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { TOUCH_QUERY } from '@/lib/hooks/use-media-query';
import type { CodeStory } from '@/lib/types';

import { BacklogRow } from './backlog-row';

function makeStory(overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: 'i1',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: 'ALF-1',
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
    title: 'Wire the backlog',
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

function renderRow(props: Partial<React.ComponentProps<typeof BacklogRow>> = {}) {
  const reorder = jest.fn();
  const moveInProject = jest.fn();
  const move = jest.fn();
  render(
    <ul>
      <BacklogRow
        story={makeStory()}
        projectColor="blue"
        prevRef="ALF-0"
        nextRef="ALF-2"
        isProjectTop={false}
        isProjectBottom={false}
        reorder={reorder}
        moveInProject={moveInProject}
        move={move}
        {...props}
      />
    </ul>,
  );
  return { reorder, moveInProject, move };
}

describe('BacklogRow', () => {
  it('shows the ref, title, project + epic badges, and a status chip for the factory state', () => {
    renderRow();
    expect(screen.getByText('ALF-1')).toBeInTheDocument();
    expect(screen.getByText('Wire the backlog')).toBeInTheDocument();
    expect(screen.getByText('Alfred')).toBeInTheDocument();
    expect(screen.getByText('Refinement')).toBeInTheDocument();
    expect(screen.getByText('ALF-3')).toBeInTheDocument();
    // The status chip is labelled for EVERY state — here a happy-path one.
    expect(screen.getByText('In Development')).toBeInTheDocument();
  });

  it('tints the project badge with the assigned project colour (ALF-50)', () => {
    renderRow({ projectColor: 'amber' });
    expect(screen.getByText('Alfred')).toHaveClass('bg-accent-amber/15', 'text-accent-amber');
  });

  it.each([
    ['blue', 'text-accent-blue'],
    ['amber', 'text-accent-amber'],
    ['green', 'text-accent-green'],
    ['red', 'text-accent-red'],
    ['teal', 'text-accent-teal'],
  ] as const)(
    'tints the ref with the project colour for a %s project',
    (projectColor, textClass) => {
      renderRow({ projectColor });
      expect(screen.getByText('ALF-1')).toHaveClass(textClass);
    },
  );

  it("does not tint the ref in another project's colour", () => {
    renderRow({ projectColor: 'amber' });
    expect(screen.getByText('ALF-1')).not.toHaveClass('text-accent-teal');
  });

  it('links the body to the story modal in its project board', () => {
    renderRow();
    expect(screen.getByRole('link', { name: /Open ALF-1/ })).toHaveAttribute(
      'href',
      '/code/p1?story=ALF-1',
    );
  });

  it('disables Up and to-top-of-list at the top, Down and to-bottom-of-list at the bottom', () => {
    renderRow({ prevRef: null });
    expect(screen.getByRole('button', { name: 'Move ALF-1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-1 to top of list' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-1 down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move ALF-1 to bottom of list' })).toBeEnabled();
  });

  it('disables to-top/bottom-of-project once the story already holds that project slot (ALF-110)', () => {
    renderRow({ isProjectTop: true, isProjectBottom: true });
    expect(screen.getByRole('button', { name: 'Move ALF-1 to top of project' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move ALF-1 to bottom of project' })).toBeDisabled();
  });

  it('gives every button hover text explaining what it does (ALF-110)', () => {
    renderRow();
    expect(screen.getByRole('button', { name: 'Move ALF-1 up' })).toHaveAttribute(
      'title',
      'Swap with the story above',
    );
    expect(screen.getByRole('button', { name: 'Move ALF-1 down' })).toHaveAttribute(
      'title',
      'Swap with the story below',
    );
    expect(screen.getByRole('button', { name: 'Move ALF-1 to top of project' })).toHaveAttribute(
      'title',
      "Move to the top of this story's project",
    );
    expect(screen.getByRole('button', { name: 'Move ALF-1 to bottom of project' })).toHaveAttribute(
      'title',
      "Move to the bottom of this story's project",
    );
    expect(screen.getByRole('button', { name: 'Move ALF-1 to top of list' })).toHaveAttribute(
      'title',
      'Move to the top of the whole Backlog',
    );
    expect(screen.getByRole('button', { name: 'Move ALF-1 to bottom of list' })).toHaveAttribute(
      'title',
      'Move to the bottom of the whole Backlog',
    );
  });

  it('swaps with the previous neighbour on Up and the next on Down', async () => {
    const user = userEvent.setup();
    const { reorder } = renderRow();

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 up' }));
    expect(reorder).toHaveBeenLastCalledWith('ALF-1', 'ALF-0');

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 down' }));
    expect(reorder).toHaveBeenLastCalledWith('ALF-1', 'ALF-2');
  });

  it('jumps to the top/bottom of ITS PROJECT on the double chevrons (ALF-110)', async () => {
    const user = userEvent.setup();
    const { moveInProject, move } = renderRow();

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 to top of project' }));
    expect(moveInProject).toHaveBeenLastCalledWith('ALF-1', true);

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 to bottom of project' }));
    expect(moveInProject).toHaveBeenLastCalledWith('ALF-1', false);

    expect(move).not.toHaveBeenCalled();
  });

  it('jumps to the top/bottom of the WHOLE Backlog on the arrow-to-line icons (ALF-110)', async () => {
    const user = userEvent.setup();
    const { move, moveInProject } = renderRow();

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 to top of list' }));
    expect(move).toHaveBeenLastCalledWith('ALF-1', true);

    await user.click(screen.getByRole('button', { name: 'Move ALF-1 to bottom of list' }));
    expect(move).toHaveBeenLastCalledWith('ALF-1', false);

    expect(moveInProject).not.toHaveBeenCalled();
  });

  // ── Mobile card layout (ALF-86): full-width wrapping title + badge footer + big tap targets ──

  it('wraps the full title on mobile (text-base, no truncate) but truncates at md+', () => {
    renderRow();
    const title = screen.getByText('Wire the backlog');
    // Mobile: the title reads at text-base and wraps instead of truncating to "Wire…".
    expect(title).toHaveClass('text-base', 'break-words');
    expect(title).not.toHaveClass('truncate');
    // md+ restores today's single-line truncation.
    expect(title).toHaveClass('md:truncate', 'md:text-sm');
  });

  it('drops the badges into a full-width footer on mobile, inline at md+', () => {
    renderRow();
    // The project / epic / status badges share one wrapper that wraps below the title on mobile
    // (basis-full) and dissolves to inline at md+ (display:contents).
    const footer = screen.getByText('Alfred').parentElement;
    expect(footer).toHaveClass('basis-full', 'md:contents');
  });

  it('lets the badges shrink and truncate on touch, so a long name cannot widen the page', () => {
    renderRow();
    expect(screen.getByText('Alfred')).toHaveClass('touch:min-w-0', 'touch:truncate');
    // In landscape the badges share the title's line, and must not squeeze it to nothing.
    expect(screen.getByText('Wire the backlog')).toHaveClass('touch:min-w-40');
    expect(screen.getByText('Refinement')).toHaveClass('touch:min-w-0', 'touch:truncate');
    expect(screen.getByText('ALF-3')).toHaveClass('touch:shrink-0');
  });
});

async function openMenu(props: Parameters<typeof renderRow>[0] = {}) {
  const user = userEvent.setup();
  const handlers = renderRow(props);
  await user.click(screen.getByRole('button', { name: 'Reorder ALF-1' }));
  return { user, ...handlers };
}

describe('BacklogRow on touch', () => {
  const originalMatchMedia = globalThis.matchMedia;

  beforeEach(() => {
    globalThis.matchMedia = (query: string) =>
      Object.assign(originalMatchMedia(query), { matches: query === TOUCH_QUERY });
  });

  afterEach(() => {
    globalThis.matchMedia = originalMatchMedia;
  });

  it('shows one 44px Reorder button in place of the six', () => {
    renderRow();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Reorder ALF-1' })).toHaveClass('size-11');
  });

  it('offers the six moves by name, disabled as the buttons are', async () => {
    await openMenu({ prevRef: null, isProjectBottom: true });

    const items = screen.getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Move up',
      'Move down',
      'To top of project',
      'To bottom of project',
      'To top of list',
      'To bottom of list',
    ]);
    expect(
      items.filter((item) => Object.hasOwn(item.dataset, 'disabled')).map((i) => i.textContent),
    ).toEqual(['Move up', 'To bottom of project', 'To top of list']);
  });

  it.each([
    ['Move up', 'reorder', ['ALF-1', 'ALF-0']],
    ['Move down', 'reorder', ['ALF-1', 'ALF-2']],
    ['To top of project', 'moveInProject', ['ALF-1', true]],
    ['To bottom of project', 'moveInProject', ['ALF-1', false]],
    ['To top of list', 'move', ['ALF-1', true]],
    ['To bottom of list', 'move', ['ALF-1', false]],
  ] as const)('%s calls %s', async (label, handler, args) => {
    const { user, ...handlers } = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: label }));
    expect(handlers[handler]).toHaveBeenCalledWith(...args);
  });
});
