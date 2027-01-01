import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { userEvent, within } from 'storybook/test';

import { makeDocProject, makeDocStory, makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { NO_READER_HEALTH } from '@/lib/reader/fixtures';
import { CodeProvider } from '@/lib/stores/code-store';
import { ReaderDocsProvider } from '@/lib/stores/reader-docs-store';
import { ReaderProvider } from '@/lib/stores/reader-store';
import type { CodeStory, ProjectDoc, ProjectDocListItem } from '@/lib/types';

import { DocsView } from './docs-view';

/**
 * Specs & spikes: the list with a spec in review, a merged spec and findings; every state a row can
 * be in; the Read tab; both empty tabs; and the full-screen viewer, at desktop and phone size. The
 * one read the viewer makes is stubbed at `fetch`.
 */

/** The instant every row's date is read against. */
const NOW = new Date(2026, 11, 27, 9, 0);

const PROJECTS = [
  makeDocProject(),
  makeDocProject({ id: 'project-2', name: 'harbor', key: 'HBR', repo_name: 'harbor' }),
];

interface DocSeed extends Partial<ProjectDoc> {
  ref: string;
  /** The story's title, as the board has it. */
  name: string;
  story?: Partial<CodeStory>;
}

/** One document with the story it joins to. */
function pair({ ref, name, story, ...doc }: DocSeed): {
  doc: ProjectDocListItem;
  story: CodeStory;
} {
  const { body: _body, ...listed } = makeProjectDoc({
    id: ref,
    item_id: ref,
    session_id: `session_${ref}`,
    ...doc,
  });
  return {
    doc: listed,
    story: makeDocStory({
      item_id: ref,
      ref,
      title: name,
      project_id: listed.project_id,
      ...story,
    }),
  };
}

const on = (day: number) => new Date(2026, 11, day, 9, 0).toISOString();

const IN_REVIEW = pair({
  ref: 'ALF-374',
  name: 'Make inbox epic selection (and generally secondary dropdowns off the item details) more mobile-friendly',
  kind: 'spec',
  state: 'in_review',
  pr_url: 'https://github.com/ac3charland/alfred/pull/506',
  landed_at: on(24),
  gist: 'On a phone, picking an epic, or any other value from a row’s ⋯ menu or chips, opens a list that fits the screen, scrolls and has thumb-sized rows.',
});
const MERGED = pair({
  ref: 'ALF-211',
  name: 'Inbox LLM triages code items for refinement',
  kind: 'spec',
  landed_at: on(22),
  gist: 'The Inbox classifier also guesses whether a code capture needs a spec; the guess shows as an editable badge on the row, and Dispatch lands the story in the lane it names.',
});
const OTHER_PROJECT = pair({
  ref: 'HBR-42',
  name: 'Tide tables that work offline',
  kind: 'spec',
  project_id: 'project-2',
  landed_at: on(19),
});
const SPIKE = pair({
  ref: 'ALF-351',
  name: 'Spike: Consolidate Cloudflare cron triggers to one every-minute trigger',
  summary_state: 'done',
  landed_at: on(24),
  gist: 'One every-minute trigger can replace all five, but only as a thin dispatcher that starts each due job as its own run: merged into one run they would exceed the 50-request budget. Test first that a Worker can call itself.',
  action_items: [
    {
      title: 'Spike: can a Worker call itself and get a fresh request budget?',
      notes:
        'Probe a self service binding on a throwaway Worker. The docs don’t say whether the called run starts a new 50-request budget.',
    },
    {
      title: 'Move the five cron jobs behind one every-minute dispatcher',
      notes:
        'Only if the probe passes. Each due job is worked out from the scheduled time and handed to its own run.',
    },
    { title: 'Log each due job’s request count', notes: 'So the budget is watched, not assumed.' },
  ],
  sent_action_items: ['Log each due job’s request count'],
});
const PENDING = pair({
  ref: 'ALF-334',
  name: 'Spike: When is high effort worth it over medium?',
  landed_at: on(20),
});

const LIST = [IN_REVIEW, MERGED, OTHER_PROJECT, SPIKE, PENDING];

const FAILED = pair({
  ref: 'HBR-7',
  name: 'Spike: Can the charts be cached?',
  project_id: 'project-2',
  landed_at: on(12),
  summary_state: 'failed',
  last_error: 'schema',
});
const REFUSED = pair({
  ref: 'HBR-9',
  name: 'Spike: How would someone get past the login page?',
  project_id: 'project-2',
  landed_at: on(11),
  summary_state: 'refused',
  session_id: null,
});
const REVISED = pair({
  ref: 'ALF-312',
  name: 'Spike: Would medium have done the stories I ran at Extra?',
  landed_at: on(26),
  summary_state: 'pending',
  updated_since_seen: true,
  gist: 'Yes. Both stories replayed at medium came out correct, for 42% and 63% of Extra’s cost.',
});
const REVIEW_REVISED = {
  ...IN_REVIEW,
  doc: { ...IN_REVIEW.doc, updated_since_seen: true },
};

const READ = [
  pair({
    ref: 'ALF-184',
    name: 'Schedule monthly database secondary backups to Google Drive',
    kind: 'spec',
    landed_at: on(15),
    read_at: on(16),
    gist: 'Once a month, the nightly backup job also puts an encrypted copy of the database in your Google Drive.',
  }),
  pair({
    ref: 'ALF-373',
    name: 'Thread messages in the ASAP / Today / Whenever queue',
    kind: 'spec',
    landed_at: on(9),
    gist: 'The queue shows one row per conversation, not per message.',
    story: { factory_state: 'done' },
  }),
  { ...SPIKE, doc: { ...SPIKE.doc, read_at: on(25) } },
];

/**
 * Markdown rather than the HTML most documents are: the test-runner's screenshot hangs on the
 * sandboxed frame an HTML document renders in.
 */
const DOCUMENT = `# The document’s own title

The document as its session wrote it.

## Where we landed

- One finding
- Another
`;

/** Answer the viewer's read, or fail it; every other request stays unanswered. */
function stubBody(answer: 'ready' | 'fail'): () => () => void {
  return () => {
    const original = globalThis.fetch;
    globalThis.fetch = ((input: string) => {
      if (!input.endsWith('/body')) return new Promise<Response>(() => {});
      return Promise.resolve(
        answer === 'ready'
          ? Response.json({ markdown: DOCUMENT, path: 'docs/x.md' })
          : Response.json({ error: 'No text yet' }, { status: 404 }),
      );
    }) as unknown as typeof fetch;
    return () => {
      globalThis.fetch = original;
    };
  };
}

interface ListParameters {
  /** Not `docs`: Storybook's own addon reads that parameter. */
  seeded?: { doc: ProjectDocListItem; story: CodeStory }[];
  phone?: boolean;
}

const withProviders: Decorator = (Story, { parameters }) => {
  const { seeded = LIST, phone = false } = parameters as ListParameters;
  return (
    <ReaderProvider initialPosts={[]} initialHealth={NO_READER_HEALTH}>
      <CodeProvider
        initialProjects={PROJECTS}
        initialEpics={[]}
        initialStories={seeded.map(({ story }) => story)}
        initialFinished={['all']}
      >
        <ReaderDocsProvider initialDocs={seeded.map(({ doc }) => doc)}>
          <div
            data-testid="docs-frame"
            className={
              phone ? '-m-8 w-[390px] bg-background px-4 py-8' : 'w-[768px] bg-background p-4'
            }
          >
            <Story />
          </div>
        </ReaderDocsProvider>
      </CodeProvider>
    </ReaderProvider>
  );
};

const FRAME = { target: '[data-testid="docs-frame"]' };
const PHONE = { width: 390, height: 844 };

const meta = {
  title: 'Reader/DocsView',
  component: DocsView,
  decorators: [withProviders],
  args: { now: NOW },
  parameters: { visualTest: FRAME },
  beforeEach: stubBody('ready'),
} satisfies Meta<typeof DocsView>;

export default meta;
type Story = StoryObj<typeof meta>;

type Play = NonNullable<Story['play']>;

/** Open the only listed document, and wait for its text or the failure's line. */
const openViewer =
  (settled: string): Play =>
  async ({ canvasElement }) => {
    const row = await within(canvasElement).findByTestId('doc-row');
    await userEvent.click(within(row).getByRole('button', { name: 'Read' }));
    await within(canvasElement.ownerDocument.body).findByText(settled);
  };

/** Both groups: a spec in review, one ready to build, another project's, and two spikes. */
export const Unread: Story = {};

/** A spike's action items open, one ticked and one already sent. */
export const ActionItems: Story = {
  parameters: { seeded: [SPIKE] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /Action items · 3/ }));
    await userEvent.click(await canvas.findByRole('checkbox', { name: /call itself/ }));
  },
};

