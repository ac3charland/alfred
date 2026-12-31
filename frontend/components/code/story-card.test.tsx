import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { DRAG_SURFACE_ATTRIBUTE } from '@/lib/dnd/pointer-sensor';
import type { CodeStory } from '@/lib/types';

import { StoryCard } from './story-card';

function makeStory(overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: 'i1',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 42,
    ref: 'ALF-42',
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
    title: 'Wire up the webhook',
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Plumbing',
    epic_ref: 'ALF-1',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

/** A spike story — classified purely by the title prefix. */
function makeSpike(overrides: Partial<CodeStory> = {}): CodeStory {
  return makeStory({ title: 'Spike: outbound notifications via Telegram', ...overrides });
}

/** A bug story — same trick, different prefix. */
function makeBug(overrides: Partial<CodeStory> = {}): CodeStory {
  return makeStory({ title: 'Bug: the capture box keeps its draft after submit', ...overrides });
}

describe('StoryCard', () => {
  it('shows the ref and title', () => {
    render(<StoryCard projectColor="blue" story={makeStory()} />);

    expect(screen.getByText('ALF-42')).toBeInTheDocument();
    expect(screen.getByText('Wire up the webhook')).toBeInTheDocument();
  });

  describe('the ref in the project colour', () => {
    it.each([
      ['blue', 'text-accent-blue'],
      ['amber', 'text-accent-amber'],
      ['green', 'text-accent-green'],
      ['red', 'text-accent-red'],
      ['teal', 'text-accent-teal'],
    ] as const)('tints the ref for a %s project', (projectColor, textClass) => {
      render(<StoryCard projectColor={projectColor} story={makeStory()} />);

      expect(screen.getByText('ALF-42')).toHaveClass(textClass);
    });

    it('wears no other project colour than its own', () => {
      render(<StoryCard projectColor="amber" story={makeStory()} />);

      const ref = screen.getByText('ALF-42');
      expect(ref).not.toHaveClass('text-accent-teal');
      expect(ref).not.toHaveClass('text-accent-blue');
    });

    it('leaves the title in the neutral foreground colour', () => {
      render(<StoryCard projectColor="green" story={makeStory()} />);

      expect(screen.getByText('Wire up the webhook')).toHaveClass('text-foreground');
    });

    it.each(['blocked', 'abandoned'] as const)(
      'still tints the ref of a %s card, whose edge and tag carry the state instead',
      (factory_state) => {
        render(<StoryCard projectColor="red" story={makeStory({ factory_state })} />);

        expect(screen.getByText('ALF-42')).toHaveClass('text-accent-red');
      },
    );
  });

  it('is an activatable button and calls onOpen with the story when clicked', async () => {
    const onOpen = jest.fn();
    const story = makeStory();
    const user = userEvent.setup();
    render(<StoryCard projectColor="blue" story={story} onOpen={onOpen} />);

    // The card body opens the detail modal; query by its accessible name to disambiguate it
    // from the launch button that also renders in this state.
    await user.click(screen.getByRole('button', { name: /open ALF-42/i }));

    expect(onOpen).toHaveBeenCalledWith(story);
  });

  it('renders without an onOpen handler (the click is a no-op)', async () => {
    const user = userEvent.setup();
    render(<StoryCard projectColor="blue" story={makeStory()} />);

    // No throw on click when onOpen is absent.
    const body = screen.getByRole('button', { name: /open ALF-42/i });
    await user.click(body);
    expect(body).toBeInTheDocument();
  });

  it('shows no escape tag for a happy-path story', () => {
    render(
      <StoryCard projectColor="blue" story={makeStory({ factory_state: 'in_development' })} />,
    );

    expect(screen.queryByText(/blocked/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/abandoned/i)).not.toBeInTheDocument();
  });

  it('marks a blocked story with a Blocked tag', () => {
    render(<StoryCard projectColor="blue" story={makeStory({ factory_state: 'blocked' })} />);

    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('marks an abandoned story with an Abandoned tag', () => {
    render(<StoryCard projectColor="blue" story={makeStory({ factory_state: 'abandoned' })} />);

    expect(screen.getByText('Abandoned')).toBeInTheDocument();
  });

  it('exposes the factory state as a data attribute for the board', () => {
    render(<StoryCard projectColor="blue" story={makeStory({ factory_state: 'ready_for_dev' })} />);

    expect(screen.getAllByRole('button')[0]).toHaveAttribute('data-factory-state', 'ready_for_dev');
  });

  it('marks the card body as the lane drag surface, but not its launch buttons', () => {
    // The sensors refuse to lift a drag from a control unless it carries this marker, so
    // without it on the body a card on the board has nowhere to be picked up (ALF-155) — and
    // with it on a launch chip, pressing that chip would start a drag instead of launching.
    render(<StoryCard projectColor="blue" story={makeStory({ factory_state: 'ready_for_dev' })} />);

    const body = screen.getByRole('button', { name: /^open alf-42/i });
    const launch = screen.getByRole('button', { name: /implement in claude code/i });
    expect(body).toHaveAttribute(DRAG_SURFACE_ATTRIBUTE);
    expect(launch).not.toHaveAttribute(DRAG_SURFACE_ATTRIBUTE);
  });

  describe('the "Open Claude Code" action', () => {
    /** The set of states in which NO launch button applies. */
    const noButtonStates = [
      'in_refinement',
      'in_development',
      'ready_for_review',
      'done',
      'blocked',
      'abandoned',
    ] as const;

    it('shows a Refinement button when the story needs refinement', () => {
      render(
        <StoryCard projectColor="blue" story={makeStory({ factory_state: 'needs_refinement' })} />,
      );

      expect(screen.getByRole('button', { name: /refine/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /implement/i })).not.toBeInTheDocument();
    });

    it('shows both Refine and the subordinate Skip to Development in needs_refinement, in that order', () => {
      render(
        <StoryCard projectColor="blue" story={makeStory({ factory_state: 'needs_refinement' })} />,
      );

      const launches = screen.getAllByRole('button', { name: /claude code|skip to development/i });
      expect(launches.map((button) => button.textContent)).toEqual([
        'Refine in Claude Code',
        'Skip to Development',
      ]);
    });

    it('offers no Skip to Development outside needs_refinement', () => {
      render(
        <StoryCard projectColor="blue" story={makeStory({ factory_state: 'ready_for_dev' })} />,
      );

      expect(
        screen.queryByRole('button', { name: /skip to development/i }),
      ).not.toBeInTheDocument();
    });

    it('calls onOpenSession with the bypass phase when Skip to Development is clicked', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const story = makeStory({ factory_state: 'needs_refinement' });
      const user = userEvent.setup();
      render(<StoryCard projectColor="blue" story={story} onOpenSession={onOpenSession} />);

      await user.click(screen.getByRole('button', { name: /skip to development/i }));

      expect(onOpenSession).toHaveBeenCalledWith(story, 'bypass');
    });

    it('shows an Implementation button when the story is ready for dev', () => {
      render(
        <StoryCard projectColor="blue" story={makeStory({ factory_state: 'ready_for_dev' })} />,
      );

      expect(screen.getByRole('button', { name: /implement/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /refine/i })).not.toBeInTheDocument();
    });

    it.each(noButtonStates)('shows no launch button in the %s state', (state) => {
      render(<StoryCard projectColor="blue" story={makeStory({ factory_state: state })} />);

      expect(screen.queryByRole('button', { name: /refine/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /implement/i })).not.toBeInTheDocument();
    });

    it('calls onOpenSession with the story and the refinement phase', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const story = makeStory({ factory_state: 'needs_refinement' });
      const user = userEvent.setup();
      render(<StoryCard projectColor="blue" story={story} onOpenSession={onOpenSession} />);

      await user.click(screen.getByRole('button', { name: /refine/i }));

      expect(onOpenSession).toHaveBeenCalledWith(story, 'refinement');
    });

    it('calls onOpenSession with the implementation phase from ready_for_dev', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const story = makeStory({ factory_state: 'ready_for_dev' });
      const user = userEvent.setup();
      render(<StoryCard projectColor="blue" story={story} onOpenSession={onOpenSession} />);

      await user.click(screen.getByRole('button', { name: /implement/i }));

      expect(onOpenSession).toHaveBeenCalledWith(story, 'implementation');
    });

    it('does not fire the card-level onOpen when the launch button is clicked', async () => {
      const onOpen = jest.fn();
      const onOpenSession = jest.fn(() => Promise.resolve());
      const user = userEvent.setup();
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'needs_refinement' })}
          onOpen={onOpen}
          onOpenSession={onOpenSession}
        />,
      );

      await user.click(screen.getByRole('button', { name: /refine/i }));

      expect(onOpenSession).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
    });

    it('shows a spinner while the launch is in flight and disables the button', async () => {
      // A never-resolving handler keeps the launch pending so the spinner stays visible.
      const onOpenSession = jest.fn().mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'needs_refinement' })}
          onOpenSession={onOpenSession}
        />,
      );

      const launch = screen.getByRole('button', { name: /refine/i });
      await user.click(launch);

      // The spinner has an accessible "Opening" label (queried by name to avoid the toast
      // viewport's status-region collision, per the RTL skill).
      expect(await screen.findByRole('status', { name: /opening/i })).toBeInTheDocument();
      expect(launch).toBeDisabled();
    });

    it('re-enables the button after a failed launch (so the user can retry)', async () => {
      const onOpenSession = jest.fn().mockRejectedValue(new Error('write failed'));
      const user = userEvent.setup();
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'needs_refinement' })}
          onOpenSession={onOpenSession}
        />,
      );

      const launch = screen.getByRole('button', { name: /refine/i });
      await user.click(launch);

      // Settles back to enabled; the spinner is gone.
      await waitFor(() => {
        expect(launch).toBeEnabled();
      });
      expect(screen.queryByRole('status', { name: /opening/i })).not.toBeInTheDocument();
    });
  });

  describe('a spike story', () => {
    it('carries a muted Spike badge immediately after the ref, in every state', () => {
      const { rerender } = render(<StoryCard projectColor="blue" story={makeSpike()} />);
      const badge = screen.getByText('Spike');
      // Position and tone are both requirements: the badge sits right after the ref, and
      // it is the muted pill — it labels a category, so it must not take the accent.
      expect(badge.previousElementSibling).toHaveTextContent('ALF-42');
      expect(badge).toHaveClass('border-border/70', 'text-muted-foreground');

      rerender(
        <StoryCard projectColor="blue" story={makeSpike({ factory_state: 'ready_for_review' })} />,
      );
      expect(screen.getByText('Spike')).toBeInTheDocument();

      rerender(<StoryCard projectColor="blue" story={makeSpike({ factory_state: 'done' })} />);
      expect(screen.getByText('Spike')).toBeInTheDocument();
    });

    it('renders no badge on an ordinary story', () => {
      render(<StoryCard projectColor="blue" story={makeStory()} />);
      expect(screen.queryByText('Spike')).not.toBeInTheDocument();
    });

    it.each(['needs_refinement', 'ready_for_dev'] as const)(
      'offers exactly one launch control in %s — Run spike in Claude Code',
      (factory_state) => {
        render(
          <StoryCard
            projectColor="blue"
            story={makeSpike({ factory_state })}
            onOpenSession={jest.fn()}
          />,
        );

        const launches = screen.getAllByRole('button', {
          name: /claude code|skip to development/i,
        });
        expect(launches.map((button) => button.textContent)).toEqual(['Run spike in Claude Code']);
      },
    );

    it('never offers Refine, Skip to Development or Implement', () => {
      render(<StoryCard projectColor="blue" story={makeSpike()} onOpenSession={jest.fn()} />);

      expect(
        screen.queryByRole('button', { name: /refine in claude code/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /skip to development/i }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /implement/i })).not.toBeInTheDocument();
    });

    it('calls onOpenSession with the spike phase', async () => {
      const onOpenSession = jest.fn();
      const story = makeSpike();
      const user = userEvent.setup();
      render(<StoryCard projectColor="blue" story={story} onOpenSession={onOpenSession} />);

      await user.click(screen.getByRole('button', { name: /run spike in claude code/i }));

      await waitFor(() => {
        expect(onOpenSession).toHaveBeenCalledWith(story, 'spike');
      });
    });

    it('offers nothing to launch once the spike is running or finished', () => {
      for (const factory_state of ['in_development', 'ready_for_review', 'done'] as const) {
        const { unmount } = render(
          <StoryCard projectColor="blue" story={makeSpike({ factory_state })} />,
        );
        expect(screen.queryByRole('button', { name: /claude code/i })).not.toBeInTheDocument();
        unmount();
      }
    });
  });

  describe('a bug story', () => {
    it('carries a muted-red Bug badge immediately after the ref, in every state', () => {
      const { rerender } = render(<StoryCard projectColor="blue" story={makeBug()} />);
      const badge = screen.getByText('Bug');
      // Same position and shape as the Spike badge — the two kinds are one family — and the
      // OUTLINE red, not the filled `destructive` the Abandoned tag wears.
      expect(badge.previousElementSibling).toHaveTextContent('ALF-42');
      expect(badge).toHaveClass('border-destructive/50', 'text-destructive');
      expect(badge).not.toHaveClass('bg-destructive/15');

      rerender(
        <StoryCard projectColor="blue" story={makeBug({ factory_state: 'ready_for_review' })} />,
      );
      expect(screen.getByText('Bug')).toBeInTheDocument();

      rerender(<StoryCard projectColor="blue" story={makeBug({ factory_state: 'done' })} />);
      expect(screen.getByText('Bug')).toBeInTheDocument();
    });

    it('renders no badge on an ordinary story or a spike', () => {
      const { rerender } = render(<StoryCard projectColor="blue" story={makeStory()} />);
      expect(screen.queryByText('Bug')).not.toBeInTheDocument();

      rerender(<StoryCard projectColor="blue" story={makeSpike()} />);
      expect(screen.queryByText('Bug')).not.toBeInTheDocument();
    });

    it.each(['needs_refinement', 'ready_for_dev'] as const)(
      'offers exactly one launch control in %s — Fix bug in Claude Code',
      (factory_state) => {
        render(
          <StoryCard
            projectColor="blue"
            story={makeBug({ factory_state })}
            onOpenSession={jest.fn()}
          />,
        );

        const launches = screen.getAllByRole('button', {
          name: /claude code|skip to development/i,
        });
        expect(launches.map((button) => button.textContent)).toEqual(['Fix bug in Claude Code']);
      },
    );

    it('never offers Refine, Skip to Development or Implement', () => {
      render(<StoryCard projectColor="blue" story={makeBug()} onOpenSession={jest.fn()} />);

      expect(
        screen.queryByRole('button', { name: /refine in claude code/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /skip to development/i }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /implement/i })).not.toBeInTheDocument();
    });

    it('calls onOpenSession with the bug phase', async () => {
      const onOpenSession = jest.fn();
      const story = makeBug();
      const user = userEvent.setup();
      render(<StoryCard projectColor="blue" story={story} onOpenSession={onOpenSession} />);

      await user.click(screen.getByRole('button', { name: /fix bug in claude code/i }));

      await waitFor(() => {
        expect(onOpenSession).toHaveBeenCalledWith(story, 'bug');
      });
    });

    it('offers nothing to launch once the fix is running or finished', () => {
      for (const factory_state of ['in_development', 'ready_for_review', 'done'] as const) {
        const { unmount } = render(
          <StoryCard projectColor="blue" story={makeBug({ factory_state })} />,
        );
        expect(screen.queryByRole('button', { name: /claude code/i })).not.toBeInTheDocument();
        unmount();
      }
    });
  });

  it('says a Claude session filed the story, after its kind, and only then', () => {
    const badge = { name: 'Filed by a Claude session' };
    const { rerender } = render(
      <StoryCard projectColor="blue" story={makeBug({ created_by_agent: true })} />,
    );
    expect(screen.getByText('Bug').nextElementSibling).toBe(screen.getByRole('img', badge));

    rerender(<StoryCard projectColor="blue" story={makeBug()} />);
    expect(screen.queryByRole('img', badge)).not.toBeInTheDocument();
  });

  describe('the "Review PR" chip', () => {
    const REFINEMENT_PR = 'https://github.com/ac3charland/alfred/pull/1';
    const IMPLEMENTATION_PR = 'https://github.com/ac3charland/alfred/pull/2';

    it('links to the refinement PR in the in_refinement state', () => {
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'in_refinement', refinement_pr_url: REFINEMENT_PR })}
        />,
      );

      const link = screen.getByRole('link', { name: /review pr/i });
      expect(link).toHaveAttribute('href', REFINEMENT_PR);
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('links to the implementation PR in the ready_for_review state', () => {
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({
            factory_state: 'ready_for_review',
            implementation_pr_url: IMPLEMENTATION_PR,
          })}
        />,
      );

      const link = screen.getByRole('link', { name: /review pr/i });
      expect(link).toHaveAttribute('href', IMPLEMENTATION_PR);
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('shows no chip in a review state whose PR url is not recorded yet', () => {
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'in_refinement', refinement_pr_url: null })}
        />,
      );

      expect(screen.queryByRole('link', { name: /review pr/i })).not.toBeInTheDocument();
    });

    it('shows no chip outside the review states even when a PR url is populated', () => {
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({
            factory_state: 'in_development',
            refinement_pr_url: REFINEMENT_PR,
            implementation_pr_url: IMPLEMENTATION_PR,
          })}
        />,
      );

      expect(screen.queryByRole('link', { name: /review pr/i })).not.toBeInTheDocument();
    });

    it('does not fire the card-level onOpen when the chip is clicked', async () => {
      const onOpen = jest.fn();
      const user = userEvent.setup();
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'in_refinement', refinement_pr_url: REFINEMENT_PR })}
          onOpen={onOpen}
        />,
      );

      // jsdom does not implement navigation; suppress the "Not implemented" noise from the
      // anchor's default navigation so the click's onOpen behavior is what's under test.
      const link = screen.getByRole('link', { name: /review pr/i });
      link.addEventListener('click', (event) => {
        event.preventDefault();
      });
      await user.click(link);

      expect(onOpen).not.toHaveBeenCalled();
    });

    it('is keyboard-focusable and carries the accent focus ring', () => {
      render(
        <StoryCard
          projectColor="blue"
          story={makeStory({ factory_state: 'in_refinement', refinement_pr_url: REFINEMENT_PR })}
        />,
      );

      const link = screen.getByRole('link', { name: /review pr/i });
      link.focus();
      expect(link).toHaveFocus();
      expect(link).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-accent-blue');
    });
  });
});

describe('StoryCard on touch', () => {
  it('lets the two-line clamp win over `block`', () => {
    render(<StoryCard projectColor="blue" story={makeStory()} />);
    expect(screen.getByText('Wire up the webhook')).toHaveClass(
      'line-clamp-2',
      'touch:[display:-webkit-box]',
      'touch:[overflow-wrap:anywhere]',
    );
  });

  it('spaces the stacked launch chips further apart', () => {
    render(<StoryCard projectColor="blue" story={makeStory()} />);
    expect(screen.getByRole('button', { name: /Refine/ }).parentElement).toHaveClass('touch:gap-2');
  });
});
