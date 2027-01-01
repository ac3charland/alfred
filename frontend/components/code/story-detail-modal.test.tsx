import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import type { LaunchPhase } from '@/lib/code/launch';
import { type WithSpec, specSeeds } from '@/lib/code/spec-fixtures';
import { TOUCH_QUERY } from '@/lib/hooks/use-media-query';
import { CodeProvider, PRIORITY_SYNC_DEBOUNCE_MS, useProjectBoard } from '@/lib/stores/code-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { CodeItem, CodeSessionLink, CodeStory, Epic, Project } from '@/lib/types';

import { StoryDetailModal } from './story-detail-modal';

// react-markdown (and remark-gfm) are pure ESM; jest's default transform ignores
// node_modules, so importing the real package throws "Unexpected token 'export'". Mock the
// seam — render the markdown source into a real container so the test can assert the spec
// TEXT is passed through and rendered. The faithful markdown→HTML rendering (heading/list
// elements) is verified by the Storybook visual snapshot + the Playwright e2e, which run a
// real bundler/browser (no ESM problem). This mocks the dependency, it does not weaken config.
jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children?: string }) => <div data-testid="markdown">{children}</div>,
}));
jest.mock('remark-gfm', () => ({ __esModule: true, default: () => {} }));

// The store calls api-client on the title edit; mock it so nothing hits the network.
jest.mock('@/lib/api-client');
const mockUpdateItem = jest.mocked(api.updateItem);
const mockUpdateCodeState = jest.mocked(api.updateCodeState);
const mockMoveCodeEpic = jest.mocked(api.moveCodeEpic);
const mockMoveCode = jest.mocked(api.moveCode);
const mockMoveCodeInProject = jest.mocked(api.moveCodeInProject);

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
  name: 'Communication Firewall',
  notes: null,
  ref_number: 1,
  ref: 'ALF-1',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

/** Build an epic row, defaulting to an active epic in project p1. */
function makeEpic(id: string, overrides: Partial<Epic> = {}): Epic {
  return { ...EPIC, id, name: `Epic ${id}`, ref: `ALF-${id}`, ...overrides };
}

function makeStory(overrides: Partial<WithSpec<CodeStory>> = {}): WithSpec<CodeStory> {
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
    epic_name: 'Communication Firewall',
    epic_ref: 'ALF-1',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

/** The saved `code_items` row the PATCH route returns, which the store reconciles with. */
function makeSidecar(overrides: Partial<CodeItem> = {}): CodeItem {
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
    created_at: '2025-01-01T00:00:00Z',
    done_at: null,
    updated_at: '2025-02-02T00:00:00Z',
    priority: 1,
    priority_rev: 0,
    ...overrides,
  };
}

/**
 * A harness that re-reads the live story from the store by item_id — exactly how the board
 * mounts the modal (so an optimistic store update, e.g. a title edit, reflects in the modal).
 */
function ModalHarness({
  itemId,
  onOpenSession,
  closable = false,
}: {
  itemId: string;
  onOpenSession: (s: CodeStory, p: LaunchPhase) => void | Promise<void>;
  /** Let a dismiss really close the modal (the provider stays mounted), as on the board. */
  closable?: boolean;
}) {
  const board = useProjectBoard('p1');
  const [dismissed, setDismissed] = React.useState(false);
  const live = board.activeEpics
    .flatMap((b) => [...b.lanes.flatMap((l) => l.stories), ...b.abandonedStories])
    .find((s) => s.item_id === itemId);
  return (
    <StoryDetailModal
      story={live ?? null}
      open={live !== undefined && !dismissed}
      onOpenChange={(next) => {
        // Opt-in: Escape in an inner editor also reports a dismiss, which most tests ignore.
        if (closable) setDismissed(!next);
      }}
      onOpenSession={onOpenSession}
    />
  );
}

function renderModal(
  story: CodeStory,
  options: {
    onOpenSession?: (s: CodeStory, p: LaunchPhase) => void | Promise<void>;
    project?: Project;
    sessions?: CodeSessionLink[];
  } = {},
) {
  const onOpenSession = options.onOpenSession ?? jest.fn(() => Promise.resolve());
  const utils = render(
    <ToastProvider>
      <CodeProvider
        initialProjects={[options.project ?? PROJECT]}
        initialEpics={[EPIC]}
        initialStories={[story]}
        initialFinished={['all']}
        initialSpecs={specSeeds([story])}
        initialSessions={options.sessions}
      >
        <ModalHarness itemId={story.item_id ?? ''} onOpenSession={onOpenSession} />
      </CodeProvider>
    </ToastProvider>,
  );
  // Portaled content lives on document.body — query the dialog from there (RTL skill).
  const dialog = within(screen.getByRole('dialog'));
  return { ...utils, dialog, onOpenSession };
}

/** Render the modal with other stories seeded alongside it (for the priority rank flags). */
function renderModalWithPeers(story: CodeStory, peers: CodeStory[], closable = false) {
  render(
    <ToastProvider>
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={[EPIC]}
        initialStories={[story, ...peers]}
        initialFinished={['all']}
        initialSpecs={specSeeds([story, ...peers])}
      >
        <ModalHarness
          itemId={story.item_id ?? ''}
          onOpenSession={jest.fn(() => Promise.resolve())}
          closable={closable}
        />
      </CodeProvider>
    </ToastProvider>,
  );
  return within(screen.getByRole('dialog'));
}

/** Render the modal with a custom set of seeded epics (for the move-to-epic dropdown). */
function renderModalWithEpics(story: CodeStory, epics: Epic[]) {
  render(
    <ToastProvider>
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={epics}
        initialStories={[story]}
        initialFinished={['all']}
        initialSpecs={specSeeds([story])}
      >
        <ModalHarness
          itemId={story.item_id ?? ''}
          onOpenSession={jest.fn(() => Promise.resolve())}
        />
      </CodeProvider>
    </ToastProvider>,
  );
  return within(screen.getByRole('dialog'));
}

/** A spike story — classified purely by the title prefix, nothing persisted. */
function makeSpike(overrides: Partial<WithSpec<CodeStory>> = {}): WithSpec<CodeStory> {
  return makeStory({ title: 'Spike: outbound notifications via Telegram', ...overrides });
}

/** A bug story — same trick, different prefix. */
function makeBug(overrides: Partial<WithSpec<CodeStory>> = {}): WithSpec<CodeStory> {
  return makeStory({ title: 'Bug: the capture box keeps its draft after submit', ...overrides });
}

