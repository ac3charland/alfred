import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { groupConversations } from '@/lib/comms/conversations';
import { makeCommAccount, makeCommMessage } from '@/lib/comms/fixtures';
import type { CommMessage } from '@/lib/types';

import { MessageRow } from './message-row';
import { ShelfConversation } from './shelf-conversation';

/**
 * One email thread on the FYI shelf, collapsed to a single row and opened by selecting it. The
 * collapsed row carries the count as prose and the chips rolled up from inside — one of the four
 * messages was refused, so the conversation says so before it is opened.
 */

const NOW = new Date(2026, 8, 9, 12, 0);
const ACCOUNT = makeCommAccount('Personal Gmail', { id: 'acct-personal', kind: 'gmail' });

function reply(
  id: string,
  senderName: string,
  subject: string,
  hour: number,
  minute: number,
  overrides: Partial<CommMessage> = {},
): CommMessage {
  return makeCommMessage(ACCOUNT.id, {
    id,
    thread_key: 'potluck',
    tier: 'fyi',
    judged_by: 'model',
    sender_handle: `${senderName.toLowerCase().replaceAll(' ', '.')}@example.com`,
    sender_name: senderName,
    subject,
    body: subject,
    received_at: new Date(2026, 8, 9, hour, minute).toISOString(),
    ...overrides,
  });
}

const [FIRST] = groupConversations(
  [
    reply('m-4', 'Dana Whitfield', 'Re: Saturday potluck — final headcount', 11, 40),
    reply('m-3', 'Ana Ruiz', 'Re: Saturday potluck', 10, 31, { judged_by: 'refusal' }),
    reply('m-2', 'Lee Park', 'Re: Saturday potluck — count me in, +1', 8, 12),
    reply('m-1', 'Dana Whitfield', 'Saturday potluck — who’s in?', 7, 5),
  ],
  [ACCOUNT],
);
if (FIRST === undefined) throw new Error('the fixture thread is empty');
const THREAD = FIRST;

/** Holds the selection the view would, so a click opens and closes the conversation. */
function Demo() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const conversation = THREAD;
  const open =
    selectedId === conversation.id || conversation.messages.some((m) => m.id === selectedId);
  return (
    <ShelfConversation
      conversation={conversation}
      account={ACCOUNT}
      accountLabel={ACCOUNT.label}
      people={[]}
      now={NOW}
      open={open}
      selected={selectedId === conversation.id}
      onSelect={setSelectedId}
    >
      {conversation.messages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          account={ACCOUNT}
          accountLabel={ACCOUNT.label}
          people={[]}
          verdict={undefined}
          now={NOW}
          selected={selectedId === message.id}
          onSelect={setSelectedId}
          onAddSender={() => {
            // No roster dialog in an isolated conversation story.
          }}
          shelved
        />
      ))}
    </ShelfConversation>
  );
}

const withFrame: Decorator = (Story) => (
  <div data-testid="conversation-frame" className="w-[620px] bg-background p-2">
    <Story />
  </div>
);

const meta = {
  title: 'Comms/ShelfConversation',
  component: Demo,
  decorators: [withFrame],
  parameters: {
    store: { comms: { accounts: [ACCOUNT] } },
    visualTest: { target: '[data-testid="conversation-frame"]' },
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Collapsed: who, the newest line, "· 4 messages", and the refused chip rolled up. */
export const Collapsed: Story = {};

/** Opened by a click: its four messages as full shelf rows, newest first, under a left rule. */
export const Open: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByRole('button', { name: /, 4 messages$/ });
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  },
};

/** A second click closes it again: the same toggle a message row's click is. */
export const ToggledShut: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByRole('button', { name: /, 4 messages$/ });
    await userEvent.click(header);
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'false');
  },
};
