import {
  CONVERSATION_GAP_MS,
  completingRows,
  groupConversations,
  threadsOpenAtEdge,
} from './conversations';
import { makeCommAccount, makeCommMessage, resetCommFixtureClock } from './fixtures';

const GMAIL = makeCommAccount('personal', { id: 'acct-gmail', kind: 'gmail' });
const WORK = makeCommAccount('work', { id: 'acct-work', kind: 'imap' });
const IMESSAGE = makeCommAccount('iMessage', { id: 'acct-imessage', kind: 'imessage' });
const ACCOUNTS = [GMAIL, WORK, IMESSAGE];

const START = Date.UTC(2026, 8, 9, 8, 0);
const HOUR = 60 * 60 * 1000;

/** A shelf row `offset` milliseconds after the start of the day under test. */
function row(accountId: string, id: string, offset: number, threadKey = 'thread') {
  return makeCommMessage(accountId, {
    id,
    thread_key: threadKey,
    tier: 'fyi',
    received_at: new Date(START + offset).toISOString(),
  });
}

function ids(conversations: ReturnType<typeof groupConversations>): string[][] {
  return conversations.map((conversation) => conversation.messages.map((message) => message.id));
}

beforeEach(() => {
  resetCommFixtureClock();
});

describe('groupConversations', () => {
  it('gathers the rows sharing an account and a thread key, newest first', () => {
    const grouped = groupConversations(
      [
        row(GMAIL.id, 'a', 0, 'potluck'),
        row(GMAIL.id, 'other', HOUR, 'statement'),
        row(GMAIL.id, 'b', 2 * HOUR, 'potluck'),
      ],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['b', 'a'], ['other']]);
    expect(grouped[0]?.newest.id).toBe('b');
  });

  it('keeps one thread key on two accounts apart', () => {
    const grouped = groupConversations([row(GMAIL.id, 'a', 0), row(WORK.id, 'b', HOUR)], ACCOUNTS);

    expect(ids(grouped)).toEqual([['b'], ['a']]);
  });

  it('keeps an iMessage chat together across a gap of exactly six hours', () => {
    const grouped = groupConversations(
      [row(IMESSAGE.id, 'a', 0), row(IMESSAGE.id, 'b', CONVERSATION_GAP_MS)],
      ACCOUNTS,
    );

    expect(CONVERSATION_GAP_MS).toBe(6 * HOUR);
    expect(ids(grouped)).toEqual([['b', 'a']]);
  });

  it('splits an iMessage chat on anything longer than the gap', () => {
    const grouped = groupConversations(
      [row(IMESSAGE.id, 'a', 0), row(IMESSAGE.id, 'b', CONVERSATION_GAP_MS + 1)],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['b'], ['a']]);
  });

  it('measures the gap between neighbours, not from the newest message', () => {
    const grouped = groupConversations(
      [row(IMESSAGE.id, 'a', 0), row(IMESSAGE.id, 'b', 5 * HOUR), row(IMESSAGE.id, 'c', 10 * HOUR)],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['c', 'b', 'a']]);
  });

  it('never splits email by time, however long the thread runs', () => {
    const week = 7 * 24 * HOUR;
    const grouped = groupConversations(
      [row(GMAIL.id, 'a', 0), row(GMAIL.id, 'b', 3 * week)],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['b', 'a']]);
  });

  it('does not split the rows of an account it cannot find', () => {
    const grouped = groupConversations(
      [row('acct-gone', 'a', 0), row('acct-gone', 'b', 24 * HOUR)],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['b', 'a']]);
  });

  it('orders conversations by their newest message, breaking a tie on its id', () => {
    const grouped = groupConversations(
      [
        row(GMAIL.id, 'zed', HOUR, 'z'),
        row(GMAIL.id, 'old', 0, 'o'),
        row(GMAIL.id, 'abe', HOUR, 'a'),
        row(GMAIL.id, 'late', 2 * HOUR, 'o'),
      ],
      ACCOUNTS,
    );

    expect(ids(grouped)).toEqual([['late', 'old'], ['abe'], ['zed']]);
  });

  it('names a conversation after its oldest message, so a newer one joining keeps the name', () => {
    const before = [row(GMAIL.id, 'a', 0), row(GMAIL.id, 'b', HOUR)];
    const [first] = groupConversations(before, ACCOUNTS);
    const [after] = groupConversations([...before, row(GMAIL.id, 'c', 2 * HOUR)], ACCOUNTS);

    expect(first?.id).toBe('conv:a');
    expect(after?.id).toBe('conv:a');
    expect(after?.newest.id).toBe('c');
  });
});

describe('threadsOpenAtEdge', () => {
  it('names every email thread on the page, whichever row happens to be oldest', () => {
    const page = [row(GMAIL.id, 'b', 48 * HOUR, 'potluck'), row(GMAIL.id, 'a', 0, 'statement')];

    expect(threadsOpenAtEdge(page, ACCOUNTS)).toEqual(['potluck', 'statement']);
  });

  it('names an iMessage chat only while the gap can still reach below the page', () => {
    const page = [
      row(IMESSAGE.id, 'far', CONVERSATION_GAP_MS + 1, 'far-chat'),
      row(IMESSAGE.id, 'near', CONVERSATION_GAP_MS, 'near-chat'),
      row(GMAIL.id, 'edge', 0, 'mail'),
    ];

    expect(threadsOpenAtEdge(page, ACCOUNTS)).toEqual(['near-chat', 'mail']);
  });

  it('names nothing for an empty page', () => {
    expect(threadsOpenAtEdge([], ACCOUNTS)).toEqual([]);
  });
});

describe('completingRows', () => {
  it('takes the older rows of a held email thread, and no one else’s', () => {
    const page = [row(GMAIL.id, 'c', 3 * HOUR)];
    const older = [
      row(GMAIL.id, 'b', 2 * HOUR),
      row(GMAIL.id, 'a', 0),
      row(WORK.id, 'elsewhere', HOUR),
      row(GMAIL.id, 'unrelated', HOUR, 'unheld-thread'),
    ];

    expect(completingRows(page, older, ACCOUNTS).map((message) => message.id)).toEqual(['b', 'a']);
  });

  it('stops an iMessage conversation at the first gap', () => {
    const page = [row(IMESSAGE.id, 'c', 20 * HOUR)];
    const older = [
      row(IMESSAGE.id, 'b', 15 * HOUR),
      row(IMESSAGE.id, 'yesterday', HOUR),
      row(IMESSAGE.id, 'earlier', 0),
    ];

    expect(completingRows(page, older, ACCOUNTS).map((message) => message.id)).toEqual(['b']);
  });

  it('never hands back a row the page already holds, nor the same row twice', () => {
    const edge = row(GMAIL.id, 'edge', HOUR);
    const tied = row(GMAIL.id, 'tied', HOUR);

    expect(completingRows([edge], [edge, tied, tied], ACCOUNTS)).toEqual([tied]);
  });
});