/** What a row says with no summary: still coming, failed, and refused. */
export const SummaryStates: Story = { parameters: { seeded: [PENDING, FAILED, REFUSED] } };

/** Documents that changed since they were last opened, one with its capture field open. */
export const Updated: Story = {
  parameters: { seeded: [REVIEW_REVISED, REVISED] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const spike = await canvas.findByRole('group', { name: /^Would medium/ });
    await userEvent.click(within(spike).getByRole('button', { name: /Add to Inbox/ }));
  },
};

/** The Read tab: a spec not yet built keeps Implement, a built one names its status. */
export const ReadTab: Story = {
  parameters: { seeded: READ },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Read' }));
  },
};

/** Nothing waiting. */
export const EmptyUnread: Story = { parameters: { seeded: [] } };

/** Nothing marked read yet. */
export const EmptyRead: Story = { ...ReadTab, parameters: { seeded: [] } };

/** Findings in the viewer: Mark read, and nothing to build. */
export const ViewingFindings: Story = {
  parameters: { seeded: [SPIKE], visualTest: { target: 'body' } },
  play: openViewer('Where we landed'),
};

/** A spec whose PR is open. */
export const ViewingSpecInReview: Story = {
  parameters: { seeded: [IN_REVIEW], visualTest: { target: 'body' } },
  play: openViewer('Where we landed'),
};

/** A merged spec, ready to build. */
export const ViewingMergedSpec: Story = {
  ...ViewingSpecInReview,
  parameters: { seeded: [MERGED], visualTest: { target: 'body' } },
};

/** The text isn't there yet. */
export const ViewingFailed: Story = {
  parameters: { seeded: [SPIKE], visualTest: { target: 'body' } },
  beforeEach: stubBody('fail'),
  play: openViewer('Couldn’t load this document'),
};

/** The list at phone width, with action items open. */
export const PhoneList: Story = {
  ...ActionItems,
  parameters: {
    seeded: [IN_REVIEW, SPIKE],
    phone: true,
    visualTest: { ...FRAME, viewport: PHONE },
  },
};

/** The viewer on a phone: its buttons in a bar at the bottom. */
export const PhoneViewer: Story = {
  ...ViewingSpecInReview,
  parameters: {
    seeded: [IN_REVIEW],
    phone: true,
    visualTest: { target: 'body', viewport: PHONE },
  },
};
