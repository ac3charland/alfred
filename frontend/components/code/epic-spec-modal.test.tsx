import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as api from '@/lib/api-client';
import { type WithSpec, specSeeds } from '@/lib/code/spec-fixtures';
import { CodeProvider } from '@/lib/stores/code-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { Epic, Project } from '@/lib/types';

import { EpicSpecModal } from './epic-spec-modal';

// react-markdown / remark-gfm are pure ESM and jest's transform ignores node_modules — mock the
// seam so the markdown branch is assertable here. The faithful markdown→HTML rendering is covered
// by the Storybook stories and the e2e, which run a real bundler/browser.
jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children?: string }) => <div data-testid="markdown">{children}</div>,
}));
jest.mock('remark-gfm', () => ({ __esModule: true, default: () => {} }));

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
  ref_seq: 12,
  created_at: '2025-01-01T00:00:00Z',
};

function makeEpic(overrides: Partial<WithSpec<Epic>> = {}): WithSpec<Epic> {
  return {
    id: 'e1',
    project_id: 'p1',
    name: 'Communication Firewall',
    notes: null,
    ref_number: 12,
    ref: 'ALF-12',
    archived_at: null,
    created_at: '2025-01-01T00:00:00Z',
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    ...overrides,
  };
}

function renderModal(epic: WithSpec<Epic> | null, projects: Project[] = [PROJECT]) {
  return render(
    <ToastProvider>
      <CodeProvider
        initialProjects={projects}
        initialEpics={epic === null ? [] : [epic]}
        initialStories={[]}
        initialFinished={['all']}
        initialSpecs={specSeeds(epic === null ? [] : [epic])}
      >
        <EpicSpecModal epic={epic} open onOpenChange={jest.fn()} />
      </CodeProvider>
    </ToastProvider>,
  );
}

const HTML_SPEC = '<!doctype html><html><body><h1>ALF-12 — Epic plan</h1></body></html>';

describe('EpicSpecModal', () => {
  it('titles the modal with the epic ref and name', () => {
    renderModal(makeEpic({ spec_path: 'docs/specs/epics/ALF-12.html', spec_markdown: HTML_SPEC }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('ALF-12');
    expect(dialog).toHaveTextContent('Communication Firewall');
  });

  it('renders an HTML epic spec in the sandboxed frame (scripts inert)', () => {
    renderModal(makeEpic({ spec_path: 'docs/specs/epics/ALF-12.html', spec_markdown: HTML_SPEC }));

    const frame = screen.getByTestId('spec-html');
    expect(frame).toHaveAttribute('srcdoc', HTML_SPEC);
    // Empty sandbox: no allow-scripts, so a <script> in the committed spec can never run.
    expect(frame).toHaveAttribute('sandbox', '');
    expect(screen.queryByTestId('spec-markdown')).not.toBeInTheDocument();
  });

  it('frames an .html epic spec that opens with no doctype', () => {
    const html = '<meta charset="utf-8">\n<h1>ALF-12 — Epic plan</h1>';
    renderModal(makeEpic({ spec_path: 'docs/specs/epics/ALF-12.html', spec_markdown: html }));

    expect(screen.getByTestId('spec-html')).toHaveAttribute('srcdoc', html);
    expect(screen.queryByTestId('spec-markdown')).not.toBeInTheDocument();
  });

  it('renders a markdown epic spec as prose', () => {
    renderModal(
      makeEpic({
        spec_path: 'docs/specs/epics/ALF-12.md',
        spec_markdown: '# Epic plan\n\nThe decisions.',
      }),
    );

    expect(screen.getByTestId('spec-markdown')).toHaveTextContent('Epic plan');
    expect(screen.queryByTestId('spec-html')).not.toBeInTheDocument();
  });

  it('shows the epic-specific empty state when there is no spec at all', () => {
    renderModal(makeEpic());

    expect(
      screen.getByText(/no epic spec yet\. refine the epic in claude code to write one\./i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /view in repo/i })).not.toBeInTheDocument();
  });

  it('links "View in repo" at the recorded spec sha', () => {
    renderModal(
      makeEpic({
        spec_path: 'docs/specs/epics/ALF-12.html',
        spec_sha: 'blobsha123',
        spec_markdown: HTML_SPEC,
      }),
    );

    expect(screen.getByRole('link', { name: /view in repo/i })).toHaveAttribute(
      'href',
      'https://github.com/ac3charland/alfred/blob/blobsha123/docs/specs/epics/ALF-12.html',
    );
  });

  it('falls back to HEAD when the path is recorded but the sha is not', () => {
    renderModal(
      makeEpic({ spec_path: 'docs/specs/epics/ALF-12.html', spec_sha: null, spec_markdown: null }),
    );

    expect(screen.getByRole('link', { name: /view in repo/i })).toHaveAttribute(
      'href',
      'https://github.com/ac3charland/alfred/blob/HEAD/docs/specs/epics/ALF-12.html',
    );
    // Path recorded but nothing snapshotted yet — point the reader at the repo link instead.
    expect(screen.getByText(/no spec snapshot yet/i)).toBeInTheDocument();
  });

  it('closes via a ≥44px close target on mobile, dense at md+ (ALF-138)', () => {
    // Same shared DialogCloseButton as the story detail modal — the two close buttons are one
    // control now, so this modal can't drift back to the old dense-only box.
    renderModal(makeEpic());

    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass(
      'h-auto',
      'w-auto',
      'p-1',
      'touch:h-11',
      'touch:w-11',
    );
  });

  it('omits the repo link when the epic’s project is not in the store', () => {
    renderModal(makeEpic({ spec_path: 'docs/specs/epics/ALF-12.html' }), []);

    expect(screen.queryByRole('link', { name: /view in repo/i })).not.toBeInTheDocument();
  });
});

const recorded = () =>
  makeEpic({ spec_path: 'docs/specs/epics/ALF-12.md', spec_sha: 'blobsha123' });

describe('EpicSpecModal while its spec is read', () => {
  it('shows a placeholder until the text lands', async () => {
    jest
      .spyOn(api, 'fetchEpicSpec')
      .mockResolvedValue({ spec_sha: 'blobsha123', spec_markdown: '# Epic plan' });
    renderModal(recorded());

    expect(screen.getByText('Loading spec')).toHaveAttribute('role', 'status');

    expect(await screen.findByTestId('spec-markdown')).toHaveTextContent('Epic plan');
    expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
  });

  it('says the spec couldn’t load, and reads it again on "Try again"', async () => {
    const user = userEvent.setup();
    jest
      .spyOn(api, 'fetchEpicSpec')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ spec_sha: 'blobsha123', spec_markdown: '# Epic plan' });
    renderModal(recorded());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the spec.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('spec-markdown')).toHaveTextContent('Epic plan');
  });
});
