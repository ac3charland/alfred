import { groupConversations } from '@/lib/comms/conversations';
import {
  makeCommAccount,
  makeCommHandle,
  makeCommMessage,
  makeCommPerson,
} from '@/lib/comms/fixtures';
import type { CommAccount, CommMessage, CommPersonWithHandles } from '@/lib/types';

import { conversationLine, conversationWho } from './conversation-format';

const GMAIL = makeCommAccount('Personal Gmail', { kind: 'gmail' });
const IMESSAGE = makeCommAccount('iMessage', { kind: 'imessage' });

const mom = makeCommPerson('Mom');
const PEOPLE: CommPersonWithHandles[] = [
  { ...mom, comm_handles: [makeCommHandle(mom.id, '+15550100001')] },
];

let minutes = 0;
/** A shelf row on one thread, each newer than the last built. */
function on(account: CommAccount, overrides: Partial<CommMessage> = {}): CommMessage {
  minutes += 1;
  return makeCommMessage(account.id, {
    thread_key: 'thread',
    tier: 'fyi',
    judged_by: 'model',
    received_at: new Date(Date.UTC(2026, 2, 1, 12, minutes)).toISOString(),
    ...overrides,
  });
}

/** The single conversation these rows make, newest first. */
function conversationOf(rows: CommMessage[]) {
  const [conversation] = groupConversations(rows, [GMAIL, IMESSAGE]);
  if (conversation === undefined) throw new Error('no conversation');
  return conversation;
}

describe('conversationWho', () => {
  it('names an email thread for its distinct senders, newest first, up to two then +N', () => {
    const thread = conversationOf([
      on(GMAIL, { sender_name: 'Dana Whitfield' }),
      on(GMAIL, { sender_name: 'Lee Park' }),
      on(GMAIL, { sender_name: 'Ana Ruiz' }),
      on(GMAIL, { sender_name: 'Dana Whitfield' }),
    ]);

    expect(conversationWho(thread, GMAIL, PEOPLE)).toBe('Dana Whitfield, Ana Ruiz +1');
  });

  it('lets the roster name a sender, so a phone number reads as a person', () => {
    const chat = conversationOf([
      on(IMESSAGE, { sender_handle: '+15550100001' }),
      on(IMESSAGE, { sender_handle: '+15550100001' }),
    ]);

    expect(conversationWho(chat, IMESSAGE, PEOPLE)).toBe('Mom');
  });

  it("names a group chat for the chat's own name", () => {
    const chat = conversationOf([
      on(IMESSAGE, { chat_name: 'Climbing crew', participants: ['+1555', '+1556'] }),
      on(IMESSAGE, { chat_name: 'Climbing crew', participants: ['+1555', '+1556'] }),
    ]);

    expect(conversationWho(chat, IMESSAGE, PEOPLE)).toBe('Climbing crew');
  });

  it('names an unnamed group chat for its participants, roster names first', () => {
    const participants = ['+15550100001', '+15550100002', '+15550100003'];
    const chat = conversationOf([
      on(IMESSAGE, { participants, sender_handle: '+15550100002' }),
      on(IMESSAGE, { participants, sender_handle: '+15550100002' }),
    ]);

    expect(conversationWho(chat, IMESSAGE, PEOPLE)).toBe('Mom, +15550100002 +1');
  });
});

describe('conversationLine', () => {
  it("is the newest message's own line when one person wrote the lot", () => {
    const thread = conversationOf([
      on(GMAIL, { sender_name: 'Chase', subject: 'Older statement' }),
      on(GMAIL, { sender_name: 'Chase', subject: 'Your statement is ready' }),
    ]);

    expect(conversationLine(thread, PEOPLE)).toBe('Your statement is ready');
  });

  it('says whose line it is once several people wrote', () => {
    const chat = conversationOf([
      on(IMESSAGE, { sender_name: 'Lee', body: 'on my way' }),
      on(IMESSAGE, { sender_name: 'Sam', body: 'see you at the wall at 6' }),
    ]);

    expect(conversationLine(chat, PEOPLE)).toBe('Sam: see you at the wall at 6');
  });
});