describe('StoryDetailModal', () => {
  it('renders nothing visible when closed', () => {
    render(
      <ToastProvider>
        <CodeProvider
          initialProjects={[PROJECT]}
          initialEpics={[EPIC]}
          initialStories={[]}
          initialFinished={['all']}
        >
          <StoryDetailModal
            story={null}
            open={false}
            onOpenChange={jest.fn()}
            onOpenSession={jest.fn()}
          />
        </CodeProvider>
      </ToastProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it("opens as the centred card on a wide screen, with today's eyebrow headings and controls", () => {
    const { dialog } = renderModal(makeStory({ notes: 'A note', factory_state: 'ready_for_dev' }));

    expect(screen.getByRole('dialog')).toHaveClass('rounded-2xl', 'max-w-2xl');
    // The eyebrow headings (small grey capitals) stay a desktop thing.
    expect(dialog.getByRole('heading', { name: 'Notes' })).toHaveClass(
      'text-xs',
      'uppercase',
      'text-muted-foreground',
    );
    // The four labelled priority buttons and the manual controls are still in the body.
    expect(dialog.getByRole('button', { name: /top of project/i })).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: /^block$/i })).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /more story actions/i })).not.toBeInTheDocument();
    // The full launch wording, in the header.
    expect(dialog.getByRole('button', { name: 'Implement in Claude Code' })).toBeInTheDocument();
  });

  it('shows the ref, title, breadcrumb, and the state chip', () => {
    const { dialog } = renderModal(makeStory());

    expect(dialog.getByText('ALF-42')).toBeInTheDocument();
    expect(dialog.getByText('Wire up the webhook')).toBeInTheDocument();
    expect(dialog.getByText(/Alfred/)).toBeInTheDocument();
    expect(dialog.getByText(/Communication Firewall/)).toBeInTheDocument();
    // Target the chip specifically — the status dropdown's trigger shows the same label.
    expect(
      dialog.getByText('Needs Refinement', { selector: '[data-factory-state]' }),
    ).toBeInTheDocument();
  });

  it("tints the ref in the project's colour, as its card on the board is", () => {
    // No pick: the first-created project's slot colour.
    const { dialog, unmount } = renderModal(makeStory());
    expect(dialog.getByText('ALF-42')).toHaveClass('text-accent-blue');
    unmount();

    // A stored pick wins over the slot.
    const picked = renderModal(makeStory(), { project: { ...PROJECT, color: 'green' } });
    expect(picked.dialog.getByText('ALF-42')).toHaveClass('text-accent-green');
    expect(picked.dialog.getByText('ALF-42')).not.toHaveClass('text-accent-teal');
  });

  it('gives the close button a ≥44px tap target on touch, compact otherwise', () => {
    // The dismiss is the shared DialogCloseButton, so the modal inherits the target rather than
    // carrying its own copy: touch:h-11/w-11 = 44px; a fine pointer keeps the compact box.
    const { dialog } = renderModal(makeStory());

    expect(dialog.getByRole('button', { name: 'Close' })).toHaveClass(
      'h-auto',
      'w-auto',
      'p-1',
      'touch:h-11',
      'touch:w-11',
    );
  });

  describe('inline title edit', () => {
    it('PATCHes the item and reflects the new title in the store', async () => {
      mockUpdateItem.mockResolvedValue({ title: 'Renamed' } as never);
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory());

      await user.click(dialog.getByText('Wire up the webhook'));
      const input = dialog.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Renamed');
      await user.click(dialog.getByRole('button', { name: /confirm title/i }));

      expect(mockUpdateItem).toHaveBeenCalledWith('i1', { title: 'Renamed' });
      await waitFor(() => {
        expect(dialog.getByText('Renamed')).toBeInTheDocument();
      });
    });

    it('reverts to view mode on Escape without saving', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory());

      await user.click(dialog.getByText('Wire up the webhook'));
      await user.type(dialog.getByRole('textbox', { name: /edit title/i }), 'x');
      await user.keyboard('{Escape}');

      expect(mockUpdateItem).not.toHaveBeenCalled();
      expect(dialog.getByText('Wire up the webhook')).toBeInTheDocument();
    });
  });

  describe('spec body', () => {
    it('renders the spec markdown (via react-markdown) when present', () => {
      const { dialog } = renderModal(
        makeStory({
          factory_state: 'ready_for_dev',
          spec_markdown: '# The spec\n\n- item one\n- item two',
          spec_path: 'docs/specs/ALF-42.md',
          spec_sha: 'abc123',
        }),
      );

      const md = dialog.getByTestId('markdown');
      // The markdown SOURCE is handed to react-markdown for rendering.
      expect(md).toHaveTextContent('# The spec');
      expect(md).toHaveTextContent('item one');
    });

    it('renders an HTML-document spec in a sandboxed iframe (not via react-markdown)', () => {
      const html =
        '<!doctype html><html><head><title>ALF-42</title></head><body><h1>The plan</h1></body></html>';
      const { dialog } = renderModal(
        makeStory({
          factory_state: 'ready_for_dev',
          spec_markdown: html,
          spec_path: 'docs/specs/ALF-42.html',
          spec_sha: 'abc123',
        }),
      );

      const frame = dialog.getByTestId('spec-html');
      // The whole snapshot is handed to the frame's srcDoc so its own CSS/SVG renders in isolation.
      expect(frame).toHaveAttribute('srcdoc', html);
      // Sandboxed with no allow-scripts, so any <script> in the committed spec stays inert.
      expect(frame).toHaveAttribute('sandbox', '');
      // It is NOT routed through the markdown renderer.
      expect(dialog.queryByTestId('markdown')).not.toBeInTheDocument();
    });

    it('builds the View-in-repo link from owner/name + sha + path', () => {
      const { dialog } = renderModal(
        makeStory({
          factory_state: 'ready_for_dev',
          spec_markdown: '# spec',
          spec_path: 'docs/specs/ALF-42.md',
          spec_sha: 'deadbeef',
        }),
      );

      const link = dialog.getByRole('link', { name: /view in repo/i });
      expect(link).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/blob/deadbeef/docs/specs/ALF-42.md',
      );
    });

    it('falls back to a "no spec yet" note when spec_markdown is null', () => {
      const { dialog } = renderModal(makeStory({ spec_markdown: null, spec_path: null }));

      expect(dialog.queryByTestId('markdown')).not.toBeInTheDocument();
      expect(dialog.getByText(/no spec yet/i)).toBeInTheDocument();
    });

    it('titles the section Spec on an ordinary story, with the refinement-PR empty copy', () => {
      // The other half of the spike's Findings swap: an ordinary story must keep BOTH the
      // heading and the copy naming a spec, or the ternary could be dropped unnoticed.
      const { dialog } = renderModal(makeStory({ spec_markdown: null, spec_path: null }));

      expect(dialog.getByRole('heading', { name: 'Spec' })).toBeInTheDocument();
      expect(dialog.queryByRole('heading', { name: 'Findings' })).not.toBeInTheDocument();
      expect(
        dialog.getByText('No spec yet. The refinement PR writes it when it merges.'),
      ).toBeInTheDocument();
    });

    it('names the spec, not findings, when the path is recorded but the snapshot is missing', () => {
      const { dialog } = renderModal(
        makeStory({ spec_markdown: null, spec_path: 'docs/specs/ALF-42.html', spec_sha: 'abc' }),
      );

      expect(dialog.getByText(/no spec snapshot yet/i)).toBeInTheDocument();
    });

    it('frames an .html spec that opens with no doctype', () => {
      const html = '<meta charset="utf-8">\n<h1>The plan</h1>';
      const { dialog } = renderModal(
        makeStory({ spec_markdown: html, spec_path: 'docs/specs/BMX-14.html', spec_sha: 'abc' }),
      );

      expect(dialog.getByTestId('spec-html')).toHaveAttribute('srcdoc', html);
      expect(dialog.queryByTestId('markdown')).not.toBeInTheDocument();
    });

    it('gives the rendered frame an accessible name naming the document', () => {
      const html = '<!doctype html><html><body><h1>The plan</h1></body></html>';
      const { dialog } = renderModal(
        makeStory({ spec_markdown: html, spec_path: 'docs/specs/ALF-42.html', spec_sha: 'abc' }),
      );

      expect(dialog.getByTitle('Rendered spec')).toBe(dialog.getByTestId('spec-html'));
    });
  });

  describe('PR links', () => {
    it('shows the refinement and implementation PR links when present', () => {
      const { dialog } = renderModal(
        makeStory({
          factory_state: 'done',
          refinement_pr_url: 'https://github.com/ac3charland/alfred/pull/1',
          implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/2',
        }),
      );

      expect(dialog.getByRole('link', { name: /refinement pr/i })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/pull/1',
      );
      expect(dialog.getByRole('link', { name: /implementation pr/i })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/pull/2',
      );
    });

    it('omits PR links when the urls are null', () => {
      const { dialog } = renderModal(makeStory());
      expect(dialog.queryByRole('link', { name: /pr$/i })).not.toBeInTheDocument();
    });
  });

  describe('the primary launch action', () => {
    // Match the launch button by its full label so it doesn't collide with anything else in
    // the modal that mentions a refinement state.
    const refineButton = /refine in claude/i;
    const implementButton = /implement in claude/i;

    it('shows the Refine button in needs_refinement and reuses onOpenSession', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const user = userEvent.setup();
      const story = makeStory({ factory_state: 'needs_refinement' });
      const { dialog } = renderModal(story, { onOpenSession });

      const button = dialog.getByRole('button', { name: refineButton });
      await user.click(button);

      expect(onOpenSession).toHaveBeenCalledWith(story, 'refinement');
    });

    it('shows the Implement button in ready_for_dev', () => {
      const { dialog } = renderModal(makeStory({ factory_state: 'ready_for_dev' }));

      expect(dialog.getByRole('button', { name: implementButton })).toBeInTheDocument();
      expect(dialog.queryByRole('button', { name: refineButton })).not.toBeInTheDocument();
    });

    it('shows the subordinate Skip to Development button in needs_refinement', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const user = userEvent.setup();
      const story = makeStory({ factory_state: 'needs_refinement' });
      const { dialog } = renderModal(story, { onOpenSession });

      await user.click(dialog.getByRole('button', { name: /skip to development/i }));

      expect(onOpenSession).toHaveBeenCalledWith(story, 'bypass');
    });

    it.each(['in_refinement', 'in_development', 'ready_for_review', 'done'] as const)(
      'hides the launch button in the %s state',
      (state) => {
        const { dialog } = renderModal(makeStory({ factory_state: state }));
        expect(dialog.queryByRole('button', { name: refineButton })).not.toBeInTheDocument();
        expect(dialog.queryByRole('button', { name: implementButton })).not.toBeInTheDocument();
      },
    );
  });

  describe('the "Needs refinement" mark', () => {
    const mark = /needs refinement/i;

    it('renders with the story’s current value', () => {
      const checked = renderModal(makeStory({ requires_refinement: true }));
      expect(checked.dialog.getByRole('checkbox', { name: mark })).toBeChecked();
      checked.unmount();

      const cleared = renderModal(
        makeStory({ factory_state: 'ready_for_dev', requires_refinement: false }),
      );
      expect(cleared.dialog.getByRole('checkbox', { name: mark })).not.toBeChecked();
    });

    it('parks a needs_refinement story in Ready for Dev, with no tab opened', async () => {
      mockUpdateCodeState.mockResolvedValue(
        makeSidecar({ factory_state: 'ready_for_dev', requires_refinement: false }),
      );
      const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await user.click(dialog.getByRole('checkbox', { name: mark }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'ready_for_dev', {
        requires_refinement: false,
      });
      // The launch button behind the modal swaps from Refine to Implement…
      await waitFor(() => {
        expect(dialog.getByRole('button', { name: /implement in claude/i })).toBeInTheDocument();
      });
      // …and unlike Skip to Development, nothing opened.
      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('re-checking it sends a spec-less ready_for_dev story back to Needs Refinement', async () => {
      mockUpdateCodeState.mockResolvedValue(
        makeSidecar({ factory_state: 'needs_refinement', requires_refinement: true }),
      );
      const user = userEvent.setup();
      const { dialog } = renderModal(
        makeStory({ factory_state: 'ready_for_dev', requires_refinement: false }),
      );

      await user.click(dialog.getByRole('checkbox', { name: mark }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'needs_refinement', {
        requires_refinement: true,
      });
    });

    it('records the mark without moving a story in another state', async () => {
      mockUpdateCodeState.mockResolvedValue(
        makeSidecar({ factory_state: 'ready_for_review', requires_refinement: false }),
      );
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'ready_for_review' }));

      await user.click(dialog.getByRole('checkbox', { name: mark }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'ready_for_review', {
        requires_refinement: false,
      });
    });

    it('restores the box when the write fails', async () => {
      mockUpdateCodeState.mockRejectedValue(new Error('patch failed'));
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await user.click(dialog.getByRole('checkbox', { name: mark }));

      await waitFor(() => {
        expect(dialog.getByRole('checkbox', { name: mark })).toBeChecked();
      });
      expect(dialog.getByRole('button', { name: /refine in claude/i })).toBeInTheDocument();
    });
  });

  describe('a spike story', () => {
    it('marks the header with the Spike badge, immediately after the state chip', () => {
      const { dialog } = renderModal(makeSpike());
      const badge = dialog.getByText('Spike');
      expect(badge).toBeInTheDocument();
      // Position is the requirement, not mere presence: the badge sits in the ref/state row,
      // right after the state chip — a badge rendered anywhere else in the dialog is a bug.
      expect(badge.previousElementSibling).toHaveTextContent('Needs Refinement');
      expect(badge.previousElementSibling?.previousElementSibling).toHaveTextContent('ALF-42');
    });

    it('renders no badge on an ordinary story', () => {
      const { dialog } = renderModal(makeStory());
      expect(dialog.queryByText('Spike')).not.toBeInTheDocument();
    });

    it('offers exactly one launch button — Run spike in Claude Code', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const story = makeSpike({ factory_state: 'needs_refinement' });
      const { dialog } = renderModal(story, { onOpenSession });

      const launches = dialog.getAllByRole('button', { name: /claude code|skip to development/i });
      expect(launches.map((button) => button.textContent)).toEqual(['Run spike in Claude Code']);

      await userEvent
        .setup()
        .click(dialog.getByRole('button', { name: /run spike in claude code/i }));
      await waitFor(() => {
        expect(onOpenSession).toHaveBeenCalledWith(
          expect.objectContaining({ ref: story.ref }),
          'spike',
        );
      });
    });

    it('renders no "Needs refinement" checkbox — a spike is never refined', () => {
      const { dialog } = renderModal(makeSpike());
      expect(dialog.queryByRole('checkbox', { name: /needs refinement/i })).not.toBeInTheDocument();
    });

    it('still renders the checkbox on an ordinary story', () => {
      const { dialog } = renderModal(makeStory());
      expect(dialog.getByRole('checkbox', { name: /needs refinement/i })).toBeInTheDocument();
    });

    it('titles the document section Findings, with its own empty copy', () => {
      const { dialog } = renderModal(makeSpike({ spec_markdown: null, spec_path: null }));

      expect(dialog.getByText('Findings')).toBeInTheDocument();
      expect(dialog.queryByText('Spec')).not.toBeInTheDocument();
      expect(
        dialog.getByText('No findings yet. The spike PR writes them when it merges.'),
      ).toBeInTheDocument();
    });

    it('names findings, not a spec, when the path is recorded but the snapshot is missing', () => {
      const { dialog } = renderModal(
        makeSpike({
          spec_path: 'docs/spikes/ALF-42-telegram.html',
          spec_sha: 'abc',
          spec_markdown: null,
        }),
      );

      expect(dialog.getByText(/no findings snapshot yet/i)).toBeInTheDocument();
      expect(dialog.getByRole('link', { name: /view in repo/i })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/blob/abc/docs/spikes/ALF-42-telegram.html',
      );
    });

    it('renders the merged findings in the same sandboxed frame the specs use', () => {
      const html = '<!doctype html><html><body><h1>ALF-42 — spike findings</h1></body></html>';
      const { dialog } = renderModal(
        makeSpike({
          factory_state: 'done',
          spec_markdown: html,
          spec_path: 'docs/spikes/ALF-42-telegram.html',
          spec_sha: 'abc',
        }),
      );

      const frame = dialog.getByTestId('spec-html');
      expect(frame).toHaveAttribute('srcdoc', html);
      // The heading drives the frame's accessible name too, so a spike's frame is "findings".
      expect(dialog.getByTitle('Rendered findings')).toBe(frame);
    });

    it('labels the recorded PR "Spike PR" rather than "Implementation PR"', () => {
      const { dialog } = renderModal(
        makeSpike({
          factory_state: 'ready_for_review',
          implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/9',
        }),
      );

      expect(dialog.getByRole('link', { name: /spike pr/i })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/pull/9',
      );
      expect(dialog.queryByRole('link', { name: /implementation pr/i })).not.toBeInTheDocument();
    });
  });

  describe('a bug story', () => {
    it('marks the header with the Bug badge, immediately after the state chip', () => {
      const { dialog } = renderModal(makeBug());
      const badge = dialog.getByText('Bug');
      expect(badge.previousElementSibling).toHaveTextContent('Needs Refinement');
      expect(badge.previousElementSibling?.previousElementSibling).toHaveTextContent('ALF-42');
      // The outline red, matching the Spike badge's shape and differing only in hue.
      expect(badge).toHaveClass('border-destructive/50', 'text-destructive');
    });

    it('renders no badge on an ordinary story', () => {
      const { dialog } = renderModal(makeStory());
      expect(dialog.queryByText('Bug')).not.toBeInTheDocument();
    });

    it('offers exactly one launch button — Fix bug in Claude Code', async () => {
      const onOpenSession = jest.fn(() => Promise.resolve());
      const story = makeBug({ factory_state: 'needs_refinement' });
      const { dialog } = renderModal(story, { onOpenSession });

      const launches = dialog.getAllByRole('button', { name: /claude code|skip to development/i });
      expect(launches.map((button) => button.textContent)).toEqual(['Fix bug in Claude Code']);

      await userEvent
        .setup()
        .click(dialog.getByRole('button', { name: /fix bug in claude code/i }));
      await waitFor(() => {
        expect(onOpenSession).toHaveBeenCalledWith(
          expect.objectContaining({ ref: story.ref }),
          'bug',
        );
      });
    });

    it('renders no "Needs refinement" checkbox — a bug is never refined', () => {
      const { dialog } = renderModal(makeBug());
      expect(dialog.queryByRole('checkbox', { name: /needs refinement/i })).not.toBeInTheDocument();
    });

    it('says no spec is coming, rather than promising a refinement PR that never opens', () => {
      const { dialog } = renderModal(makeBug({ spec_markdown: null, spec_path: null }));

      expect(dialog.getByText('Spec')).toBeInTheDocument();
      expect(
        dialog.getByText('No spec — a bug goes straight to a fix. The fix PR is the whole record.'),
      ).toBeInTheDocument();
      expect(
        dialog.queryByText('No spec yet. The refinement PR writes it when it merges.'),
      ).not.toBeInTheDocument();
    });

    it('labels the recorded PR "Fix PR" rather than "Implementation PR"', () => {
      const { dialog } = renderModal(
        makeBug({
          factory_state: 'ready_for_review',
          implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/9',
        }),
      );

      expect(dialog.getByRole('link', { name: /fix pr/i })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/pull/9',
      );
      expect(dialog.queryByRole('link', { name: /implementation pr/i })).not.toBeInTheDocument();
    });
  });

  describe('the epic move dropdown', () => {
    const ROUTING = makeEpic('e2', { name: 'Routing', ref: 'ALF-2' });
    const ARCHIVED = makeEpic('e3', {
      name: 'Archived Epic',
      ref: 'ALF-3',
      archived_at: '2026-02-01T00:00:00Z',
    });
    const OTHER_PROJECT = makeEpic('e4', {
      name: 'Other Project Epic',
      ref: 'RLP-1',
      project_id: 'p2',
    });

    it('lists the other active same-project epics (not the current/archived/other-project ones)', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithEpics(makeStory(), [EPIC, ROUTING, ARCHIVED, OTHER_PROJECT]);

      await user.click(dialog.getByRole('button', { name: /change epic/i }));
      await screen.findByRole('menu');

      // The one valid candidate is offered…
      expect(screen.getByRole('menuitem', { name: /Routing/i })).toBeInTheDocument();
      // …and the archived, other-project, and current epics are not.
      expect(screen.queryByRole('menuitem', { name: /Archived Epic/i })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('menuitem', { name: /Other Project Epic/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('menuitem', { name: /Communication Firewall/i }),
      ).not.toBeInTheDocument();
    });

    it('moves the story to the chosen epic (PATCHes epic_id by ref)', async () => {
      mockMoveCodeEpic.mockResolvedValue({
        epic_id: 'e2',
        updated_at: '2026-02-02T00:00:00Z',
      } as never);
      const user = userEvent.setup();
      const dialog = renderModalWithEpics(makeStory(), [EPIC, ROUTING]);

      await user.click(dialog.getByRole('button', { name: /change epic/i }));
      await screen.findByRole('menu');
      // Radix portals set pointer-events:none on the body, so select via the keyboard.
      await user.keyboard('[ArrowDown][Enter]');

      expect(mockMoveCodeEpic).toHaveBeenCalledWith('ALF-42', 'e2');
    });

    it('renders the epic as plain text (no dropdown) when the project has no other active epic', () => {
      const dialog = renderModalWithEpics(makeStory(), [EPIC]);

      expect(dialog.getByText('Communication Firewall')).toBeInTheDocument();
      expect(dialog.queryByRole('button', { name: /change epic/i })).not.toBeInTheDocument();
    });
  });

  describe('notes editor', () => {
    it('shows "Add notes…" affordance when story has no notes', () => {
      const { dialog } = renderModal(makeStory({ notes: null }));

      expect(dialog.getByText('Add notes…')).toBeInTheDocument();
      expect(dialog.queryByRole('textbox', { name: /edit notes/i })).not.toBeInTheDocument();
    });

    it('shows existing notes as text when present', () => {
      const { dialog } = renderModal(makeStory({ notes: 'Needs auth header' }));

      expect(dialog.getByText('Needs auth header')).toBeInTheDocument();
      expect(dialog.queryByRole('textbox', { name: /edit notes/i })).not.toBeInTheDocument();
    });

    it('clicking the affordance enters edit mode with the textarea', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: null }));

      await user.click(dialog.getByText('Add notes…'));

      expect(dialog.getByRole('textbox', { name: /edit notes/i })).toBeInTheDocument();
    });

    it('Save calls updateStoryNotes with the trimmed value', async () => {
      mockUpdateItem.mockResolvedValue({ notes: 'Check the logs' } as never);
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: null }));

      await user.click(dialog.getByText('Add notes…'));
      await user.type(dialog.getByRole('textbox', { name: /edit notes/i }), '  Check the logs  ');
      await user.click(dialog.getByRole('button', { name: /save/i }));

      expect(mockUpdateItem).toHaveBeenCalledWith('i1', { notes: 'Check the logs' });
    });

    it('⌘+Enter calls updateStoryNotes without reaching for the Save button', async () => {
      mockUpdateItem.mockResolvedValue({ notes: 'Check the logs' } as never);
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: null }));

      await user.click(dialog.getByText('Add notes…'));
      await user.type(dialog.getByRole('textbox', { name: /edit notes/i }), 'Check the logs');
      await user.keyboard('{Meta>}{Enter}{/Meta}');

      expect(mockUpdateItem).toHaveBeenCalledWith('i1', { notes: 'Check the logs' });
    });

    it('Save with empty text sends null (clearing notes)', async () => {
      mockUpdateItem.mockResolvedValue({ notes: null } as never);
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: 'Remove me' }));

      await user.click(dialog.getByText('Remove me'));
      const textarea = dialog.getByRole('textbox', { name: /edit notes/i });
      await user.clear(textarea);
      await user.click(dialog.getByRole('button', { name: /save/i }));

      expect(mockUpdateItem).toHaveBeenCalledWith('i1', { notes: null });
    });

    it('Save is a no-op when the value is unchanged', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: 'Original' }));

      await user.click(dialog.getByText('Original'));
      await user.click(dialog.getByRole('button', { name: /save/i }));

      expect(mockUpdateItem).not.toHaveBeenCalled();
    });

    it('Cancel exits edit mode without saving and restores the displayed notes', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: 'Keep me' }));

      await user.click(dialog.getByText('Keep me'));
      const textarea = dialog.getByRole('textbox', { name: /edit notes/i });
      await user.clear(textarea);
      await user.type(textarea, 'changed');
      await user.click(dialog.getByRole('button', { name: /cancel/i }));

      expect(mockUpdateItem).not.toHaveBeenCalled();
      expect(dialog.getByText('Keep me')).toBeInTheDocument();
    });

    it('Escape exits edit mode without saving', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: 'Keep me' }));

      await user.click(dialog.getByText('Keep me'));
      await user.keyboard('{Escape}');

      expect(mockUpdateItem).not.toHaveBeenCalled();
      expect(dialog.getByText('Keep me')).toBeInTheDocument();
    });

    it('a rejected save rolls back the displayed notes', async () => {
      mockUpdateItem.mockRejectedValue(new Error('Network error'));
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ notes: 'Original' }));

      await user.click(dialog.getByText('Original'));
      const textarea = dialog.getByRole('textbox', { name: /edit notes/i });
      await user.clear(textarea);
      await user.type(textarea, 'Changed');
      await user.click(dialog.getByRole('button', { name: /save/i }));

      await waitFor(() => {
        expect(dialog.getByText('Original')).toBeInTheDocument();
      });
    });
  });

  describe('priority controls', () => {
    /** The four jump buttons, by accessible name. */
    const TOP_OF_PROJECT = /top of project/i;
    const BOTTOM_OF_PROJECT = /bottom of project/i;
    const TOP_OF_BACKLOG = /top of backlog/i;
    const BOTTOM_OF_BACKLOG = /bottom of backlog/i;

    beforeEach(() => {
      // An empty reconcile keeps the optimistic priority — these tests assert the CALL and the
      // optimistic re-rank, not the server's chosen number.
      mockMoveCode.mockResolvedValue([]);
      mockMoveCodeInProject.mockResolvedValue([]);
    });

    it('offers all four Backlog jumps under a Priority heading', () => {
      const dialog = renderModalWithPeers(makeStory({ priority: 2 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 1 }),
        makeStory({ item_id: 'i3', ref: 'ALF-44', priority: 3 }),
      ]);

      expect(dialog.getByRole('heading', { name: /priority/i })).toBeInTheDocument();
      expect(dialog.getByRole('button', { name: TOP_OF_PROJECT })).toBeEnabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_PROJECT })).toBeEnabled();
      expect(dialog.getByRole('button', { name: TOP_OF_BACKLOG })).toBeEnabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG })).toBeEnabled();
    });

    it('disables every jump when the story is the only one in the Backlog', () => {
      const { dialog } = renderModal(makeStory());

      expect(dialog.getByRole('button', { name: TOP_OF_PROJECT })).toBeDisabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_PROJECT })).toBeDisabled();
      expect(dialog.getByRole('button', { name: TOP_OF_BACKLOG })).toBeDisabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG })).toBeDisabled();
    });

    it('disables only the project jump when the story leads its project but another ranks above', () => {
      const dialog = renderModalWithPeers(makeStory({ priority: 1 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 2 }),
        makeStory({ item_id: 'i3', ref: 'RLP-1', project_id: 'p2', epic_id: 'e2', priority: 0 }),
      ]);

      expect(dialog.getByRole('button', { name: TOP_OF_PROJECT })).toBeDisabled();
      expect(dialog.getByRole('button', { name: TOP_OF_BACKLOG })).toBeEnabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_PROJECT })).toBeEnabled();
      expect(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG })).toBeEnabled();
    });

    it('ranks against outstanding work only — a done story above it does not hold the top slot', () => {
      const dialog = renderModalWithPeers(makeStory({ priority: 1 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 0, factory_state: 'done' }),
        makeStory({ item_id: 'i3', ref: 'ALF-44', priority: 2 }),
      ]);

      // The done story keeps priority 0 but is hidden from the Backlog, so ALF-42 still leads.
      expect(dialog.getByRole('button', { name: TOP_OF_PROJECT })).toBeDisabled();
      expect(dialog.getByRole('button', { name: TOP_OF_BACKLOG })).toBeDisabled();
    });

    it('jumps to the top of the project, calling moveCodeInProject', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithPeers(makeStory({ priority: 2 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 1 }),
      ]);

      await user.click(dialog.getByRole('button', { name: TOP_OF_PROJECT }));

      // The optimistic re-rank lands instantly, so the button it just satisfied disables.
      expect(dialog.getByRole('button', { name: TOP_OF_PROJECT })).toBeDisabled();
      expect(mockMoveCode).not.toHaveBeenCalled();
      // Only the network SYNC is debounced, so the call lands after a short delay.
      await waitFor(() => {
        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-42', true);
      });
    });

    it('jumps to the bottom of the project, calling moveCodeInProject', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithPeers(makeStory({ priority: 1 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 2 }),
      ]);

      await user.click(dialog.getByRole('button', { name: BOTTOM_OF_PROJECT }));

      expect(dialog.getByRole('button', { name: BOTTOM_OF_PROJECT })).toBeDisabled();
      expect(mockMoveCode).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-42', false);
      });
    });

    it('jumps to the top of the whole Backlog, calling moveCode', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithPeers(makeStory({ priority: 2 }), [
        makeStory({ item_id: 'i3', ref: 'RLP-1', project_id: 'p2', epic_id: 'e2', priority: 1 }),
      ]);

      await user.click(dialog.getByRole('button', { name: TOP_OF_BACKLOG }));

      expect(dialog.getByRole('button', { name: TOP_OF_BACKLOG })).toBeDisabled();
      expect(mockMoveCodeInProject).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(mockMoveCode).toHaveBeenCalledWith('ALF-42', true);
      });
    });

    it('jumps to the bottom of the whole Backlog, calling moveCode', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithPeers(makeStory({ priority: 1 }), [
        makeStory({ item_id: 'i3', ref: 'RLP-1', project_id: 'p2', epic_id: 'e2', priority: 2 }),
      ]);

      await user.click(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG }));

      expect(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG })).toBeDisabled();
      expect(mockMoveCodeInProject).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(mockMoveCode).toHaveBeenCalledWith('ALF-42', false);
      });
    });

    it('coalesces a burst of clicks into ONE network call', async () => {
      const user = userEvent.setup();
      const dialog = renderModalWithPeers(makeStory({ priority: 2 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 1 }),
        makeStory({ item_id: 'i3', ref: 'ALF-44', priority: 3 }),
      ]);

      await user.click(dialog.getByRole('button', { name: TOP_OF_BACKLOG }));
      await user.click(dialog.getByRole('button', { name: BOTTOM_OF_BACKLOG }));

      // The LATEST direction wins; the intermediate jump never reaches the server.
      await waitFor(() => {
        expect(mockMoveCode).toHaveBeenCalledWith('ALF-42', false);
      });
      expect(mockMoveCode).toHaveBeenCalledTimes(1);
    });

    it('still syncs a jump when the modal closes inside the sync pause', async () => {
      // The queue's timer lives in the CodeProvider, not the controls: unmounting them must not
      // cancel the write (the older, component-owned debounce did).
      jest.useFakeTimers();
      try {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        const dialog = renderModalWithPeers(
          makeStory({ priority: 2 }),
          [makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 1 })],
          true,
        );

        await user.click(dialog.getByRole('button', { name: TOP_OF_PROJECT }));
        await user.click(dialog.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(mockMoveCodeInProject).not.toHaveBeenCalled();

        await act(async () => {
          await jest.advanceTimersByTimeAsync(PRIORITY_SYNC_DEBOUNCE_MS);
        });

        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-42', true);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('manual controls (fallback)', () => {
    beforeEach(() => {
      mockUpdateCodeState.mockResolvedValue({
        factory_state: 'in_refinement',
        blocked_reason: null,
        blocked_from: null,
        updated_at: '2025-02-02T00:00:00Z',
      } as never);
    });

    const statusTrigger = /change status/i;

    it('shows the current status on the dropdown trigger', () => {
      const { dialog } = renderModal(makeStory({ factory_state: 'ready_for_dev' }));

      expect(dialog.getByRole('button', { name: statusTrigger })).toHaveTextContent(
        'Ready for Dev',
      );
    });

    it('offers every happy-path status in board order, marking the current one', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'ready_for_dev' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');

      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Needs Refinement',
        'In Refinement',
        'Ready for Dev',
        'In Development',
        'Agent Review',
        'Ready for Review',
        'Done',
      ]);
      expect(screen.getByRole('menuitem', { name: 'Ready for Dev' })).toHaveAttribute(
        'aria-current',
        'true',
      );
      expect(screen.getByRole('menuitem', { name: 'Done' })).not.toHaveAttribute('aria-current');
    });

    it('moves the story to any status picked from the dropdown', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');
      // Radix portals set pointer-events:none on the body, so select via the keyboard —
      // six steps down from the trigger lands on the sixth lane, Ready for Review.
      await user.keyboard(`${'[ArrowDown]'.repeat(6)}[Enter]`);

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'ready_for_review', {});
    });

    it.each([
      ['a spike', makeSpike],
      ['a bug', makeBug],
    ])('disables the two refinement lanes for %s (ALF-215)', async (_name, make) => {
      const user = userEvent.setup();
      const { dialog } = renderModal(make({ factory_state: 'ready_for_dev' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Needs Refinement' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.getByRole('menuitem', { name: 'In Refinement' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      // Every other lane stays one pick away.
      expect(screen.getByRole('menuitem', { name: 'In Development' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });

    it('leaves both refinement lanes pickable on an ordinary story', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'ready_for_dev' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Needs Refinement' })).not.toHaveAttribute(
        'aria-disabled',
      );
      expect(screen.getByRole('menuitem', { name: 'In Refinement' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });

    it('writes nothing when a disabled refinement lane is picked on a bug', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeBug({ factory_state: 'ready_for_dev' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');
      await user.click(screen.getByRole('menuitem', { name: 'Needs Refinement' }));

      expect(mockUpdateCodeState).not.toHaveBeenCalled();
    });

    it('writes nothing when the story is already in the picked status', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');

      expect(mockUpdateCodeState).not.toHaveBeenCalled();
    });

    it('moves a blocked story back onto the happy path, clearing the reason', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(
        makeStory({ factory_state: 'blocked', blocked_reason: 'waiting on API' }),
      );
      const trigger = dialog.getByRole('button', { name: statusTrigger });

      expect(trigger).toHaveTextContent('Blocked');

      await user.click(trigger);
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');

      // The reason travels with the transition — the route only forwards the key when present,
      // so a pick that omitted it would leave the story unblocked but still carrying "waiting
      // on API".
      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'needs_refinement', {
        blocked_reason: null,
      });
    });

    it('leaves the reason key out of a move between happy-path lanes', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'in_refinement' }));

      await user.click(dialog.getByRole('button', { name: statusTrigger }));
      await screen.findByRole('menu');
      await user.keyboard('[ArrowDown][Enter]');

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'needs_refinement', {});
    });

    it('Block opens a reason field and sets blocked + the reason', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'in_development' }));

      await user.click(dialog.getByRole('button', { name: /^block$/i }));
      await user.type(dialog.getByLabelText(/why is this blocked/i), 'waiting on API');
      await user.click(dialog.getByRole('button', { name: /confirm block/i }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'blocked', {
        blocked_reason: 'waiting on API',
      });
    });

    it('Abandon sets the abandoned state', async () => {
      const user = userEvent.setup();
      const { dialog } = renderModal(makeStory({ factory_state: 'in_refinement' }));

      await user.click(dialog.getByRole('button', { name: /abandon/i }));

      // The store's updateCodeState defaults `extra` to {} before calling the api client.
      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'abandoned', {});
    });

    // ALF-136: `blocked_from` gives a blocked story somewhere to go back to. Without it, Block
    // was one-way — Advance/Revert are both disabled off the happy path, so the only exit was
    // Abandon.
    describe('Unblock', () => {
      it('returns the story to the state it was blocked from and clears the reason', async () => {
        const user = userEvent.setup();
        const { dialog } = renderModal(
          makeStory({
            factory_state: 'blocked',
            blocked_from: 'in_development',
            blocked_reason: 'waiting on API',
          }),
        );

        await user.click(dialog.getByRole('button', { name: /unblock to in development/i }));

        expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'in_development', {
          blocked_reason: null,
        });
      });

      it('falls back to the first state for a story with no recorded origin', async () => {
        const user = userEvent.setup();
        const { dialog } = renderModal(makeStory({ factory_state: 'blocked', blocked_from: null }));

        await user.click(dialog.getByRole('button', { name: /unblock to needs refinement/i }));

        expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'needs_refinement', {
          blocked_reason: null,
        });
      });

      it('is offered only while the story is blocked', () => {
        const happy = renderModal(makeStory({ factory_state: 'in_development' }));
        expect(happy.dialog.queryByRole('button', { name: /unblock/i })).not.toBeInTheDocument();
        happy.unmount();

        const gone = renderModal(makeStory({ factory_state: 'abandoned' }));
        expect(gone.dialog.queryByRole('button', { name: /unblock/i })).not.toBeInTheDocument();
      });
    });
  });
});

