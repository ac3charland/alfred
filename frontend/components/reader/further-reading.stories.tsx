import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { ToastViewport } from '@/components/shell/toast-viewport';
import { FURTHER_READING_FIXTURE, NO_READER_HEALTH, makeReaderPost } from '@/lib/reader/fixtures';
import { ReaderProvider, useReaderPosts } from '@/lib/stores/reader-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';

/**
 * The overview's last section, one story per state it draws: Picking (two links ticked, the bar
 * with its two sends), After sends (one link in the Reader, one in Instapaper), One send failed
 * (a partial send's toast, the failed link still ticked) and No Instapaper (a deployment without
 * Instapaper credentials: a plain list of links). The section reads its sent marks off the
 * store's row, as the overview does, so a send's answer shows up in the story.
 */

const PUBLICATION_ID = '00000000-0000-4000-8000-000000000001';
const [PAPER, , NOTES] = FURTHER_READING_FIXTURE.map((item) => item.url);

function row(overrides: Parameters<typeof makeReaderPost>[1] = {}): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...item
  } = makeReaderPost(PUBLICATION_ID, { id: 'p-further', summary_state: 'done', ...overrides });
  return item;
}

/** The section as the overview mounts it, wired to the store's copy of the row. */
function Connected({ configured }: { configured: boolean }) {
  const post = useReaderPosts()[0] ?? row();
  return (
    <FurtherReading
      postId={post.id}
      items={FURTHER_READING_FIXTURE}
      sentReader={post.further_sent_reader}
      sentInstapaper={post.further_sent_instapaper}
      configured={configured}
    />
  );
}

/**
 * The frame the capture crops to. Its `transform` makes it the containing block of the toast
 * viewport's `position: fixed`, so a toast lands inside the frame's bottom-right corner — and in
 * the screenshot — rather than at the browser's.
 */
const withProviders: Decorator = (Story, context) => {
  const post = (context.parameters['post'] as ReaderPostListItem | undefined) ?? row();
  const configured = (context.parameters['instapaperConfigured'] as boolean | undefined) ?? true;
  return (
    <ToastProvider>
      <ReaderProvider
        initialPosts={[post]}
        initialHealth={NO_READER_HEALTH}
        instapaperConfigured={configured}
      >
        <div
          data-testid="further-frame"
          className="w-[640px] bg-background p-3 pb-24 [transform:translateZ(0)]"
        >
          <Story />
          <ToastViewport />
        </div>
      </ReaderProvider>
    </ToastProvider>
  );
};

const meta = {
  title: 'Reader/FurtherReading',
  component: Connected,
  decorators: [withProviders],
  args: { configured: true },
  parameters: { visualTest: { target: '[data-testid="further-frame"]' } },
} satisfies Meta<typeof Connected>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Tick the paper and the release notes. */
async function tickTwo(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole('checkbox', { name: /The sim-to-real gap/ }));
  await userEvent.click(canvas.getByRole('checkbox', { name: /FoldBench v2/ }));
  await expect(await canvas.findByText('2 selected')).toBeInTheDocument();
}

/** Two links ticked: the bar with its count, Send to Reader, Send to Instapaper and Clear. */
export const Picking: Story = {
  play: async ({ canvasElement }) => {
    await tickTwo(canvasElement);
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Send to Reader' })).toBeEnabled();
    await expect(canvas.getByRole('button', { name: 'Send to Instapaper' })).toBeEnabled();
  },
};

/** One link sent to the Reader (green), one to Instapaper (muted); both untickable. */
export const AfterSends: Story = {
  parameters: {
    post: row({ further_sent_reader: [PAPER ?? ''], further_sent_instapaper: [NOTES ?? ''] }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('In Reader')).toBeInTheDocument();
    await expect(canvas.getByText('In Instapaper')).toBeInTheDocument();
    await expect(canvas.getAllByRole('checkbox')).toHaveLength(2);
  },
};

/**
 * A partial send to the Reader: the paper landed and is marked; Instapaper didn't answer for the
 * release notes, which stay ticked under the toast. The route is stubbed with that answer.
 */
export const OneSendFailed: Story = {
  beforeEach: () => {
    const original = globalThis.fetch;
    globalThis.fetch = () =>
      Promise.resolve(
        Response.json({
          post: row({ further_sent_reader: [PAPER ?? ''] }),
          attempted: 2,
          unsent: [NOTES],
          reason: "Instapaper didn't answer",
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
    await expect(
      await canvas.findByText("Sent 1 of 2 to Reader — Instapaper didn't answer for the other"),
    ).toBeInTheDocument();
    await expect(await canvas.findByText('1 selected')).toBeInTheDocument();
  },
};

/** No Instapaper credentials on this deployment: a plain list of links, no ticks, no bar. */
export const NoInstapaper: Story = {
  args: { configured: false },
  parameters: { instapaperConfigured: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('link', { name: 'FoldBench v2 release notes' }),
    ).toBeInTheDocument();
    await expect(canvas.queryByRole('checkbox')).not.toBeInTheDocument();
  },
};
