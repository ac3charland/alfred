import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { ToastViewport } from '@/components/shell/toast-viewport';
import { NO_READER_HEALTH, makeFurtherReading, makeReaderPost } from '@/lib/reader/fixtures';
import { ReaderProvider, useReaderPosts } from '@/lib/stores/reader-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';

/**
 * A post's further reading, one story per state: picking (two ticked, the bar with both sends),
 * after sends (one mark of each kind), a send where one link failed (the toast, the failed item
 * still ticked), and a deployment with no Instapaper (a plain list of links).
 */

const PIECES = makeFurtherReading();
const URLS = PIECES.map((piece) => piece.url);
const [GAP = '', , FOLDBENCH = ''] = URLS;
const [GAP_TITLE = '', , FOLDBENCH_TITLE = ''] = PIECES.map((piece) => piece.title);

const POST_ID = '11111111-1111-4111-8111-111111111111';

function post(overrides: Partial<ReaderPostListItem> = {}): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost('00000000-0000-4000-8000-000000000001', {
    id: POST_ID,
    received_at: '2026-09-16T14:00:00.000Z',
    summary_state: 'done',
  });
  return { ...row, ...overrides };
}

interface SectionProperties {
  /** The post's row as the store is seeded with it — its sent marks are what the story varies. */
  row: ReaderPostListItem;
}

/** The section fed from the store, as the overview mounts it, so a reconciled send redraws it. */
function Section() {
  const [row] = useReaderPosts();
  if (row === undefined) return null;
  return (
    <FurtherReading
      postId={row.id}
      items={PIECES}
      sentToReader={row.further_sent_reader}
      sentToInstapaper={row.further_sent_instapaper}
    />
  );
}

/**
 * The frame is transformed so the fixed toast viewport positions inside it, and the capture
 * holds both.
 */
const withProviders: Decorator = (Story, context) => {
  const row = context.args['row'] as ReaderPostListItem;
  const configured = context.parameters['instapaperConfigured'] as boolean | undefined;
  return (
    <ToastProvider>
      <ReaderProvider
        initialPosts={[row]}
        initialHealth={NO_READER_HEALTH}
        instapaperConfigured={configured ?? true}
      >
        <div
          data-testid="further-frame"
          className="relative w-[640px] bg-background p-3 [transform:translateZ(0)]"
        >
          <Story />
          <div className={context.parameters['toast'] === true ? 'h-20' : undefined} />
          <ToastViewport />
        </div>
      </ReaderProvider>
    </ToastProvider>
  );
};

const meta = {
  title: 'Reader/FurtherReading',
  component: Section,
  render: () => <Section />,
  decorators: [withProviders],
  args: { row: post() },
  parameters: { visualTest: { target: '[data-testid="further-frame"]' } },
} satisfies Meta<SectionProperties>;

export default meta;

type Story = StoryObj<SectionProperties>;

async function tickTwo(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole('checkbox', { name: new RegExp(GAP_TITLE) }));
  await userEvent.click(canvas.getByRole('checkbox', { name: new RegExp(FOLDBENCH_TITLE) }));
  await expect(await canvas.findByText('2 selected')).toBeInTheDocument();
}

/** Two links ticked: the bar with its two sends. */
export const Picking: Story = {
  play: async ({ canvasElement }) => {
    await tickTwo(canvasElement);
  },
};

/** One link in the Reader, one in Instapaper: the two marks, both out of the ticking. */
export const AfterSends: Story = {
  args: { row: post({ further_sent_reader: [GAP], further_sent_instapaper: [FOLDBENCH] }) },
};

/** Every link sent: the heading says so. */
export const AllSent: Story = {
  args: { row: post({ further_sent_reader: URLS }) },
};

/** Two sent to the Reader, one confirmed: the toast, and the other still ticked. */
export const OneSendFailed: Story = {
  parameters: { toast: true },
  beforeEach: () => {
    const original = globalThis.fetch;
    globalThis.fetch = () =>
      Promise.resolve(
        Response.json({
          post: post({ further_sent_reader: [GAP] }),
          unsent: [FOLDBENCH],
          detail: "Instapaper didn't answer",
        }),
      );
    return () => {
      globalThis.fetch = original;
    };
  },
  play: async ({ canvasElement }) => {
    await tickTwo(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Send to Reader' }));
    await expect(await canvas.findByText(/Sent 1 of 2 to Reader/)).toBeInTheDocument();
    await expect(await canvas.findByText('1 selected')).toBeInTheDocument();
  },
};

/** A deployment that cannot reach Instapaper: a plain list of links, nothing to send. */
export const NoInstapaper: Story = {
  parameters: { instapaperConfigured: false },
};