/** The sheet's scrolling body / pinned footer, which the tests reach by their data hooks. */
function region(name: 'body' | 'footer') {
  const found = screen
    .getByRole('dialog')
    .querySelector(name === 'body' ? '[data-sheet-body]' : '[data-sheet-footer]');
  if (found === null) throw new Error(`the sheet has no ${name}`);
  return within(found as HTMLElement);
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) => {
  await user.click(screen.getByRole('button', { name }));
  await screen.findByRole('menu');
};

async function pickBlock(user: ReturnType<typeof userEvent.setup>) {
  await openMenu(user, 'More story actions');
  await user.click(screen.getByRole('menuitem', { name: 'Block…' }));
  return screen.findByRole('textbox', { name: /why is this blocked/i });
}

const withSpec = (spec: string) =>
  makeStory({
    factory_state: 'ready_for_dev',
    spec_markdown: spec,
    spec_path: 'docs/specs/ALF-42.md',
    spec_sha: 'abc123',
  });

describe('StoryDetailModal on a phone', () => {
  const originalMatchMedia = globalThis.matchMedia;

  beforeEach(() => {
    // Only the phone query matches; jest.setup stubs every other query to `false`.
    globalThis.matchMedia = (query: string) =>
      Object.assign(originalMatchMedia(query), { matches: query === TOUCH_QUERY });
    mockMoveCode.mockResolvedValue([]);
    mockMoveCodeInProject.mockResolvedValue([]);
    mockUpdateCodeState.mockResolvedValue({
      factory_state: 'in_refinement',
      blocked_reason: null,
      blocked_from: null,
      updated_at: '2025-02-02T00:00:00Z',
    } as never);
  });

  afterEach(() => {
    globalThis.matchMedia = originalMatchMedia;
  });

  describe('touch targets', () => {
    it('gives the epic breadcrumb and the PR links a 44px row', () => {
      renderModalWithEpics(makeStory({ refinement_pr_url: 'https://github.com/a/b/pull/1' }), [
        EPIC,
        { ...EPIC, id: 'e2', name: 'Capture', ref: 'ALF-2' },
      ]);
      expect(screen.getByRole('button', { name: 'Change epic' })).toHaveClass(
        'touch:min-h-11',
        'touch:text-left',
      );
      expect(screen.getByRole('link', { name: 'Refinement PR' })).toHaveClass('touch:min-h-11');
      expect(screen.getByRole('button', { name: 'More story actions' })).toHaveClass('touch:w-11');
    });
  });

  describe('the sheet', () => {
    it('fills the screen instead of floating as a card', () => {
      renderModal(makeStory());

      const sheet = screen.getByRole('dialog');
      expect(sheet).toHaveClass('fixed', 'inset-x-0', 'flex', 'flex-col');
      expect(sheet).not.toHaveClass('rounded-2xl', 'max-w-2xl');
    });

    it('pins the ref, state chip, kind badge and × in a header above the scrolling body', () => {
      renderModal(makeSpike({ factory_state: 'ready_for_dev' }));

      const header = screen.getByRole('dialog').querySelector('[data-sheet-header]');
      if (header === null) throw new Error('the sheet has no header');
      const inHeader = within(header as HTMLElement);
      expect(inHeader.getByText('ALF-42')).toBeInTheDocument();
      expect(inHeader.getByText('Ready for Dev')).toBeInTheDocument();
      expect(inHeader.getByText('Spike')).toBeInTheDocument();
      expect(inHeader.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      // Not inside the scroller: it stays put while the body scrolls.
      expect(region('body').queryByText('ALF-42')).not.toBeInTheDocument();
    });

    it('scrolls the title, breadcrumb, PR link, notes and spec together', () => {
      renderModal(
        makeStory({
          notes: 'A note',
          refinement_pr_url: 'https://github.com/o/r/pull/1',
          factory_state: 'ready_for_dev',
        }),
      );

      const body = region('body');
      expect(body.getByRole('heading', { name: 'Wire up the webhook' })).toBeInTheDocument();
      expect(body.getByText(/Communication Firewall/)).toBeInTheDocument();
      expect(body.getByRole('link', { name: 'Refinement PR' })).toBeInTheDocument();
      expect(body.getByText('A note')).toBeInTheDocument();
      expect(body.getByRole('heading', { name: 'Spec' })).toBeInTheDocument();
    });

    it('carries no priority or "Move this story" section: those live in the bar', () => {
      const { dialog } = renderModal(makeStory());

      expect(dialog.queryByRole('heading', { name: /priority/i })).not.toBeInTheDocument();
      expect(dialog.queryByRole('heading', { name: /move this story/i })).not.toBeInTheDocument();
    });
  });

  describe('section headings', () => {
    it('reads as 14px semibold foreground in sentence case, not small grey capitals', () => {
      renderModal(makeStory({ notes: 'A note' }));

      for (const name of ['Notes', 'Spec']) {
        const heading = screen.getByRole('heading', { name });
        expect(heading).toHaveClass('text-sm', 'font-semibold', 'text-foreground');
        expect(heading).not.toHaveClass('uppercase', 'text-xs', 'text-muted-foreground');
      }
    });

    it('steps the title up to text-xl', () => {
      renderModal(makeStory());

      expect(screen.getByRole('heading', { name: 'Wire up the webhook' })).toHaveClass('text-xl');
    });

    it('names a spike’s document Findings, in the same style', () => {
      renderModal(makeSpike());

      expect(screen.getByRole('heading', { name: 'Findings' })).toHaveClass(
        'text-sm',
        'text-foreground',
      );
    });
  });

  describe('the action bar', () => {
    it.each([
      ['a ready-for-dev story', makeStory({ factory_state: 'ready_for_dev' }), 'Implement'],
      ['a needs-refinement story', makeStory({ factory_state: 'needs_refinement' }), 'Refine'],
      ['a spike', makeSpike({ factory_state: 'needs_refinement' }), 'Run spike'],
      ['a bug', makeBug({ factory_state: 'ready_for_dev' }), 'Fix bug'],
    ])('launches %s with the short label', (_name, story, label) => {
      renderModal(story);

      expect(region('footer').getByRole('button', { name: label })).toBeInTheDocument();
      expect(screen.queryByText(/in claude code/i)).not.toBeInTheDocument();
    });

    it('starts the launch phase when the launch button is tapped', async () => {
      const user = userEvent.setup();
      const story = makeStory({ factory_state: 'ready_for_dev' });
      const { onOpenSession } = renderModal(story);

      await user.click(region('footer').getByRole('button', { name: 'Implement' }));

      expect(onOpenSession).toHaveBeenCalledWith(
        expect.objectContaining({ ref: 'ALF-42' }),
        'implementation',
      );
    });

    it('holds status, priority and ⋯ after the launch button', () => {
      renderModal(makeStory({ factory_state: 'ready_for_dev' }));

      const footer = region('footer');
      expect(
        footer.getByRole('button', { name: /change status \(currently ready for dev\)/i }),
      ).toHaveTextContent('Ready for Dev');
      expect(footer.getByRole('button', { name: 'Priority' })).toBeInTheDocument();
      expect(footer.getByRole('button', { name: 'More story actions' })).toBeInTheDocument();
    });

    it('has no launch button where no phase is offered, and keeps the rest', () => {
      renderModal(makeStory({ factory_state: 'in_development' }));

      const footer = region('footer');
      expect(footer.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
        'Change status (currently In Development)',
        'Priority',
        'More story actions',
      ]);
    });

    it('carries the bottom safe-area inset', () => {
      renderModal(makeStory());

      const bar = region('footer')
        .getByRole('button', { name: 'More story actions' })
        .closest('[data-action-bar]');
      expect(bar).toHaveClass('pb-[max(1rem,env(safe-area-inset-bottom))]');
    });

    it('moves the story to the status picked from the bar', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_refinement' }));

      await openMenu(user, /change status/i);
      await user.click(screen.getByRole('menuitem', { name: 'Ready for Dev' }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'ready_for_dev', {});
    });
  });

  describe('the Priority menu', () => {
    it('lists the four jumps with their disabled states', async () => {
      const user = userEvent.setup();
      // Leads its project and ranks above everything else in the Backlog.
      renderModalWithPeers(makeStory({ priority: 1 }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 2 }),
      ]);

      await openMenu(user, 'Priority');

      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Top of project',
        'Bottom of project',
        'Top of backlog',
        'Bottom of backlog',
      ]);
      expect(screen.getByRole('menuitem', { name: 'Top of project' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.getByRole('menuitem', { name: 'Top of backlog' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.getByRole('menuitem', { name: 'Bottom of project' })).not.toHaveAttribute(
        'aria-disabled',
      );
      expect(screen.getByRole('menuitem', { name: 'Bottom of backlog' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });

    it.each([
      ['Top of project', mockMoveCodeInProject, true],
      ['Bottom of project', mockMoveCodeInProject, false],
      ['Top of backlog', mockMoveCode, true],
      ['Bottom of backlog', mockMoveCode, false],
    ])('%s calls the same store action as the desktop button', async (label, mock, toTop) => {
      const user = userEvent.setup();
      renderModalWithPeers(makeStory({ priority: 2 }), [
        makeStory({ item_id: 'i1b', ref: 'ALF-40', priority: 1 }),
        makeStory({ item_id: 'i3', ref: 'ALF-44', priority: 3 }),
      ]);

      await openMenu(user, 'Priority');
      await user.click(screen.getByRole('menuitem', { name: label }));

      await waitFor(() => {
        expect(mock).toHaveBeenCalledWith('ALF-42', toTop);
      });
    });
  });

  describe('a Priority jump when an editor opens straight after', () => {
    it('still reaches the server: the action bar steps aside but is not torn down', async () => {
      const user = userEvent.setup();
      renderModalWithPeers(makeStory({ priority: 2, notes: 'A note' }), [
        makeStory({ item_id: 'i2', ref: 'ALF-43', priority: 1 }),
      ]);

      await openMenu(user, 'Priority');
      await user.click(screen.getByRole('menuitem', { name: 'Top of project' }));
      // Well inside the sync debounce: the bar disappears while the commit is still pending.
      await user.click(region('body').getByText('A note'));

      await waitFor(() => {
        expect(mockMoveCodeInProject).toHaveBeenCalledWith('ALF-42', true);
      });
    });
  });

  describe('the ⋯ menu', () => {
    const blockedIn = { factory_state: 'blocked', blocked_from: 'in_development' } as const;

    it.each([
      [
        'a needs-refinement story',
        makeStory({ factory_state: 'needs_refinement' }),
        ['Skip to dev', 'Needs refinement', 'Block…', 'Abandon'],
        1,
      ],
      [
        'a story in any other lane',
        makeStory({ factory_state: 'in_development' }),
        ['Needs refinement', 'Block…', 'Abandon'],
        1,
      ],
      [
        'a blocked story',
        makeStory(blockedIn),
        ['Needs refinement', 'Unblock to In Development', 'Abandon'],
        1,
      ],
      [
        'an abandoned story',
        makeStory({ factory_state: 'abandoned' }),
        ['Needs refinement', 'Block…'],
        1,
      ],
      ['a spike', makeSpike({ factory_state: 'needs_refinement' }), ['Block…', 'Abandon'], 0],
      ['a bug', makeBug({ factory_state: 'ready_for_dev' }), ['Block…', 'Abandon'], 0],
    ])('lists, for %s, its items in order', async (_name, story, items, dividers) => {
      const user = userEvent.setup();
      renderModal(story);

      await openMenu(user, 'More story actions');

      // Items, checkbox items and dividers together, in DOM order: the menu's text is its items'.
      expect(screen.getByRole('menu')).toHaveTextContent(new RegExp(`^${items.join('')}$`));
      expect(screen.queryAllByRole('separator')).toHaveLength(dividers);
    });

    it('puts the divider between the story properties and the moves', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await openMenu(user, 'More story actions');

      const separator = screen.getByRole('separator');
      const mark = screen.getByRole('menuitemcheckbox', { name: 'Needs refinement' });
      const block = screen.getByRole('menuitem', { name: 'Block…' });
      expect(
        mark.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        separator.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('reflects the refinement mark on the Needs refinement item', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'ready_for_dev', requires_refinement: false }));

      await openMenu(user, 'More story actions');

      expect(screen.getByRole('menuitemcheckbox', { name: 'Needs refinement' })).not.toBeChecked();
    });

    it('toggles Needs refinement, parking the story in Ready for Dev with no tab opened', async () => {
      mockUpdateCodeState.mockResolvedValue(
        makeSidecar({ factory_state: 'ready_for_dev', requires_refinement: false }),
      );
      const openSpy = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await openMenu(user, 'More story actions');
      await user.click(screen.getByRole('menuitemcheckbox', { name: 'Needs refinement' }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'ready_for_dev', {
        requires_refinement: false,
      });
      // The bar's launch button swaps from Refine to Implement, and nothing opened.
      await waitFor(() => {
        expect(region('footer').getByRole('button', { name: 'Implement' })).toBeInTheDocument();
      });
      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('offers Skip to dev on a needs-refinement story and launches the bypass phase', async () => {
      const user = userEvent.setup();
      const { onOpenSession } = renderModal(makeStory({ factory_state: 'needs_refinement' }));

      await openMenu(user, 'More story actions');
      await user.click(screen.getByRole('menuitem', { name: 'Skip to dev' }));

      expect(onOpenSession).toHaveBeenCalledWith(
        expect.objectContaining({ ref: 'ALF-42' }),
        'bypass',
      );
    });

    it('Abandon sets the abandoned state', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_refinement' }));

      await openMenu(user, 'More story actions');
      await user.click(screen.getByRole('menuitem', { name: 'Abandon' }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'abandoned', {});
    });

    it('Unblock returns the story to where it was blocked from, clearing the reason', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ ...blockedIn, blocked_reason: 'waiting on API' }));

      await openMenu(user, 'More story actions');
      await user.click(screen.getByRole('menuitem', { name: 'Unblock to In Development' }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'in_development', {
        blocked_reason: null,
      });
    });
  });

  describe('Block…', () => {
    it('opens the reason editor at the end of the body and focuses it', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development' }));

      const reason = await pickBlock(user);

      expect(region('body').getByRole('textbox', { name: /why is this blocked/i })).toBe(reason);
      // Focus lands a task after the menu has closed and let go of it.
      await waitFor(() => {
        expect(reason).toHaveFocus();
      });
    });

    it('draws Cancel and Confirm block in the footer, in place of the action bar', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development' }));

      await pickBlock(user);

      const footer = region('footer');
      expect(footer.getByRole('button', { name: 'Confirm block' })).toBeInTheDocument();
      expect(footer.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(footer.queryByRole('button', { name: 'More story actions' })).not.toBeInTheDocument();
      // Not inside the scrolling body, where it could cover the text.
      expect(
        region('body').queryByRole('button', { name: 'Confirm block' }),
      ).not.toBeInTheDocument();
    });

    it('grows the reason editor to fit rather than scrolling inside it', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development' }));

      const reason = await pickBlock(user);

      expect(reason).toHaveClass('overflow-hidden');
    });

    it('sets blocked and the reason on Confirm block, then brings the bar back', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development' }));

      const reason = await pickBlock(user);
      await user.type(reason, 'waiting on API');
      await user.click(region('footer').getByRole('button', { name: 'Confirm block' }));

      expect(mockUpdateCodeState).toHaveBeenCalledWith('ALF-42', 'blocked', {
        blocked_reason: 'waiting on API',
      });
      await waitFor(() => {
        expect(
          region('footer').getByRole('button', { name: 'More story actions' }),
        ).toBeInTheDocument();
      });
    });

    it('Cancel closes the editor and brings the bar back without writing', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development' }));

      await pickBlock(user);
      await user.click(region('footer').getByRole('button', { name: 'Cancel' }));

      expect(
        screen.queryByRole('textbox', { name: /why is this blocked/i }),
      ).not.toBeInTheDocument();
      expect(
        region('footer').getByRole('button', { name: 'More story actions' }),
      ).toBeInTheDocument();
      expect(mockUpdateCodeState).not.toHaveBeenCalled();
    });
  });

  describe('the notes editor', () => {
    it('shows the note in a tinted, tappable well with a pencil', () => {
      renderModal(makeStory({ notes: 'A note' }));

      const well = region('body').getByRole('button', { name: /a note/i });
      expect(well).toHaveClass('rounded-md', 'bg-secondary/35');
      expect(well.querySelector('svg')).toBeInTheDocument();
    });

    it('opens four rows tall, growing to fit, with Save and Cancel in the footer', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ notes: 'A note' }));

      await user.click(region('body').getByText('A note'));

      const textarea = region('body').getByRole('textbox', { name: /edit notes/i });
      expect(textarea).toHaveAttribute('rows', '4');
      expect(textarea).toHaveClass('overflow-hidden');
      const footer = region('footer');
      expect(footer.getByRole('button', { name: 'Save' })).toBeInTheDocument();
      expect(footer.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      // The bar gives the footer up while the editor is open…
      expect(footer.queryByRole('button', { name: 'More story actions' })).not.toBeInTheDocument();
      // …and Save/Cancel are not in the scrolling body, where they could cover the text.
      expect(region('body').queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    });

    it('saves the trimmed note from the footer and brings the action bar back', async () => {
      mockUpdateItem.mockResolvedValue({ notes: 'Check the logs' } as never);
      const user = userEvent.setup();
      renderModal(makeStory({ notes: null }));

      await user.click(region('body').getByText('Add notes…'));
      await user.type(
        region('body').getByRole('textbox', { name: /edit notes/i }),
        '  Check the logs  ',
      );
      await user.click(region('footer').getByRole('button', { name: 'Save' }));

      expect(mockUpdateItem).toHaveBeenCalledWith('i1', { notes: 'Check the logs' });
      expect(
        region('footer').getByRole('button', { name: 'More story actions' }),
      ).toBeInTheDocument();
    });

    it('Cancel and Escape both close the editor and bring the action bar back', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ notes: 'Keep me' }));

      await user.click(region('body').getByText('Keep me'));
      await user.click(region('footer').getByRole('button', { name: 'Cancel' }));
      expect(
        region('footer').getByRole('button', { name: 'More story actions' }),
      ).toBeInTheDocument();

      await user.click(region('body').getByText('Keep me'));
      await user.keyboard('{Escape}');
      expect(
        region('footer').getByRole('button', { name: 'More story actions' }),
      ).toBeInTheDocument();
      expect(mockUpdateItem).not.toHaveBeenCalled();
    });

    it('opening it closes an open block-reason editor: one editor at a time', async () => {
      const user = userEvent.setup();
      renderModal(makeStory({ factory_state: 'in_development', notes: 'A note' }));
      await openMenu(user, 'More story actions');
      await user.click(screen.getByRole('menuitem', { name: 'Block…' }));
      await screen.findByRole('textbox', { name: /why is this blocked/i });

      await user.click(region('body').getByText('A note'));

      expect(
        screen.queryByRole('textbox', { name: /why is this blocked/i }),
      ).not.toBeInTheDocument();
      expect(region('footer').getByRole('button', { name: 'Save' })).toBeInTheDocument();
      expect(
        region('footer').queryByRole('button', { name: 'Confirm block' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('the spec row', () => {
    const MARKDOWN = '# Inbound filter spec\n\nDefault-deny everything.';
    const HTML =
      '<!doctype html><html><head><title>ALF-42 — inbound filter</title></head><body><p>hi</p></body></html>';

    it('shows a document row titled from the spec, not the spec itself', () => {
      renderModal(withSpec(MARKDOWN));

      const row = region('body').getByRole('button', { name: /inbound filter spec/i });
      expect(row).toHaveTextContent('Tap to read full-screen');
      // The document is not inlined into the sheet.
      expect(screen.queryByTestId('markdown')).not.toBeInTheDocument();
      expect(screen.queryByTestId('spec-html')).not.toBeInTheDocument();
    });

    it('titles an HTML spec from its <title>', () => {
      renderModal(withSpec(HTML));

      expect(
        region('body').getByRole('button', { name: /ALF-42 — inbound filter/ }),
      ).toBeInTheDocument();
    });

    it('keeps View in repo beside the heading', () => {
      renderModal(withSpec(MARKDOWN));

      expect(region('body').getByRole('link', { name: 'View in repo' })).toHaveAttribute(
        'href',
        'https://github.com/ac3charland/alfred/blob/abc123/docs/specs/ALF-42.md',
      );
    });

    it('opens the spec full-screen over the sheet, and closing it returns focus to the row', async () => {
      const user = userEvent.setup();
      renderModal(withSpec(MARKDOWN));
      const row = region('body').getByRole('button', { name: /inbound filter spec/i });

      await user.click(row);

      const reader = await screen.findByRole('dialog', { name: 'Inbound filter spec' });
      expect(within(reader).getByTestId('markdown')).toHaveTextContent('Default-deny everything.');
      expect(reader).toHaveClass('inset-0', 'h-[100dvh]');

      await user.click(within(reader).getByRole('button', { name: 'Close' }));

      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', { name: 'Inbound filter spec' }),
        ).not.toBeInTheDocument();
      });
      expect(row).toHaveFocus();
    });

    it('returns focus to the row even when the tap never focused it, as in Safari', async () => {
      const user = userEvent.setup();
      renderModal(withSpec(MARKDOWN));
      const row = region('body').getByRole('button', { name: /inbound filter spec/i });

      // `fireEvent.click` does not focus the button, so the reader opens with nothing to go back to.
      fireEvent.click(row);
      const reader = await screen.findByRole('dialog', { name: 'Inbound filter spec' });
      expect(row).not.toHaveFocus();
      await user.click(within(reader).getByRole('button', { name: 'Close' }));

      await waitFor(() => {
        expect(row).toHaveFocus();
      });
    });

    it('opens an HTML spec in its isolated frame, filling the screen', async () => {
      const user = userEvent.setup();
      renderModal(withSpec(HTML));

      await user.click(region('body').getByRole('button', { name: /ALF-42 — inbound filter/ }));

      const frame = await screen.findByTestId('spec-html');
      expect(frame).toHaveAttribute('sandbox', '');
      expect(frame).toHaveClass('h-full', 'w-full');
      expect(frame).not.toHaveClass('h-[28rem]');
    });

    it('frames an .html spec that opens with no doctype', async () => {
      const user = userEvent.setup();
      const html = '<meta charset="utf-8">\n<title>BMX-14 — colors</title>\n<p>hi</p>';
      renderModal(makeStory({ spec_markdown: html, spec_path: 'docs/specs/BMX-14.html' }));

      await user.click(region('body').getByRole('button', { name: /BMX-14 — colors/ }));

      expect(await screen.findByTestId('spec-html')).toHaveAttribute('srcdoc', html);
    });

    it('says so when there is no snapshot, instead of showing an empty row', () => {
      renderModal(makeStory({ spec_markdown: null }));

      expect(region('body').getByText(/no spec yet/i)).toBeInTheDocument();
      expect(region('body').queryByText('Tap to read full-screen')).not.toBeInTheDocument();
    });

    it('reads Findings for a spike', () => {
      renderModal(makeSpike({ spec_markdown: MARKDOWN, spec_path: 'docs/spikes/ALF-42.md' }));

      expect(region('body').getByRole('heading', { name: 'Findings' })).toBeInTheDocument();
      expect(
        region('body').getByRole('button', { name: /inbound filter spec/i }),
      ).toBeInTheDocument();
    });
  });
});

