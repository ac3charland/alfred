import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { groupConversations } from '@/lib/comms';
import { makeCommAccount, makeCommMessage } from '@/lib/comms/fixtures';
import type { CommMessage } from '@/lib/types';

import { MessageRow } from './message-row';
import { ShelfConversation } from './shelf-conversation';

/**
 * A group chat read as one row, shut and open. The collapsed row has to say who is in it, how
 * many messages it holds and what the newest says — and still show the warning one of the
 * messages inside carries, counted when more than one does.
 */

const NOW = new Date(2026, 8, 9, 15, 0);

const ACCOUNT = makeCommAccount('iMessage', {
  id: 'acct-imessage',
  kind: 'imessage',
  home: 'daemon',
});

const MEMBERS = ['+15550100001', '+15550100002', '+15550100003'];

/** One text in the chat, at a clock time today. */
function text(id: string, minute: number, overrides: Partial<CommMessage>): CommMessage {
  return makeCommMessage(ACCOUNT.id, {
    id,
    thread_key: 'crew',
    chat_name: 'Climbing crew',
    participants: MEMBERS,
    tier: 'fyi',
    judged_by: 'model',
    received_at: new Date(2026, 8, 9, 14, minute).toISOString(),
    ...overrides,
  });
}

/** The one conversation the fixture below makes. */
function only(conversations: ReturnType<typeof groupConversations>) {
  const [conversation] = conversations;
  if (conversation === undefined) throw new Error('the fixture is one conversation');
  return conversation;
}

const CONVERSATION = only(
  groupConversations(
    [
      text('m-sam', 2, {
        sender_handle: '+15550100001',
        sender_name: 'Sam',
        body: 'see you at the wall at 6, bringing the spare harness',
      }),
      text('m-lee', 0, {
        sender_handle: '+15550100002',
        sender_name: 'Lee Park',
        has_attachments: true,
      }),
      text('m-ana', 1, {
        sender_handle: '+15550100003',
        sender_name: 'Ana Ruiz',
        has_attachments: true,
      }),
    ],
    [ACCOUNT],
  ),
);

/** The view's half of the bargain: one selection, which is all that opens the conversation. */
function Selectable() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const shared = { account: ACCOUNT, accountLabel: ACCOUNT.label, people: [], now: NOW };
  return (
    <ShelfConversation
      {...shared}
      conversation={CONVERSATION}
      open={
        selectedId === CONVERSATION.id ||
        CONVERSATION.messages.some((message) => message.id === selectedId)
      }
      selected={selectedId === CONVERSATION.id}
      onSelect={setSelectedId}
    >
      {CONVERSATION.messages.map((message) => (
        <MessageRow
          {...shared}
          key={message.id}
          message={message}
          verdict={undefined}
          selected={selectedId === message.id}
          onSelect={setSelectedId}
          onAddSender={() => {
            // The dialog belongs to the queue view; nothing here opens it.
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
  component: ShelfConversation,
  decorators: [withFrame],
  render: () => <Selectable />,
  args: {
    conversation: CONVERSATION,
    account: ACCOUNT,
    accountLabel: ACCOUNT.label,
    people: [],
    now: NOW,
    open: false,
    selected: false,
    onSelect: () => {
      // `render` holds the selection, so this arg is never read.
    },
    children: undefined,
  },
  parameters: { visualTest: { target: '[data-testid="conversation-frame"]' } },
} satisfies Meta<typeof ShelfConversation>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {};

/** Opened by its header, shut again, and opened once more for the picture. */
export const Opened: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = await canvas.findByRole('button', { name: /Climbing crew/ });
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(header);
    await waitFor(async () => {
      await expect(canvas.getByRole('button', { name: /^Lee Park/ })).toBeVisible();
    });
  },
};
