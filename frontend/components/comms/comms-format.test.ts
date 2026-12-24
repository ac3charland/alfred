import { makeCommAccount, makeCommMessage, makeCommPerson } from '@/lib/comms/fixtures';
import type { CommPersonWithHandles } from '@/lib/types';

import {
  TIER_LABEL,
  accountLabel,
  conversationAskLine,
  conversationWho,
  formatElapsed,
  formatMessageTime,
  senderLabel,
} from './comms-format';

const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';

// Every instant is built from LOCAL calendar parts and read back through a local-time
// formatter, so the assertions hold in whatever zone the suite runs in (macOS locally, UTC in
// CI) rather than pinning the machine to one.
const NOW = new Date(2026, 8, 9, 12, 0);

describe('formatMessageTime', () => {
  it('shows the clock time for a message that arrived today', () => {
    expect(formatMessageTime(new Date(2026, 8, 9, 9, 14).toISOString(), NOW)).toBe('09:14');
  });

  it('pads both halves so the column stays aligned', () => {
    expect(formatMessageTime(new Date(2026, 8, 9, 8, 2).toISOString(), NOW)).toBe('08:02');
  });

  it('names yesterday rather than making the reader subtract a day', () => {
    expect(formatMessageTime(new Date(2026, 8, 8, 23, 55).toISOString(), NOW)).toBe('Yesterday');
  });

  it('falls back to a calendar date inside the same year', () => {
    expect(formatMessageTime(new Date(2026, 7, 19, 16, 30).toISOString(), NOW)).toBe('Aug 19');
  });

  it('carries the year once the message is from an earlier one', () => {
    expect(formatMessageTime(new Date(2025, 6, 16, 10, 0).toISOString(), NOW)).toBe('Jul 16, 2025');
  });

  it('renders nothing for an unparseable timestamp rather than "Invalid Date"', () => {
    expect(formatMessageTime('not a date', NOW)).toBe('');
  });
});

describe('formatElapsed', () => {
  it('calls the last minute "just now"', () => {
    expect(formatElapsed(new Date(2026, 8, 9, 11, 59, 30).toISOString(), NOW)).toBe('just now');
  });

  it('counts whole minutes under an hour', () => {
    expect(formatElapsed(new Date(2026, 8, 9, 11, 35).toISOString(), NOW)).toBe('25m ago');
  });

  it('counts whole hours under a day', () => {
    expect(formatElapsed(new Date(2026, 8, 9, 9, 0).toISOString(), NOW)).toBe('3h ago');
  });

  it('counts whole days beyond that', () => {
    expect(formatElapsed(new Date(2026, 8, 7, 9, 0).toISOString(), NOW)).toBe('2d ago');
  });

  it('treats a future timestamp as just now rather than showing negative time', () => {
    expect(formatElapsed(new Date(2026, 8, 9, 13, 0).toISOString(), NOW)).toBe('just now');
  });
});

describe('senderLabel', () => {
  const person: CommPersonWithHandles = {
    ...makeCommPerson('Dana Whitfield'),
    comm_handles: [
      {
        id: 'h1',
        person_id: 'p1',
        handle: '+15550102233',
        kind: 'phone',
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  };

  it('prefers the roster name — the only name the owner chose', () => {
    const message = makeCommMessage(ACCOUNT, {
      sender_handle: '+1 (555) 010-2233',
      sender_name: 'Unknown',
    });
    expect(senderLabel(message, [person])).toBe('Dana Whitfield');
  });

  it('falls back to the sender-supplied name', () => {
    const message = makeCommMessage(ACCOUNT, {
      sender_handle: 'priya@example.com',
      sender_name: 'Priya Raghavan',
    });
    expect(senderLabel(message, [person])).toBe('Priya Raghavan');
  });

  it('falls back to the raw handle when nobody named the sender', () => {
    const message = makeCommMessage(ACCOUNT, {
      sender_handle: 'billing@northwind.co',
      sender_name: null,
    });
    expect(senderLabel(message, [])).toBe('billing@northwind.co');
  });
});

describe('accountLabel', () => {
  it('resolves the account a message came through', () => {
    const account = makeCommAccount('RealPlay');
    expect(accountLabel([account], account.id)).toEqual({ account, label: 'RealPlay' });
  });

  it('names the gap rather than rendering an empty field', () => {
    expect(accountLabel([], ACCOUNT)).toEqual({ account: undefined, label: 'unknown account' });
  });
});

describe('TIER_LABEL', () => {
  it('names all four tiers', () => {
    expect(TIER_LABEL).toEqual({
      asap: 'ASAP',
      today: 'Today',
      whenever: 'Whenever',
      fyi: 'FYI',
    });
  });
});

/** A shelf message from `name`; the lists below are written newest first. */
function from(name: string, overrides: Parameters<typeof makeCommMessage>[1] = {}) {
  return makeCommMessage(ACCOUNT, {
    sender_name: name,
    sender_handle: `${name.toLowerCase().replaceAll(' ', '.')}@example.com`,
    ...overrides,
  });
}

describe('the collapsed conversation’s two lines', () => {
  const GMAIL = makeCommAccount('personal', { kind: 'gmail' });
  const IMESSAGE = makeCommAccount('iMessage', { kind: 'imessage' });

  it('names the distinct senders of a thread, newest first, the roster’s names winning', () => {
    const roster: CommPersonWithHandles[] = [
      {
        ...makeCommPerson('Dana Whitfield'),
        comm_handles: [
          {
            id: 'h',
            person_id: 'p',
            handle: 'dana@example.com',
            kind: 'email',
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      },
    ];

    const messages = [from('Dana'), from('Lee Park'), from('Dana')];

    expect(conversationWho(messages, GMAIL, roster)).toBe('Dana Whitfield, Lee Park');
  });

  it('counts the senders past the second', () => {
    const messages = [from('Dana'), from('Lee'), from('Ana'), from('Sam')];

    expect(conversationWho(messages, GMAIL, [])).toBe('Dana, Lee +2');
  });

  it('calls a named group chat by its name', () => {
    const messages = [from('Sam', { chat_name: 'Climbing crew' })];

    expect(conversationWho(messages, IMESSAGE, [])).toBe('Climbing crew');
  });

  it('lists an unnamed group chat’s members, by the names its messages give them', () => {
    const participants = ['sam@example.com', 'lee@example.com', '+15550100000'];
    const messages = [from('Lee', { participants }), from('Sam', { participants })];

    expect(conversationWho(messages, IMESSAGE, [])).toBe('Sam, Lee +1');
  });

  it('reads a one-to-one chat as its sender', () => {
    const messages = [from('Mom', { participants: ['mom@example.com'] })];

    expect(conversationWho(messages, IMESSAGE, [])).toBe('Mom');
  });

  it('reads an email thread by who wrote, whatever its recipient list says', () => {
    const messages = [from('Dana', { participants: ['a@x.com', 'b@x.com'] })];

    expect(conversationWho(messages, GMAIL, [])).toBe('Dana');
  });

  it('leaves the newest line unprefixed when one person wrote everything', () => {
    const messages = [from('Mom', { body: 'The gutters are done.' }), from('Mom')];

    expect(conversationAskLine(messages, [])).toBe('The gutters are done.');
  });

  it('attributes the newest line when there are several senders', () => {
    const messages = [from('Sam', { subject: 'Re: Saturday' }), from('Lee')];

    expect(conversationAskLine(messages, [])).toBe('Sam: Re: Saturday');
  });
});
