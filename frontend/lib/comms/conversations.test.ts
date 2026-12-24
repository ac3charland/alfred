import { CONVERSATION_GAP_MS, groupConversations } from './conversations';
import { makeCommAccount, makeCommMessage, resetCommFixtureClock } from './fixtures';

const GMAIL = makeCommAccount('Personal Gmail', { id: 'acct-gmail', kind: 'gmail' });
const IMAP = makeCommAccount('Work', { id: 'acct-imap', kind: 'imap' });
const IMESSAGE = makeCommAccount('iMessage', { id: 'acct-imessage', kind: 'imessage' });
const ACCOUNTS = [GMAIL, IMAP, IMESSAGE];

const BASE = Date.parse('2026-03-01T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;

/** A shelved message `offsetMs` before BASE, on a given account and thread. */
function at(
  accountId: string,
  threadKey: string,
  offsetMs: number,
  id: string,
): ReturnType<typeof makeCommMessage> {
  return makeCommMessage(accountId, {
    id,
    thread_key: threadKey,
    tier: 'fyi',
    judged_by: 'model',
    received_at: new Date(BASE - offsetMs).toISOString(),
  });
}

/** Each conversation as its message ids, newest first. */
function ids(shelf: ReturnType<typeof makeCommMessage>[], accounts = ACCOUNTS): string[][] {
  return groupConversations(shelf, accounts).map((c) => c.messages.map((m) => m.id));
}

beforeEach(() => {
  resetCommFixtureClock();
});

describe('groupConversations', () => {
  it('collapses messages sharing an account and a thread key into one conversation', () => {
    const shelf = [
      at(GMAIL.id, 't1', 0, 'a'),
      at(GMAIL.id, 't2', HOUR, 'b'),
      at(GMAIL.id, 't1', 2 * HOUR, 'c'),
    ];

    expect(ids(shelf)).toEqual([['a', 'c'], ['b']]);
  });

  it('keeps the same thread key on two accounts apart: a key is per account', () => {
    const shelf = [at(GMAIL.id, 'same', 0, 'a'), at(IMAP.id, 'same', HOUR, 'b')];

    expect(ids(shelf)).toEqual([['a'], ['b']]);
  });

  it('splits an iMessage chat on a silence longer than the gap, and keeps exactly the gap together', () => {
    expect(CONVERSATION_GAP_MS).toBe(6 * HOUR);
    const shelf = [
      at(IMESSAGE.id, 'chat', 0, 'a'),
      // Exactly the gap after the next one: together.
      at(IMESSAGE.id, 'chat', HOUR, 'b'),
      at(IMESSAGE.id, 'chat', HOUR + CONVERSATION_GAP_MS, 'c'),
      // One millisecond past the gap: a new conversation.
      at(IMESSAGE.id, 'chat', HOUR + 2 * CONVERSATION_GAP_MS + 1, 'd'),
    ];

    expect(ids(shelf)).toEqual([['a', 'b', 'c'], ['d']]);
  });

  it('never splits an email thread by time, however long it runs', () => {
    const shelf = [
      at(GMAIL.id, 'thread', 0, 'a'),
      at(GMAIL.id, 'thread', 21 * 24 * HOUR, 'b'),
      at(IMAP.id, 'other', 0, 'c'),
      at(IMAP.id, 'other', 30 * 24 * HOUR, 'd'),
    ];

    expect(ids(shelf)).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('treats a message whose account is missing as not iMessage: no time split', () => {
    const shelf = [at('gone', 'chat', 0, 'a'), at('gone', 'chat', 3 * CONVERSATION_GAP_MS, 'b')];

    expect(ids(shelf)).toEqual([['a', 'b']]);
  });

  it('orders conversations by newest message, ties broken by that message id ascending', () => {
    const shelf = [
      at(GMAIL.id, 't3', 2 * HOUR, 'z'),
      at(GMAIL.id, 't2', 0, 'n'),
      at(GMAIL.id, 't1', 0, 'm'),
    ];

    expect(ids(shelf)).toEqual([['m'], ['n'], ['z']]);
  });

  it('lists a conversation newest first, whatever order the shelf arrived in', () => {
    const shelf = [
      at(GMAIL.id, 't', 3 * HOUR, 'old'),
      at(GMAIL.id, 't', 0, 'new'),
      at(GMAIL.id, 't', HOUR, 'mid'),
    ];

    const [conversation] = groupConversations(shelf, ACCOUNTS);

    expect(conversation?.messages.map((m) => m.id)).toEqual(['new', 'mid', 'old']);
    expect(conversation?.newest.id).toBe('new');
  });

  it("names a conversation for its oldest message, so a newer message joining doesn't change it", () => {
    const before = [at(GMAIL.id, 't', HOUR, 'first'), at(GMAIL.id, 't', 2 * HOUR, 'root')];
    const after = [at(GMAIL.id, 't', 0, 'joined'), ...before];

    expect(groupConversations(before, ACCOUNTS)[0]?.id).toBe('conv:root');
    expect(groupConversations(after, ACCOUNTS)[0]?.id).toBe('conv:root');
  });

  it('hands back nothing for an empty shelf', () => {
    expect(groupConversations([], ACCOUNTS)).toEqual([]);
  });
});
