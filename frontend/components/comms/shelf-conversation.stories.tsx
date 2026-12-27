import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { groupConversations } from '@/lib/comms';
import { makeCommAccount, makeCommMessage } from '@/lib/comms/fixtures';
import type { CommMessage } from '@/lib/types';

import { MessageRow } from './message-row';
import { ShelfConversation } from './shelf-conversation';

/**
 * A busy thread as one shelf row, and the same row opened.
 *
 * Collapsed it has to say who is in it, how many messages it holds, what the newest one said and
 * every warning any of them carries — here two unread attachments and one refusal, none of which
 * belongs to the newest message. Opened it is ordinary shelf rows, newest first.
 */

const NOW = new Date(2026, 8, 9, 12, 0);

const ACCOUNT = makeCommAccount('personal', { id: 'acct-personal', kind: 'gmail' });

/** A clock time earlier on the pinned day, in the viewer's own zone. */
const todayAt = (hour: number, minute: number): string =>
  new Date(2026, 8, 9, hour, minute).toISOString();

function mail(
  id: string,
  name: string,
  subject: string,
  receivedAt: string,
  overrides: Partial<CommMessage> = {},
): CommMessage {
  return makeCommMessage(ACCOUNT.id, {
    id,
    thread_key: 'potluck',
    tier: 'fyi',
    judged_by: 'model',
    sender_handle: `${name.split(' ', 1).join('').toLowerCase()}@example.com`,
    sender_name: name,
    subject,
    body: subject,
    received_at: receivedAt,
    ...overrides,
  });
}

const THREAD = [
  mail('m-4', 'Dana Whitfield', 'Re: Saturday potluck — final headcount', todayAt(11, 40)),
  mail('m-3', 'Ana Ruiz', 'Re: Saturday potluck', todayAt(10, 31), {
    judged_by: 'refusal',
    body: '',
    has_attachments: true,
  }),
  mail('m-2', 'Lee Park', 'Re: Saturday potluck — count me in, +1', todayAt(8, 12), {
    body: '',
    has_attachments: true,
  }),
  mail('m-1', 'Dana Whitfield', 'Saturday potluck — who’s in?', new Date(2026, 8, 8).toISOString()),
];

/** The conversation with a selection of its own, standing in for the queue view's. */
function LiveConversation() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [conversation] = groupConversations(THREAD, [ACCOUNT]);
  if (conversation === undefined) return null;
  const open =
    selectedId === conversation.id || THREAD.some((message) => message.id === selectedId);

  return (
    <ShelfConversation
      conversation={conversation}
      account={ACCOUNT}
      accountLabel="personal"
      people={[]}
      now={NOW}
      selected={selectedId === conversation.id}
      open={open}
      onSelect={setSelectedId}
    >
      {conversation.messages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          account={ACCOUNT}
          accountLabel="personal"
          people={[]}
          verdict={undefined}
          now={NOW}
          selected={selectedId === message.id}
          onSelect={(next) => {
            setSelectedId(next ?? conversation.id);
          }}
          onAddSender={() => {
            // No dialog in an isolated story.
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
  component: LiveConversation,
  decorators: [withFrame],
  parameters: {
    store: { comms: { accounts: [ACCOUNT] } },
    visualTest: { target: '[data-testid="conversation-frame"]' },
  },
} satisfies Meta<typeof LiveConversation>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {};

/** Opened by the click that would select it, after proving the same click closes it again. */
export const Opened: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = await canvas.findByRole('button', { name: /4 messages/ });

    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  },
};