/** A local instant, so its local rendering is the same in every zone the suite runs in. */
function local(day: number, hour: number, minute: number): string {
  return new Date(2026, 10, day, hour, minute).toISOString();
}

/** The links of the open detail's Sessions section: text (spaces normalised), href, target, rel. */
function sessionLinks() {
  const section = screen.getByRole('heading', { name: 'Sessions' }).closest('section');
  if (section === null) throw new Error('no Sessions section');
  return within(section)
    .getAllByRole('link')
    .map((link) => ({
      name: link.textContent.replaceAll(/\s+/gu, ' '),
      href: link.getAttribute('href'),
      target: link.getAttribute('target'),
      rel: link.getAttribute('rel'),
    }));
}

describe('StoryDetailModal session links', () => {
  const originalMatchMedia = globalThis.matchMedia;

  afterEach(() => {
    globalThis.matchMedia = originalMatchMedia;
  });

  // The story is ALF-42 in ac3charland/alfred, under the epic ALF-1.
  const SESSIONS: CodeSessionLink[] = [
    {
      session_id: 'session_refine',
      ref: 'ALF-42',
      repo: 'ac3charland/alfred',
      launch_lane: 'refinement',
      session_created_at: local(20, 15, 2),
    },
    {
      session_id: 'session_untimed',
      ref: 'ALF-42',
      repo: 'ac3charland/alfred',
      launch_lane: null,
      session_created_at: null,
    },
    {
      session_id: 'session_build',
      ref: 'ALF-42',
      repo: 'ac3charland/alfred',
      launch_lane: 'implementation',
      session_created_at: local(21, 9, 14),
    },
    // Neither of these is this story's: the same ref in another repo, and the epic's own session.
    {
      session_id: 'session_elsewhere',
      ref: 'ALF-42',
      repo: 'ac3charland/realplay',
      launch_lane: 'bug',
      session_created_at: local(22, 8, 0),
    },
    {
      session_id: 'session_epic',
      ref: 'ALF-1',
      repo: 'ac3charland/alfred',
      launch_lane: 'epic-refinement',
      session_created_at: local(22, 8, 0),
    },
  ];

  const EXPECTED = [
    ['Implementation session Nov 21, 9:14 AM', 'session_build'],
    ['Refinement session Nov 20, 3:02 PM', 'session_refine'],
    ['Session', 'session_untimed'],
  ] as const;

  it.each([
    ['the dialog', false],
    ['the phone sheet', true],
  ])('lists every session of the story newest first, each opening it, in %s', (_name, phone) => {
    globalThis.matchMedia = (query: string) =>
      Object.assign(originalMatchMedia(query), { matches: phone && query === TOUCH_QUERY });
    const { dialog } = renderModal(makeStory(), { sessions: SESSIONS });

    expect(sessionLinks()).toEqual(
      EXPECTED.map(([name, id]) => ({
        name,
        href: `https://claude.ai/code/${id}`,
        target: '_blank',
        rel: 'noreferrer',
      })),
    );
    for (const [name] of EXPECTED) {
      expect(dialog.getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it('places Sessions after the notes and before the spec', () => {
    const { dialog } = renderModal(
      makeStory({
        factory_state: 'ready_for_dev',
        spec_markdown: '# Plan',
        spec_path: 'docs/x.md',
      }),
      { sessions: SESSIONS },
    );
    const headings = dialog.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings.indexOf('Sessions')).toBe(headings.indexOf('Notes') + 1);
    expect(headings.indexOf('Spec')).toBeGreaterThan(headings.indexOf('Sessions'));
  });

  it('has no Sessions section when the story has none', () => {
    const { dialog } = renderModal(makeStory(), { sessions: SESSIONS.slice(3) });
    expect(dialog.queryByRole('heading', { name: 'Sessions' })).not.toBeInTheDocument();
  });
});

describe('a story a Claude session filed', () => {
  const originalMatchMedia = globalThis.matchMedia;
  const FILED = { created_by_agent: true, source_session_id: 'session_01Filed' };
  const BADGE = { name: 'Filed by a Claude session' };
  const LINK = { name: 'Filed by Claude session' };

  afterEach(() => {
    globalThis.matchMedia = originalMatchMedia;
  });

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('wears the badge and links the filing session on %s', (_layout, isPhone) => {
    globalThis.matchMedia = (query: string) =>
      Object.assign(originalMatchMedia(query), { matches: isPhone && query === TOUCH_QUERY });
    const { dialog } = renderModal(makeStory(FILED), {
      sessions: [
        {
          session_id: 'session_01Worked',
          ref: 'ALF-42',
          repo: 'ac3charland/alfred',
          launch_lane: 'refinement',
          session_created_at: '2026-07-20T15:02:00Z',
        },
      ],
    });

    expect(dialog.getByRole('img', BADGE)).toBeInTheDocument();
    expect(dialog.getByRole('link', LINK)).toHaveAttribute(
      'href',
      'https://claude.ai/code/session_01Filed',
    );
    // Sessions lists what worked on the story, which the filing session didn't.
    const section = dialog.getByRole('heading', { name: 'Sessions' }).closest('section');
    expect(section).not.toContainElement(dialog.getByRole('link', LINK));
  });

  it('has the badge but no link when the session reported no id', () => {
    const { dialog } = renderModal(makeStory({ ...FILED, source_session_id: null }));
    expect(dialog.getByRole('img', BADGE)).toBeInTheDocument();
    expect(dialog.queryByRole('link', LINK)).not.toBeInTheDocument();
  });

  it('has neither on the owner’s own story', () => {
    const { dialog } = renderModal(makeStory());
    expect(dialog.queryByRole('img', BADGE)).not.toBeInTheDocument();
    expect(dialog.queryByRole('link', LINK)).not.toBeInTheDocument();
  });
});

const recorded = () =>
  makeStory({
    factory_state: 'ready_for_dev',
    notes: 'The note is here at once.',
    spec_path: 'docs/specs/ALF-42.md',
    spec_sha: 'abc123',
  });

describe('StoryDetailModal while its spec is read', () => {
  const mockFetchStoryDetail = jest.mocked(api.fetchStoryDetail);
  it('shows the notes at once and a placeholder until the spec and sessions land', async () => {
    let land: (() => void) | undefined;
    mockFetchStoryDetail.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = () => {
            resolve({
              spec_sha: 'abc123',
              spec_markdown: '# The plan',
              sessions: [
                {
                  session_id: 'cse_1',
                  ref: 'ALF-42',
                  repo: 'ac3charland/alfred',
                  launch_lane: 'implementation',
                  session_created_at: null,
                },
              ],
            });
          };
        }),
    );
    renderModal(recorded());
    const dialog = within(screen.getByRole('dialog'));

    expect(dialog.getByText('The note is here at once.')).toBeInTheDocument();
    expect(dialog.getByRole('status')).toHaveTextContent('Loading spec');
    expect(dialog.getByTestId('skeleton')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: /view in repo/i })).toBeInTheDocument();

    await act(async () => {
      land?.();
      await Promise.resolve();
    });

    expect(await dialog.findByText(/The plan/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Implementation session' })).toBeInTheDocument();
    expect(dialog.queryByTestId('skeleton')).not.toBeInTheDocument();
  });

  it('says the spec couldn’t load, and reads it again on "Try again"', async () => {
    const user = userEvent.setup();
    mockFetchStoryDetail.mockRejectedValueOnce(new Error('offline'));
    mockFetchStoryDetail.mockResolvedValueOnce({
      spec_sha: 'abc123',
      spec_markdown: '# The plan',
      sessions: [],
    });
    renderModal(recorded());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the spec.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/The plan/)).toBeInTheDocument();
  });

  it('says there is no spec at once when none is recorded', () => {
    mockFetchStoryDetail.mockReturnValue(new Promise(() => {}));
    renderModal(makeStory());

    expect(screen.getByText(/no spec yet/i)).toBeInTheDocument();
    expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
  });

  it('on a phone, holds the spec row’s place, then titles it and opens the reader', async () => {
    const originalMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = (query: string) =>
      Object.assign(originalMatchMedia(query), { matches: query === TOUCH_QUERY });
    const user = userEvent.setup();
    let land: (() => void) | undefined;
    mockFetchStoryDetail.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = () => {
            resolve({ spec_sha: 'abc123', spec_markdown: '# Filter rules', sessions: [] });
          };
        }),
    );
    renderModal(recorded());

    expect(screen.getByText('Loading spec')).toHaveAttribute('role', 'status');
    expect(screen.queryByText('Tap to read full-screen')).not.toBeInTheDocument();

    await act(async () => {
      land?.();
      await Promise.resolve();
    });

    await user.click(await screen.findByRole('button', { name: /^filter rules/i }));
    expect(await screen.findByRole('dialog', { name: 'Filter rules' })).toBeInTheDocument();
    globalThis.matchMedia = originalMatchMedia;
  });
});
