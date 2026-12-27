import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { ToastViewport } from '@/components/shell/toast-viewport';
import { NO_READER_HEALTH, makeReaderPost } from '@/lib/reader/fixtures';
import { ReaderProvider, useReaderPosts } from '@/lib/stores/reader-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';

/**
 * A post's Further reading section, one story per state: items being picked, items sent each way,
 * a send that only partly landed (its toast, the failed item still ticked), and the plain list a
 * deployment with no Instapaper draws.
 */

const POST_ID = '11111111-1111-4111-8111-111111111111';
const ITEMS = [
  {
    url: 'https://example.com/sim-to-real',
    title: 'The sim-to-real gap in dexterous manipulation',
    note: 'The paper behind the lead item — per-task numbers for the folding benchmark.',
  },
  {
    url: 'https://example.com/evals',
    title: 'Why most robotics evals don’t transfer',
    note: 'An essay arguing the suite measures the simulator, not the policy.',
  },
  {
    url: 'https://example.com/foldbench',
    title: 'FoldBench v2 release notes',
    note: 'The eval itself; skim it for the task list.',
  },
  {
    url: 'https://example.com/reply',
    title: 'A sceptic’s reply to “scale the simulator”',
    note: 'The counter-argument the author calls the best case against his own view.',
  },
];
const [PAPER = '', , NOTES = ''] = ITEMS.map((item) => item.url);

function post(sentReader: string[] = [], sentInstapaper: string[] = []): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost('00000000-0000-4000-8000-000000000001', {
    id: POST_ID,
    received_at: '2026-09-16T12:00:00.000Z',
    further_sent_reader: sentReader,
    further_sent_instapaper: sentInstapaper,
  });
  return row;
}

/** The section as the overview mounts it, fed from the store. */
function Section() {
  const row = useReaderPosts().find((candidate) => candidate.id === POST_ID);
  if (row === undefined) return null;
  return (
    <FurtherReading
      postId={row.id}
      items={ITEMS}
      sentReader={row.further_sent_reader}
      sentInstapaper={row.further_sent_instapaper}
    />
  );
}

interface StoryArguments {
  row: ReaderPostListItem;
  instapaperConfigured: boolean;
}

function Harness({ row, instapaperConfigured }: StoryArguments) {
  return (
    <div data-testid="further-reading-frame" className="w-[640px] bg-background p-3">
      <ToastProvider>
        <ReaderProvider
          initialPosts={[row]}
          initialHealth={NO_READER_HEALTH}
          instapaperConfigured={instapaperConfigured}
        >
          <Section />
        </ReaderProvider>
        <ToastViewport />
      </ToastProvider>
    </div>
  );
}

const visualTest = { target: '[data-testid="further-reading-frame"]' };

const meta = {
  title: 'Reader/FurtherReading',
  component: Harness,
  args: { row: post(), instapaperConfigured: true },
  parameters: { visualTest },
} satisfies Meta<typeof Harness>;

export default meta;

type Story = StoryObj<typeof meta>;

async function tick(canvasElement: HTMLElement, name: RegExp): Promise<void> {
  await userEvent.click(await within(canvasElement).findByRole('checkbox', { name }));
}

export const Picking: Story = {
  play: async ({ canvasElement }) => {
    await tick(canvasElement, /sim-to-real/);
    await tick(canvasElement, /sceptic/);
    await expect(await within(canvasElement).findByText('2 selected')).toBeInTheDocument();
  },
};

export const AfterSends: Story = {
  args: { row: post([PAPER], [NOTES]) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('In Reader')).toBeInTheDocument();
    await expect(canvas.getByText('In Instapaper')).toBeInTheDocument();
  },
};

export const OneSendFailed: Story = {
  // The toast is fixed to the viewport, outside the frame, so the whole page is captured.
  parameters: { visualTest: { target: 'body', viewport: { width: 700, height: 520 } } },
  beforeEach: () => {
    const original = globalThis.fetch;
    globalThis.fetch = () =>
      Promise.resolve(
        Response.json({
          post: post([PAPER]),
          unsent: ['https://example.com/reply'],
          detail: "Instapaper didn't answer",
        }),
      );
    return () => {
      globalThis.fetch = original;
    };
  },
  play: async ({ canvasElement }) => {
    await tick(canvasElement, /sim-to-real/);
    await tick(canvasElement, /sceptic/);
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Send to Reader' }));
    await expect(await canvas.findByText(/Sent 1 of 2 to Reader/)).toBeInTheDocument();
    await expect(await canvas.findByText('1 selected')).toBeInTheDocument();
  },
};

export const NoInstapaper: Story = {
  args: { instapaperConfigured: false },
};
