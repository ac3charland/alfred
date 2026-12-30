import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { HAPPY_PATH_STATES } from '@/lib/stores/code-store';

import { BoardToolbar, type BoardToolbarProperties } from './board-toolbar';

function renderToolbar(overrides: Partial<BoardToolbarProperties> = {}) {
  const properties: BoardToolbarProperties = {
    onCreateEpic: jest.fn(),
    hasVisibleEpics: true,
    allCollapsed: false,
    onToggleCollapseAll: jest.fn(),
    statusOptions: HAPPY_PATH_STATES,
    selectedStatuses: HAPPY_PATH_STATES,
    onToggleStatus: jest.fn(),
    isFiltering: false,
    showAbandoned: false,
    onToggleAbandoned: jest.fn(),
    hasArchivedEpics: false,
    showArchived: false,
    onToggleArchived: jest.fn(),
    projectColor: null,
    slotColor: 'blue',
    onProjectColorChange: jest.fn(),
    ...overrides,
  };
  render(<BoardToolbar {...properties} />);
  return properties;
}

/** Open the mobile ⋯ menu and return it. */
async function openMobileMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Board filters' }));
  return screen.findByRole('menu');
}

describe('BoardToolbar', () => {
  describe('the always-visible controls', () => {
    it('keeps "Create epic" visible at every viewport', () => {
      renderToolbar();

      const button = screen.getByRole('button', { name: /create epic/i });
      expect(button).toBeInTheDocument();
      expect(button).not.toHaveClass('md:hidden');
      expect(button).not.toHaveClass('hidden');
    });

    it('calls onCreateEpic when "Create epic" is clicked', async () => {
      const user = userEvent.setup();
      const { onCreateEpic } = renderToolbar();

      await user.click(screen.getByRole('button', { name: /create epic/i }));

      expect(onCreateEpic).toHaveBeenCalledTimes(1);
    });
  });

  describe('the project colour button', () => {
    it('sits right after "Create epic" and stays visible at every viewport', () => {
      renderToolbar({ projectColor: 'green' });

      const buttons = screen.getAllByRole('button');
      const createIndex = buttons.findIndex((b) => b.textContent === 'Create epic');
      const palette = screen.getByRole('button', { name: /^project color/i });
      expect(buttons[createIndex + 1]).toBe(palette);
      // Unlike the view filters, it never folds into the ⋯ menu below `md`.
      expect(palette).not.toHaveClass('md:hidden');
      expect(palette).not.toHaveClass('hidden');
      expect(palette.closest('.hidden')).toBeNull();
    });

    it('names a picked colour and wears it on the glyph', () => {
      renderToolbar({ projectColor: 'green', slotColor: 'blue' });

      const palette = screen.getByRole('button', { name: 'Project color: Green' });
      expect(palette.querySelector('svg')).toHaveClass('text-accent-green');
    });

    it('names the slot colour and says it is automatic when there is no pick', () => {
      renderToolbar({ projectColor: null, slotColor: 'amber' });

      const palette = screen.getByRole('button', { name: 'Project color: Amber (automatic)' });
      expect(palette.querySelector('svg')).toHaveClass('text-accent-amber');
    });

    it('opens the picker, reporting it as expanded while open', async () => {
      const user = userEvent.setup();
      renderToolbar({ projectColor: 'green' });

      const palette = screen.getByRole('button', { name: 'Project color: Green' });
      expect(palette).toHaveAttribute('aria-expanded', 'false');
      await user.click(palette);

      expect(await screen.findByRole('group', { name: 'Project color' })).toBeInTheDocument();
      expect(palette).toHaveAttribute('aria-expanded', 'true');
    });

    it('reports a pick through onProjectColorChange', async () => {
      const user = userEvent.setup();
      const { onProjectColorChange } = renderToolbar({ projectColor: null, slotColor: 'blue' });

      await user.click(screen.getByRole('button', { name: 'Project color: Blue (automatic)' }));
      await user.click(await screen.findByRole('button', { name: 'Red' }));

      expect(onProjectColorChange).toHaveBeenCalledWith('red');
    });
  });

  describe('the collapse-all control', () => {
    it('condenses to a glyph below md while keeping its label as the accessible name', () => {
      renderToolbar();

      // One accessible name at every viewport: the label is only visually hidden below `md`.
      const button = screen.getByRole('button', { name: 'Collapse all' });
      expect(within(button).getByText('Collapse all')).toHaveClass('sr-only', 'md:not-sr-only');
      // The glyph stands in for the text on a phone, and steps aside from `md` up.
      expect(button.querySelector('svg')).toHaveClass('md:hidden');
      // As a lone glyph it needs the width as well as the atom's touch height.
      expect(button).toHaveClass('touch:min-h-11', 'touch:min-w-11');
    });

    it('flips to "Open all" once every visible epic is collapsed', () => {
      renderToolbar({ allCollapsed: true });

      const button = screen.getByRole('button', { name: 'Open all' });
      expect(within(button).getByText('Open all')).toHaveClass('sr-only', 'md:not-sr-only');
      expect(screen.queryByRole('button', { name: 'Collapse all' })).not.toBeInTheDocument();
    });

    it('makes the icon-only controls 44px wide on touch', () => {
      renderToolbar();

      for (const name of [/project color/i, /board filters/i]) {
        expect(screen.getByRole('button', { name })).toHaveClass('touch:min-w-11');
      }
    });

    it('is absent when the board shows no epic', () => {
      renderToolbar({ hasVisibleEpics: false });

      expect(
        screen.queryByRole('button', { name: /collapse all|open all/i }),
      ).not.toBeInTheDocument();
    });

    it('calls onToggleCollapseAll when clicked', async () => {
      const user = userEvent.setup();
      const { onToggleCollapseAll } = renderToolbar();

      await user.click(screen.getByRole('button', { name: 'Collapse all' }));

      expect(onToggleCollapseAll).toHaveBeenCalledTimes(1);
    });
  });

  describe('the desktop filter group (md and up)', () => {
    it('renders the status filter, Show abandoned and Show archived inline, hidden below md', () => {
      renderToolbar({ hasArchivedEpics: true });

      const group = screen.getByRole('button', { name: 'Filter by status' }).closest('div');
      expect(group).toHaveClass('hidden', 'md:flex');
      expect(
        within(group as HTMLElement).getByRole('button', { name: /show abandoned/i }),
      ).toBeInTheDocument();
      expect(
        within(group as HTMLElement).getByRole('button', { name: /show archived/i }),
      ).toBeInTheDocument();
    });

    it('omits Show archived when the project has no archived epic', () => {
      renderToolbar({ hasArchivedEpics: false });

      expect(screen.queryByRole('button', { name: /show archived/i })).not.toBeInTheDocument();
    });
  });

  describe('the mobile ⋯ menu (below md)', () => {
    it('renders a three-dot trigger that steps aside from md up', () => {
      renderToolbar();

      expect(screen.getByRole('button', { name: 'Board filters' })).toHaveClass('md:hidden');
    });

    it('offers the same three view filters the desktop group does', async () => {
      const user = userEvent.setup();
      renderToolbar({ hasArchivedEpics: true });

      const menu = await openMobileMenu(user);

      expect(within(menu).getByRole('menuitem', { name: /filter by status/i })).toBeInTheDocument();
      expect(
        within(menu).getByRole('menuitemcheckbox', { name: /show abandoned/i }),
      ).toBeInTheDocument();
      expect(
        within(menu).getByRole('menuitemcheckbox', { name: /show archived/i }),
      ).toBeInTheDocument();
    });

    it('omits Show archived from the menu when the project has no archived epic', async () => {
      const user = userEvent.setup();
      renderToolbar({ hasArchivedEpics: false });

      const menu = await openMobileMenu(user);

      expect(
        within(menu).queryByRole('menuitemcheckbox', { name: /show archived/i }),
      ).not.toBeInTheDocument();
    });

    it('reflects the current toggle state on its checkbox items', async () => {
      const user = userEvent.setup();
      renderToolbar({ hasArchivedEpics: true, showAbandoned: true, showArchived: false });

      const menu = await openMobileMenu(user);

      expect(within(menu).getByRole('menuitemcheckbox', { name: /show abandoned/i })).toBeChecked();
      expect(
        within(menu).getByRole('menuitemcheckbox', { name: /show archived/i }),
      ).not.toBeChecked();
    });

    it('toggles Show abandoned through the menu', async () => {
      const user = userEvent.setup();
      const { onToggleAbandoned } = renderToolbar();

      const menu = await openMobileMenu(user);
      await user.click(within(menu).getByRole('menuitemcheckbox', { name: /show abandoned/i }));

      expect(onToggleAbandoned).toHaveBeenCalledTimes(1);
    });

    it('toggles Show archived through the menu', async () => {
      const user = userEvent.setup();
      const { onToggleArchived } = renderToolbar({ hasArchivedEpics: true });

      const menu = await openMobileMenu(user);
      await user.click(within(menu).getByRole('menuitemcheckbox', { name: /show archived/i }));

      expect(onToggleArchived).toHaveBeenCalledTimes(1);
    });

    it('toggles a status through the "Filter by status" submenu', async () => {
      const user = userEvent.setup();
      const { onToggleStatus } = renderToolbar();

      await openMobileMenu(user);
      // Radix portals set pointer-events:none on the body, so drive the menu by keyboard (as
      // board.test.tsx does): ↓ lands on the submenu trigger, → opens it onto its first option.
      await user.keyboard('[ArrowDown][ArrowRight]');
      expect(
        await screen.findByRole('menuitemcheckbox', { name: 'Needs Refinement' }),
      ).toHaveFocus();

      await user.keyboard('[Enter]');

      expect(onToggleStatus).toHaveBeenCalledWith('needs_refinement');
    });

    it('leaves the trigger unhighlighted while every filter rests at its default', () => {
      renderToolbar();

      expect(screen.getByRole('button', { name: 'Board filters' })).not.toHaveClass(
        'bg-accent-teal/10',
      );
    });

    it.each([
      ['the status filter is narrowed', { isFiltering: true }],
      ['abandoned stories are shown', { showAbandoned: true }],
      ['archived epics are shown', { hasArchivedEpics: true, showArchived: true }],
    ])('highlights the trigger while %s', (_label, overrides) => {
      renderToolbar(overrides);

      // The folded-away controls carry their own teal treatment; the ⋯ inherits it so an
      // active filter is not invisible on a phone.
      expect(screen.getByRole('button', { name: 'Board filters' })).toHaveClass(
        'bg-accent-teal/10',
      );
    });
  });
});
