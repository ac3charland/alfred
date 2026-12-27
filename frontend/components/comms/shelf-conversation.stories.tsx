import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { userEvent, within } from 'storybook/test';

import { groupConversations } from '@/lib/comms';
import { makeCommAccount, makeCommMessage } from '@/lib/comms/fixtures';
import type { CommMessage } from '@/lib/types';

import { MessageRow } from './message-row';
import { ShelfConversation } from './shelf-conversation';

/**
 * A conversation on the FYI shelf, shut and open. Shut, it is one row that still says who, how
 * many, and every warning inside it; open, it is the messages themselves, newest first.
 */

const NOW = new Date(2026, 8, 9, 12, 0);
const ACCOUNT = makeCommAccount('personal', { id: 'acct-personal', kind: 'gmail' });

function reply(id: string, sender: string, hour: number, overrides: Partial<CommMessage> = {}) {
  return makeCommMessage(ACCOUNT.id, {
    id,
    thread_key: 'potluck',
    tier: 'fyi',
    judged_by: 'model',
    sender_handle: `${id}@example.com`,
    sender_name: sender,
    subject: 'Re: Saturday potluck',
    body: 'See you there.',
    received_at: new Date(2026, 8, 9, hour, 0).toISOString(),
    ...overrides,
  });
}

const THREAD = [
  reply('dana', 'Dana Whitfield', 11, { subject: 'Re: Saturday potluck — final headcount' }),
  reply('ana', 'Ana Ruiz', 10, { judged_by: 'refusal' }),
  reply('lee', 'Lee Park', 8, { subject: 'Re: Saturday potluck — count me in, +1' }),
];
const [CONVERSATION] = groupConversations(THREAD, [ACCOUNT]);

function Demo() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  if (CONVERSATION === undefined) return null;
  const { id, messages } = CONVERSATION;
  return (
    <ShelfConversation
      conversation={CONVERSATION}
      isChat={false}
      accountLabel="personal"
      people={[]}
      now={NOW}
      open={selectedId === id || messages.some((message) => message.id === selectedId)}
      onSelect={setSelectedId}
    >
      {messages.map((message) => (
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
            setSelectedId(next ?? id);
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
  component: Demo,
  decorators: [withFrame],
  parameters: {
    store: { comms: { accounts: [ACCOUNT] } },
    visualTest: { target: '[data-testid="conversation-frame"]' },
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {};

export const Open: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /3 messages/ }));
    await canvas.findAllByText(/count me in/);
  },
};
