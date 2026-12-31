import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import type { BoardLane } from '@/lib/stores/code-store';
import type { CodeStory } from '@/lib/types';

import { Swimlane } from './swimlane';

function makeStory(overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: 'i1',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: 'ALF-1',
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
    code_created_at: '2025-01-01T00:00:00Z',
    code_updated_at: '2025-01-01T00:00:00Z',
    title: 'A story',
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Epic',
    epic_ref: 'ALF-0',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

const LANE: BoardLane = {
  state: 'needs_refinement',
  label: 'Needs Refinement',
  stories: [
    makeStory({ item_id: 'i1', ref: 'ALF-1', title: 'First story' }),
    makeStory({ item_id: 'i2', ref: 'ALF-2', title: 'Second story' }),
  ],
};

/** A lane of `count` distinct cards for `state` (refs ALF-0…), pre-ordered as the store would emit. */
function laneOf(state: BoardLane['state'], label: string, count: number): BoardLane {
  return {
    state,
    label,
    stories: Array.from({ length: count }, (_, index) =>
      makeStory({
        item_id: `${state}-${String(index)}`,
        ref: `ALF-${String(index)}`,
        title: `${label} ${String(index)}`,
      }),
    ),
  };
}

/**
 * The cards a touch screen hides under the lane cap. jsdom applies no CSS, so this reads the
 * class that hides them; `e2e/code-board-lane-cap.spec.ts` proves it on a real phone viewport.
 */
function cappedRefs(lane: HTMLElement): (string | null)[] {
  return within(lane)
    .getAllByRole('button', { name: /^open /i })
    .filter((card) => card.closest(String.raw`.touch\:hidden`) !== null)
    .map((card) => card.getAttribute('aria-label'));
}

/** The aria-labels of the story cards currently rendered in a lane, in order. */
function renderedRefs(lane: HTMLElement): (string | null)[] {
  return within(lane)
    .getAllByRole('button', { name: /^open /i })
    .map((card) => card.getAttribute('aria-label'));
}

describe('Swimlane', () => {
  it('renders the lane label as its accessible name', () => {
    render(<Swimlane projectColor="blue" lane={LANE} epicId="e1" />);

    expect(screen.getByRole('region', { name: 'Needs Refinement' })).toBeInTheDocument();
  });

  it('shows the count of stories in the lane', () => {
    render(<Swimlane projectColor="blue" lane={LANE} epicId="e1" />);

    const lane = screen.getByRole('region', { name: 'Needs Refinement' });
    expect(within(lane).getByText('2')).toBeInTheDocument();
  });

  it('renders a card per story showing ref + title', () => {
    render(<Swimlane projectColor="blue" lane={LANE} epicId="e1" />);

    const lane = screen.getByRole('region', { name: 'Needs Refinement' });
    expect(within(lane).getByText('ALF-1')).toBeInTheDocument();
    expect(within(lane).getByText('First story')).toBeInTheDocument();
    expect(within(lane).getByText('ALF-2')).toBeInTheDocument();
    expect(within(lane).getByText('Second story')).toBeInTheDocument();
  });

  it('tints every card ref in the project colour the lane is given', () => {
    render(<Swimlane projectColor="amber" lane={LANE} epicId="e1" />);

    const lane = screen.getByRole('region', { name: 'Needs Refinement' });
    expect(within(lane).getByText('ALF-1')).toHaveClass('text-accent-amber');
    expect(within(lane).getByText('ALF-2')).toHaveClass('text-accent-amber');
  });

  it('shows an empty placeholder when the lane has no stories', () => {
    render(
      <Swimlane
        projectColor="blue"
        lane={{ state: 'done', label: 'Done', stories: [] }}
        epicId="e1"
      />,
    );

    const lane = screen.getByRole('region', { name: 'Done' });
    expect(within(lane).getByText(/no stories/i)).toBeInTheDocument();
    expect(within(lane).getByText('0')).toBeInTheDocument();
  });

  it('forwards card activation to onOpenStory', async () => {
    const onOpenStory = jest.fn();
    const user = userEvent.setup();
    render(<Swimlane projectColor="blue" lane={LANE} epicId="e1" onOpenStory={onOpenStory} />);

    const lane = screen.getByRole('region', { name: 'Needs Refinement' });
    await user.click(within(lane).getByText('First story'));

    expect(onOpenStory).toHaveBeenCalledWith(
      expect.objectContaining({ item_id: 'i1', ref: 'ALF-1' }),
    );
  });

  describe('the touch lane cap (ALF-391)', () => {
    const lane = laneOf('ready_for_dev', 'Ready for Dev', 6);

    function renderLane(props: Partial<React.ComponentProps<typeof Swimlane>> = {}) {
      render(<Swimlane projectColor="blue" lane={lane} epicId="e1" {...props} />);
      return screen.getByRole('region', { name: 'Ready for Dev' });
    }

    it('hides every card below the 3 highest-priority ones', () => {
      const region = renderLane();

      // The store hands the lane its stories highest priority first.
      expect(cappedRefs(region)).toEqual([
        expect.stringContaining('ALF-3'),
        expect.stringContaining('ALF-4'),
        expect.stringContaining('ALF-5'),
      ]);
      // The count badge still reads the true total.
      expect(within(region).getByText('6')).toBeInTheDocument();
    });

    it('expands to every card and folds back to 3', async () => {
      const user = userEvent.setup();
      const region = renderLane();

      const expand = within(region).getByRole('button', { name: 'Show 3 more' });
      expect(expand).toHaveAttribute('aria-expanded', 'false');
      // The control only exists on a touch screen.
      expect(expand).toHaveClass('hidden', 'touch:inline-flex');
      await user.click(expand);

      expect(cappedRefs(region)).toEqual([]);
      const fold = within(region).getByRole('button', { name: 'Show less' });
      expect(fold).toHaveAttribute('aria-expanded', 'true');
      await user.click(fold);

      expect(cappedRefs(region)).toHaveLength(3);
      expect(within(region).getByRole('button', { name: 'Show 3 more' })).toBeInTheDocument();
    });

    it('scrolls back to the control on folding, never on expanding', async () => {
      // jsdom has no layout, so scrollIntoView is absent; stand one in and read its calls.
      const scrollIntoView = jest.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      const user = userEvent.setup();
      const region = renderLane();

      await user.click(within(region).getByRole('button', { name: 'Show 3 more' }));
      expect(scrollIntoView).not.toHaveBeenCalled();

      const fold = within(region).getByRole('button', { name: 'Show less' });
      await user.click(fold);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
      expect(scrollIntoView.mock.contexts).toEqual([fold]);
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('offers no control when the lane holds 3 or fewer', () => {
      const region = renderLane({ lane: laneOf('ready_for_dev', 'Ready for Dev', 3) });

      expect(cappedRefs(region)).toEqual([]);
      expect(within(region).queryByRole('button', { name: /show/i })).not.toBeInTheDocument();
    });

    it('never hides a blocked card, however low its priority', () => {
      const stories = lane.stories.map((story, index) =>
        index === 4 ? { ...story, factory_state: 'blocked' as const } : story,
      );
      const region = renderLane({ lane: { ...lane, stories } });

      expect(cappedRefs(region)).toEqual([
        expect.stringContaining('ALF-3'),
        expect.stringContaining('ALF-5'),
      ]);
      expect(within(region).getByRole('button', { name: 'Show 2 more' })).toBeInTheDocument();
    });

    it('offers no control when every card below the top 3 is blocked', () => {
      const stories = lane.stories.map((story, index) =>
        index >= 3 ? { ...story, factory_state: 'blocked' as const } : story,
      );
      const region = renderLane({ lane: { ...lane, stories } });

      expect(cappedRefs(region)).toEqual([]);
      expect(within(region).queryByRole('button', { name: /show/i })).not.toBeInTheDocument();
    });

    it('leaves the Done lane to its own collapse', () => {
      render(<Swimlane projectColor="blue" lane={laneOf('done', 'Done', 10)} epicId="e1" />);

      const region = screen.getByRole('region', { name: 'Done' });
      expect(cappedRefs(region)).toEqual([]);
      expect(within(region).getAllByRole('button', { name: /show/i })).toHaveLength(1);
      expect(within(region).getByRole('button', { name: 'Show 5 more' })).toBeInTheDocument();
    });
  });

  describe('the Done lane collapse (ALF-81)', () => {
    it('shows only the latest 3 completed stories with a Show more control', () => {
      render(<Swimlane projectColor="blue" lane={laneOf('done', 'Done', 10)} epicId="e1" />);

      const lane = screen.getByRole('region', { name: 'Done' });
      expect(renderedRefs(lane)).toEqual([
        expect.stringContaining('ALF-0'),
        expect.stringContaining('ALF-1'),
        expect.stringContaining('ALF-2'),
      ]);
      // The count badge still reflects the true total, not the truncated view.
      expect(within(lane).getByText('10')).toBeInTheDocument();
      expect(within(lane).getByRole('button', { name: /show \d+ more/i })).toBeInTheDocument();
    });

    it('reveals 5 more per Show more click, then drops the control once all are shown', async () => {
      const user = userEvent.setup();
      render(<Swimlane projectColor="blue" lane={laneOf('done', 'Done', 10)} epicId="e1" />);

      const lane = screen.getByRole('region', { name: 'Done' });
      expect(renderedRefs(lane)).toHaveLength(3);

      await user.click(within(lane).getByRole('button', { name: /show \d+ more/i }));
      expect(renderedRefs(lane)).toHaveLength(8);

      await user.click(within(lane).getByRole('button', { name: /show \d+ more/i }));
      expect(renderedRefs(lane)).toHaveLength(10);
      expect(
        within(lane).queryByRole('button', { name: /show \d+ more/i }),
      ).not.toBeInTheDocument();
    });

    it('shows all Done stories without a Show more control when there are 3 or fewer', () => {
      render(<Swimlane projectColor="blue" lane={laneOf('done', 'Done', 3)} epicId="e1" />);

      const lane = screen.getByRole('region', { name: 'Done' });
      expect(renderedRefs(lane)).toHaveLength(3);
      expect(
        within(lane).queryByRole('button', { name: /show \d+ more/i }),
      ).not.toBeInTheDocument();
    });

    it('never collapses a non-Done lane on desktop, however many stories it holds', () => {
      render(
        <Swimlane
          projectColor="blue"
          lane={laneOf('in_development', 'In Development', 10)}
          epicId="e1"
        />,
      );

      const region = screen.getByRole('region', { name: 'In Development' });
      expect(within(region).getAllByRole('button', { name: /^open /i })).toHaveLength(10);
      // Its only expand control is the touch cap's, which desktop never displays.
      expect(within(region).getByRole('button', { name: /show \d+ more/i })).toHaveClass('hidden');
    });
  });
});
