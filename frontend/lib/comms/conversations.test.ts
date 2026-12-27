import { CONVERSATION_GAP_MS, groupConversations } from './conversations';
import { makeCommMessage, resetCommFixtureClock } from './fixtures';

const ACCOUNTS = [
  { id: 'mail', kind: 'gmail' as const },
  { id: 'phone', kind: 'imessage' as const },
];
const BASE = Date.UTC(2026, 8, 9, 12, 0);
const at = (offset: number): string => new Date(BASE + offset).toISOString();

function row(account: string, id: string, thread: string, offset: number) {
  return makeCommMessage(account, { id, thread_key: thread, received_at: at(offset) });
}

const ids = (shelf: ReturnType<typeof row>[]) =>
  groupConversations(shelf, ACCOUNTS).map((conversation) =>
    conversation.messages.map((message) => message.id),
  );

beforeEach(() => {
  resetCommFixtureClock();
});

describe('groupConversations', () => {
  it('groups by thread, newest first inside and between conversations', () => {
    const shelf = [
      row('mail', 'a', 't1', 1000),
      row('mail', 'b', 't2', 3000),
      row('mail', 'c', 't1', 4000),
    ];

    expect(ids(shelf)).toEqual([['c', 'a'], ['b']]);
    expect(groupConversations(shelf, ACCOUNTS)[0]?.newest.id).toBe('c');
  });

  it('keeps the same thread key on two accounts apart', () => {
    expect(ids([row('mail', 'a', 't', 2), row('phone', 'b', 't', 1)])).toEqual([['a'], ['b']]);
  });

  it('keeps a chat together at exactly the gap', () => {
    const shelf = [row('phone', 'a', 'chat', 0), row('phone', 'b', 'chat', CONVERSATION_GAP_MS)];

    expect(CONVERSATION_GAP_MS).toBe(6 * 60 * 60 * 1000);
    expect(ids(shelf)).toEqual([['b', 'a']]);
  });

  it('splits a chat one millisecond past the gap', () => {
    const shelf = [
      row('phone', 'a', 'chat', 0),
      row('phone', 'b', 'chat', CONVERSATION_GAP_MS + 1),
    ];

    expect(ids(shelf)).toEqual([['b'], ['a']]);
  });

  it('never splits email by time, nor an account it cannot find', () => {
    const weeks = 14 * 24 * 60 * 60 * 1000;

    expect(ids([row('mail', 'a', 't', 0), row('mail', 'b', 't', weeks)])).toEqual([['b', 'a']]);
    expect(ids([row('gone', 'c', 't', 0), row('gone', 'd', 't', weeks)])).toEqual([['d', 'c']]);
  });

  it('breaks a tie between newest messages by id', () => {
    expect(ids([row('mail', 'z', 't1', 5), row('mail', 'a', 't2', 5)])).toEqual([['a'], ['z']]);
  });

  it('is named for its oldest message, so a newer one joining does not rename it', () => {
    const before = [row('mail', 'old', 't', 1)];
    const after = [...before, row('mail', 'new', 't', 2)];

    expect(groupConversations(before, ACCOUNTS)[0]?.id).toBe('conv:old');
    expect(groupConversations(after, ACCOUNTS)[0]?.id).toBe('conv:old');
  });
});
