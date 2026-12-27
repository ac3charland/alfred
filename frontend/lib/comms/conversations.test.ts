/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import type { CommMessage } from '@/lib/types';

import { CONVERSATION_GAP_MS, groupConversations, survivesWithout } from './conversations';
import { makeCommAccount, makeCommMessage } from './fixtures';

const MAIL = makeCommAccount('personal', { id: 'acct-mail', kind: 'gmail' });
const WORK = makeCommAccount('work', { id: 'acct-work', kind: 'imap' });
const TEXTS = makeCommAccount('iMessage', { id: 'acct-texts', kind: 'imessage' });
const ACCOUNTS = [MAIL, WORK, TEXTS];

const BASE = Date.UTC(2026, 8, 9, 12, 0);
const HOUR = 60 * 60 * 1000;

/** A shelf row in `thread`, having arrived `agoMs` before the base instant. */
function row(
  id: string,
  accountId: string,
  thread: string,
  agoMs: number,
  overrides: Partial<CommMessage> = {},
): CommMessage {
  return makeCommMessage(accountId, {
    id,
    thread_key: thread,
    tier: 'fyi',
    received_at: new Date(BASE - agoMs).toISOString(),
    ...overrides,
  });
}

/** Each conversation as the ids it holds, in order — the shape most assertions care about. */
function shape(messages: CommMessage[]): string[][] {
  return groupConversations(messages, ACCOUNTS).map((conversation) =>
    conversation.messages.map((message) => message.id),
  );
}

describe('groupConversations — what is one conversation', () => {
  it('collapses the rows that share an account and a thread', () => {
    expect(
      shape([
        row('a', MAIL.id, 't1', HOUR),
        row('b', MAIL.id, 't2', 2 * HOUR),
        row('c', MAIL.id, 't1', 3 * HOUR),
      ]),
    ).toEqual([['a', 'c'], ['b']]);
  });

  it('keeps one thread key on two accounts apart', () => {
    expect(shape([row('a', MAIL.id, 't', HOUR), row('b', WORK.id, 't', 2 * HOUR)])).toEqual([
      ['a'],
      ['b'],
    ]);
  });

  it('keeps an iMessage chat together across a gap of exactly the limit', () => {
    expect(
      shape([row('a', TEXTS.id, 'chat', 0), row('b', TEXTS.id, 'chat', CONVERSATION_GAP_MS)]),
    ).toEqual([['a', 'b']]);
  });

  it('splits an iMessage chat a millisecond past the limit', () => {
    expect(
      shape([row('a', TEXTS.id, 'chat', 0), row('b', TEXTS.id, 'chat', CONVERSATION_GAP_MS + 1)]),
    ).toEqual([['a'], ['b']]);
  });

  it('measures the gap between neighbours, so a long unbroken burst stays one', () => {
    expect(
      shape([
        row('a', TEXTS.id, 'chat', 0),
        row('b', TEXTS.id, 'chat', 5 * HOUR),
        row('c', TEXTS.id, 'chat', 10 * HOUR),
      ]),
    ).toEqual([['a', 'b', 'c']]);
  });

  it('allows six hours of silence', () => {
    expect(CONVERSATION_GAP_MS).toBe(6 * HOUR);
  });

  it('never splits email by time, however long the thread', () => {
    const weeks = 21 * 24 * HOUR;
    expect(
      shape([
        row('a', MAIL.id, 't', 0),
        row('b', MAIL.id, 't', weeks),
        row('c', WORK.id, 'u', HOUR),
        row('d', WORK.id, 'u', weeks),
      ]),
    ).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('does not split by time when the account row is missing', () => {
    expect(
      shape([row('a', 'acct-gone', 't', 0), row('b', 'acct-gone', 't', 3 * 24 * HOUR)]),
    ).toEqual([['a', 'b']]);
  });
});

describe('groupConversations — order and identity', () => {
  it('orders conversations by their newest message, and messages newest first', () => {
    expect(
      shape([
        row('old-reply', MAIL.id, 't1', 5 * HOUR),
        row('single', MAIL.id, 't2', 2 * HOUR),
        row('new-reply', MAIL.id, 't1', HOUR),
      ]),
    ).toEqual([['new-reply', 'old-reply'], ['single']]);
  });

  it('breaks a tie in arrival by the id, the way the server orders the shelf', () => {
    expect(
      shape([
        row('b', MAIL.id, 't2', HOUR),
        row('c', MAIL.id, 't3', HOUR),
        row('a', MAIL.id, 't1', HOUR),
      ]),
    ).toEqual([['a'], ['b'], ['c']]);
    expect(shape([row('b', MAIL.id, 't', HOUR), row('a', MAIL.id, 't', HOUR)])).toEqual([
      ['a', 'b'],
    ]);
  });

  it('names a conversation after its oldest message, and hands back its newest', () => {
    const [conversation] = groupConversations(
      [row('newest', MAIL.id, 't', 0), row('oldest', MAIL.id, 't', HOUR)],
      ACCOUNTS,
    );

    expect(conversation?.id).toBe('conv:oldest');
    expect(conversation?.newest.id).toBe('newest');
  });

  it('keeps its name when a newer message joins', () => {
    const thread = [row('a', TEXTS.id, 'chat', 2 * HOUR), row('b', TEXTS.id, 'chat', 3 * HOUR)];
    const [before] = groupConversations(thread, ACCOUNTS);
    const [after] = groupConversations([row('c', TEXTS.id, 'chat', HOUR), ...thread], ACCOUNTS);

    expect(after?.messages).toHaveLength(3);
    expect(after?.id).toBe(before?.id);
  });

  it('has nothing to say about an empty shelf', () => {
    expect(groupConversations([], ACCOUNTS)).toEqual([]);
  });
});

describe('survivesWithout — whether a conversation stays put when a message leaves it', () => {
  const thread = [
    row('newest', TEXTS.id, 'chat', 0),
    row('middle', TEXTS.id, 'chat', HOUR),
    row('oldest', TEXTS.id, 'chat', 2 * HOUR),
  ];
  const [conversation] = groupConversations(thread, ACCOUNTS);
  const survives = (id: string): boolean =>
    conversation !== undefined && survivesWithout(conversation, id, ACCOUNTS);

  it('does when two or more remain under the same name', () => {
    expect(survives('newest')).toBe(true);
    expect(survives('middle')).toBe(true);
  });

  it('does not when the oldest, which names it, leaves', () => {
    expect(survives('oldest')).toBe(false);
  });

  it('does not when one message would be left', () => {
    const [pair] = groupConversations(thread.slice(1), ACCOUNTS);
    expect(pair !== undefined && survivesWithout(pair, 'middle', ACCOUNTS)).toBe(false);
  });

  it('does not when the message bridged a gap and leaves one behind it', () => {
    const [bridged] = groupConversations(
      [
        row('late', TEXTS.id, 'chat', 0),
        row('bridge', TEXTS.id, 'chat', 5 * HOUR),
        row('early', TEXTS.id, 'chat', 10 * HOUR),
      ],
      ACCOUNTS,
    );

    expect(bridged !== undefined && survivesWithout(bridged, 'bridge', ACCOUNTS)).toBe(false);
  });
});
