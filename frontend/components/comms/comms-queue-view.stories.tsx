import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import { expect, userEvent, within } from 'storybook/test';

import {
  makeCommAccount,
  makeCommHealth,
  makeCommMessage,
  makeCommVerdict,
  makeCommsSeed,
} from '@/lib/comms/fixtures';
import type { CommMessage, CommPersonWithHandles, CommVerdict } from '@/lib/types';

import { CommsQueueView } from './comms-queue-view';

/**
 * The two pictures the epic draws: a deliberately bad day, with every failure surface the module
 * asserts drawn at once, and the resting state it exists to produce.
 *
 * Both are snapshotted, because most of what they show cannot be produced on demand from real
 * data — a stalled classifier, a rejected token, a message nothing could judge, a row five days
 * from deletion — and a surface no test can reach is a surface that silently rots.
 *
 * Every instant is built from LOCAL calendar parts against a PINNED `now`, and the view is given
 * that same `now`, so the rendered clock times and "3h ago" strings are identical in every
 * timezone and on every day the suite runs.
 */

const NOW = new Date(2026, 8, 9, 12, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An instant this many milliseconds before the pinned `now`. */
const ago = (millis: number): string => new Date(NOW.getTime() - millis).toISOString();
/** A clock time earlier today, so the row's time column reads as the mockup draws it. */
const todayAt = (hour: number, minute: number): string =>
  new Date(2026, 8, 9, hour, minute).toISOString();

const PERSONAL = makeCommAccount('personal', {
  id: 'acct-personal',
  kind: 'gmail',
  last_seen_at: ago(2 * MINUTE),
});

const REALPLAY_LIVE = makeCommAccount('RealPlay', {
  id: 'acct-realplay',
  kind: 'gmail',
  last_seen_at: ago(3 * MINUTE),
});

/** Polls are running and being refused — the account is dead, not quiet. */
const REALPLAY_ERRORING = makeCommAccount('RealPlay', {
  id: 'acct-realplay',
  kind: 'gmail',
  last_seen_at: ago(4 * HOUR),
  last_error: 'the refresh token was rejected',
  last_error_at: ago(40 * MINUTE),
});

const WORKMAIL_LIVE = makeCommAccount('WorkMail', {
  id: 'acct-workmail',
  kind: 'imap',
  home: 'daemon',
  expected_interval_seconds: 900,
  last_seen_at: ago(4 * MINUTE),
});

const WORKMAIL_ASLEEP = makeCommAccount('WorkMail', {
  id: 'acct-workmail',
  kind: 'imap',
  home: 'daemon',
  expected_interval_seconds: 900,
  last_seen_at: ago(3 * HOUR),
});

const IMESSAGE_LIVE = makeCommAccount('iMessage', {
  id: 'acct-imessage',
  kind: 'imessage',
  home: 'daemon',
  expected_interval_seconds: 900,
  last_seen_at: ago(5 * MINUTE),
});

/** The same two Worker-polled mailboxes as the tab last heard about them, hours ago. */
const PERSONAL_STALE = makeCommAccount('personal', {
  id: 'acct-personal',
  kind: 'gmail',
  last_seen_at: ago(3 * HOUR),
});

const REALPLAY_STALE = makeCommAccount('RealPlay', {
  id: 'acct-realplay',
  kind: 'gmail',
  last_seen_at: ago(3 * HOUR),
});

const IMESSAGE_ASLEEP = makeCommAccount('iMessage', {
  id: 'acct-imessage',
  kind: 'imessage',
  home: 'daemon',
  expected_interval_seconds: 900,
  last_seen_at: ago(3 * HOUR),
});

function person(
  id: string,
  name: string,
  handle: string,
  priority: CommPersonWithHandles['priority'] = 'high',
): CommPersonWithHandles {
  return {
    id,
    name,
    priority,
    notes: null,
    created_at: '2026-01-01T00:00:00Z',
    comm_handles: [
      {
        id: `${id}-h`,
        person_id: id,
        handle,
        kind: handle.includes('@') ? 'email' : 'phone',
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  };
}

const ROSTER = [
  person('p-dana', 'Dana Whitfield', 'dana@realplay.example'),
  person('p-tomas', 'Tomas Berg', '+15550102233'),
];

const VERDICTS: CommVerdict[] = [];

/** A judged row, with the verdict that explains it — the "Why:" line the detail shows. */
function judged(accountId: string, overrides: Partial<CommMessage>, reason: string): CommMessage {
  const verdict = makeCommVerdict('pending', { reason, tier: overrides.tier ?? 'today' });
  const message = makeCommMessage(accountId, {
    judged_by: 'model',
    verdict_id: verdict.id,
    ...overrides,
  });
  VERDICTS.push({ ...verdict, message_id: message.id });
  return message;
}

const ASAP_ROW = judged(
  REALPLAY_ERRORING.id,
  {
    id: 'm-dana',
    tier: 'asap',
    sender_handle: 'dana@realplay.example',
    sender_name: 'Dana Whitfield',
    subject: 'Q3 invoice — approval needed',
    body: 'The billing run goes out at 5pm and the Q3 invoice is still unapproved. Can you take a look before then?',
    ask: 'Needs the Q3 invoice approved before the 5pm billing run.',
    rfc822_message_id: '<q3-invoice-99@realplay.example>',
    received_at: todayAt(9, 14),
  },
  'Dana is on the priority roster and named a hard deadline today.',
);

const TODAY_ROWS = [
  judged(
    IMESSAGE_ASLEEP.id,
    {
      id: 'm-mom',
      tier: 'today',
      sender_handle: '+15550119876',
      sender_name: 'Mom',
      body: 'Are you coming Sunday? Need to know for the table.',
      ask: 'Asking whether you’re coming Sunday — wants a yes or no.',
      received_at: todayAt(8, 2),
    },
    'A direct question with a yes-or-no answer, and no stated deadline beyond Sunday.',
  ),
  judged(
    PERSONAL.id,
    {
      id: 'm-priya',
      tier: 'today',
      sender_handle: 'priya@example.com',
      sender_name: 'Priya Raghavan',
      subject: 'Thursday walkthrough',
      body: 'Let me know what times work for the Thursday walkthrough and I’ll book the room.',
      ask: 'Waiting on your availability for the Thursday walkthrough.',
      rfc822_message_id: '<walkthrough-4@example.com>',
      received_at: new Date(2026, 8, 8, 16, 40).toISOString(),
    },
    'She is blocked on an answer to schedule the session.',
  ),
  // The other half of the can't-read rule: classified WITH the attachment named, and queued on
  // the strength of who sent it rather than on anything alfred could read.
  judged(
    IMESSAGE_ASLEEP.id,
    {
      id: 'm-tomas',
      tier: 'today',
      sender_handle: '+15550102233',
      sender_name: 'Tomas Berg',
      body: '',
      has_attachments: true,
      ask: 'A photo and no text, from a priority person — queued on that basis. alfred can’t read what it’s asking. Open it.',
      received_at: todayAt(8, 41),
    },
    'No readable text; the sender is on the priority roster, so it is queued rather than shelved.',
  ),
  // Nothing judged this at all: the ceiling was reached, and unknown is not nothing.
  makeCommMessage(REALPLAY_ERRORING.id, {
    id: 'm-billing',
    tier: 'today',
    judged_by: 'unjudged',
    classify_attempts: 5,
    sender_handle: 'billing@northwind.co',
    sender_name: null,
    subject: 'Statement 4471',
    body: 'Statement attached.',
    ask: 'Not judged — five attempts, none of them usable. Treated as owed until it can be read.',
    rfc822_message_id: '<statement-4471@northwind.co>',
    received_at: todayAt(7, 55),
  }),
];

const MARCUS = judged(
  PERSONAL.id,
  {
    id: 'm-marcus',
    tier: 'whenever',
    sender_handle: 'marcus@example.com',
    sender_name: 'Marcus Okonkwo',
    subject: 'Intro?',
    body: 'Any chance you could introduce me to someone on the platform team? No rush at all.',
    ask: 'Asked for an intro to someone on the platform team. No deadline given.',
    rfc822_message_id: '<intro-12@example.com>',
    received_at: new Date(2026, 7, 19, 11, 5).toISOString(),
  },
  'A real request with no date attached, so it is owed but undated.',
);

/** Fifty-five days old: inside the last week of its sixty, and still owed. */
const EXPIRING = judged(
  PERSONAL.id,
  {
    id: 'm-jaewon',
    tier: 'whenever',
    sender_handle: 'jaewon@example.com',
    sender_name: 'Jae-won Sohn',
    subject: 'Draft',
    body: 'Would love your notes on the draft before I circulate it more widely.',
    ask: 'Wants your notes on the draft before he circulates it. No date named.',
    rfc822_message_id: '<draft-7@example.com>',
    received_at: new Date(NOW.getTime() - 55 * DAY + 2 * HOUR).toISOString(),
  },
  'A request with no date attached.',
);

/**
 * The queue in threads. Dana's invoice thread is three messages on one key — her ASAP ask, then
 * Marco's and her own Today follow-ups — so it is ONE row, in ASAP. Mom's chat is two rows: two
 * texts this morning, and last night's, which an overnight gap splits off. Jae-won's two Whenever
 * messages are one thread carrying its soonest deletion.
 */
const THREADED: CommMessage[] = [
  judged(
    REALPLAY_LIVE.id,
    {
      id: 'm-thread-ask',
      thread_key: 'q3-invoice',
      tier: 'asap',
      sender_handle: 'dana@realplay.example',
      sender_name: 'Dana Whitfield',
      subject: 'Q3 invoice — approval needed',
      body: 'The billing run goes out at 5pm and the Q3 invoice is still unapproved.',
      ask: 'Needs the Q3 invoice approved before the 5pm billing run.',
      rfc822_message_id: '<q3-invoice-99@realplay.example>',
      received_at: todayAt(9, 14),
    },
    'Dana is on the priority roster and named a hard deadline today.',
  ),
  judged(
    REALPLAY_LIVE.id,
    {
      id: 'm-thread-po',
      thread_key: 'q3-invoice',
      tier: 'today',
      sender_handle: 'marco@realplay.example',
      sender_name: 'Marco Ruiz',
      subject: 'Re: Q3 invoice — approval needed',
      body: "Dana — while you're in there, can you confirm the PO number on the Q3 invoice? Finance flagged it.",
      ask: 'Wants the PO number confirmed too.',
      rfc822_message_id: '<q3-invoice-po@realplay.example>',
      received_at: todayAt(9, 40),
    },
    'A second, smaller ask on the same thread.',
  ),
  judged(
    REALPLAY_LIVE.id,
    {
      id: 'm-thread-revised',
      thread_key: 'q3-invoice',
      tier: 'today',
      sender_handle: 'dana@realplay.example',
      sender_name: 'Dana Whitfield',
      subject: 'Re: Q3 invoice — approval needed',
      body: '',
      has_attachments: true,
      ask: 'Sent the revised invoice — see attached.',
      rfc822_message_id: '<q3-invoice-revised@realplay.example>',
      received_at: todayAt(10, 2),
    },
    'A follow-up carrying the revised invoice.',
  ),
  judged(
    IMESSAGE_LIVE.id,
    {
      id: 'm-mom-sunday',
      thread_key: 'chat-mom',
      tier: 'today',
      sender_handle: '+15550119876',
      sender_name: 'Mom',
      body: 'Are you coming Sunday? Need to know for the table.',
      ask: 'Asking whether you’re coming Sunday — wants a yes or no.',
      received_at: todayAt(8, 2),
    },
    'A direct yes-or-no question.',
  ),
  judged(
    IMESSAGE_LIVE.id,
    {
      id: 'm-mom-sunday-2',
      thread_key: 'chat-mom',
      tier: 'today',
      sender_handle: '+15550119876',
      sender_name: 'Mom',
      body: 'Sunday? Let me know.',
      ask: 'Sunday? Let me know.',
      received_at: todayAt(7, 51),
    },
    'The same question, asked again.',
  ),
  judged(
    IMESSAGE_LIVE.id,
    {
      id: 'm-mom-cake',
      thread_key: 'chat-mom',
      tier: 'today',
      sender_handle: '+15550119876',
      sender_name: 'Mom',
      body: 'Can you pick up the cake on your way?',
      ask: 'Can you pick up the cake on your way?',
      received_at: new Date(2026, 8, 8, 19, 30).toISOString(),
    },
    'A favour asked for a specific trip.',
  ),
  ...TODAY_ROWS.filter((message) => message.id === 'm-priya'),
  { ...EXPIRING, thread_key: 'draft' },
  judged(
    PERSONAL.id,
    {
      id: 'm-jaewon-2',
      thread_key: 'draft',
      tier: 'whenever',
      sender_handle: 'jaewon@example.com',
      sender_name: 'Jae-won Sohn',
      subject: 'Re: Draft',
      body: 'No rush, whenever you get a minute.',
      ask: 'Says there is no rush.',
      rfc822_message_id: '<draft-8@example.com>',
      received_at: new Date(NOW.getTime() - 40 * DAY).toISOString(),
    },
    'No date named.',
  ),
];

/**
 * The shelf, at the size sixty days of FYI actually reaches. Seeded in full rather than
 * faked, because the number in the summary line IS the shelf's length — and because the
 * collapsed shelf mounting none of them is the thing worth proving at this size.
 */
function shelfRows(count: number): CommMessage[] {
  return Array.from({ length: count }, (_, index) =>
    makeCommMessage(PERSONAL.id, {
      id: `shelf-${String(index)}`,
      tier: 'fyi',
      judged_by: 'model',
      sender_handle: `sender${String(index)}@example.com`,
      subject: 'Receipt',
      body: 'Your order has shipped.',
      ask: 'Nothing asked.',
      received_at: new Date(NOW.getTime() - (index + 1) * HOUR).toISOString(),
    }),
  );
}

/**
 * Real conversations on the shelf: a four-message email thread with one refused reply, and one
 * iMessage chat whose two bursts are more than six hours apart — so it is two conversations, not
 * one — ahead of the single-message receipts.
 */
const SHELF_CONVERSATIONS: CommMessage[] = [
  ...[
    {
      at: todayAt(11, 40),
      from: 'Dana Whitfield',
      subject: 'Re: Saturday potluck — final headcount',
    },
    { at: todayAt(10, 31), from: 'Ana Ruiz', subject: 'Re: Saturday potluck', refused: true },
    { at: todayAt(8, 12), from: 'Lee Park', subject: 'Re: Saturday potluck — count me in, +1' },
    { at: ago(DAY), from: 'Dana Whitfield', subject: "Saturday potluck — who's in?" },
  ].map(({ at, from, subject, refused }, index) =>
    makeCommMessage(PERSONAL.id, {
      id: `potluck-${String(index)}`,
      thread_key: 'potluck',
      tier: 'fyi',
      judged_by: refused === true ? 'refusal' : 'model',
      sender_handle: `${from.split(' ', 1)[0]?.toLowerCase() ?? 'x'}@example.com`,
      sender_name: from,
      subject,
      received_at: at,
    }),
  ),
  ...[
    { at: todayAt(11, 47), body: 'Dad says the gutters are done 🎉' },
    { at: todayAt(11, 45), body: 'He only fell off the ladder once' },
    { at: ago(14 * HOUR), body: 'Night night' },
    { at: ago(15 * HOUR), body: 'Did you see the photos from the lake?' },
  ].map(({ at, body }, index) =>
    makeCommMessage('acct-imessage', {
      id: `tomas-${String(index)}`,
      thread_key: 'chat-tomas',
      tier: 'fyi',
      judged_by: 'model',
      sender_handle: '+15550102233',
      body,
      received_at: at,
    }),
  ),
];

/**
 * A week of iMessage history the owner had already answered before alfred ever saw it: inbound,
 * never judged, and cleared by the outbound reply that arrived in the same backfill.
 */
const ANSWERED_BACKFILL: CommMessage[] = Array.from({ length: 6 }, (_, index) =>
  makeCommMessage('acct-imessage', {
    id: `backfilled-${String(index)}`,
    sender_handle: '+15551230000',
    body: 'Answered days before alfred saw it.',
    received_at: ago((index + 1) * DAY),
    cleared_at: ago((index + 1) * DAY - HOUR),
    cleared_by: 'reply',
  }),
);

/** A fixed-width frame so the snapshot is a tight, deterministic crop of the module. */
const withFrame: Decorator = (Story) => (
  <div data-testid="comms-frame" className="w-[760px] bg-background">
    <Story />
  </div>
);

const meta = {
  title: 'Comms/CommsQueueView',
  component: CommsQueueView,
  decorators: [withFrame],
  args: { now: NOW },
} satisfies Meta<typeof CommsQueueView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shared by the still and the expanded-row story, so both draw the same day. */
const BAD_DAY_PARAMETERS = {
  store: {
    comms: {
      accounts: [PERSONAL, REALPLAY_ERRORING, WORKMAIL_ASLEEP, IMESSAGE_ASLEEP],
      messages: [ASAP_ROW, ...TODAY_ROWS, MARCUS, EXPIRING, ...shelfRows(2417)],
      verdicts: VERDICTS,
      health: makeCommHealth({
        last_run_at: ago(MINUTE),
        last_success_at: ago(3 * HOUR),
        last_error: 'anthropic: 529 overloaded',
        last_error_at: ago(2 * HOUR + 20 * MINUTE),
      }),
    },
    commsSettings: { people: ROSTER },
  },
  visualTest: { target: '[data-testid="comms-frame"]' },
};

/**
 * The bad day: one ASAP from a priority person, four on Today — including a photo-only
 * message alfred could not read and a row nothing judged at all — and two on Whenever, one
 * of them five days from the retention sweep. RealPlay's token has been rejected, the Mac is
 * asleep so both of its sources are stale, and the classifier itself has stopped judging.
 */
export const BadDay: Story = { parameters: BAD_DAY_PARAMETERS };

/**
 * The state the module exists to produce, reached by draining rather than by being empty:
 * ASAP and Today at zero, Whenever still holding the three-week-old row that
 * tier exists for, every dot green and no banner.
 */
export const Resting: Story = {
  parameters: {
    store: {
      comms: {
        accounts: [PERSONAL, REALPLAY_LIVE, WORKMAIL_LIVE, IMESSAGE_LIVE],
        messages: [MARCUS, ...shelfRows(2441)],
        verdicts: VERDICTS,
        health: makeCommHealth({ last_run_at: ago(MINUTE), last_success_at: ago(MINUTE) }),
      },
      commsSettings: { people: ROSTER },
    },
    visualTest: { target: '[data-testid="comms-frame"]' },
  },
};

/**
 * A backfill of threads the owner answered days ago, which is what the FIRST hour after the
 * classifier is switched on actually looks like. The daemon brings in a week of iMessage history,
 * the owner's own replies in it drain their threads on arrival, and those inbound rows are left
 * permanently unjudged — correctly, since the sweep never judges a row a reply already cleared.
 *
 * Every dot is green, judgment is working, and there must be NO classifier banner: reading those
 * rows as a queue nothing is judging reported an outage dated a week before the classifier had
 * been switched on at all.
 */
export const FreshlyActivated: Story = {
  parameters: {
    store: {
      comms: {
        accounts: [PERSONAL, REALPLAY_LIVE, WORKMAIL_LIVE, IMESSAGE_LIVE],
        messages: [MARCUS, ...ANSWERED_BACKFILL, ...shelfRows(2441)],
        verdicts: VERDICTS,
        health: makeCommHealth({ last_run_at: ago(MINUTE), last_success_at: ago(MINUTE) }),
      },
      commsSettings: { people: ROSTER },
    },
    visualTest: { target: '[data-testid="comms-frame"]' },
  },
};

/** The bad day with the ASAP row opened: the four verbs, the body, and the verdict's reason. */
export const RowExpanded: Story = {
  parameters: BAD_DAY_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByText(ASAP_ROW.ask ?? ''));
    await canvas.findByRole('button', { name: 'Not replying' });
  },
};

/**
 * A tab that has been left open, in the background, for hours. `CommsProvider`'s poll no-ops
 * while the tab is hidden, so nothing has re-read the snapshot since the owner left — the view
 * is still holding the roster it was seeded with, and because health is read against a ticking
 * clock, that frozen roster has decayed on its own into three amber dots accusing three healthy
 * sources of having died.
 *
 * The story runs the real recovery (ALF-227, ALF-258): returning to the foreground makes the
 * store re-read `GET /api/comms/snapshot`, which is stubbed here to answer what the poll would
 * actually find. What is snapshotted is the state AFTER that re-read — every dot green, every
 * accusation withdrawn — so the pixels this fix exists to restore are gated.
 */
export const RecoversAfterTimeAway: Story = {
  decorators: [
    (Story) => {
      globalThis.fetch = (() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              makeCommsSeed({
                accounts: [PERSONAL, REALPLAY_LIVE, WORKMAIL_LIVE, IMESSAGE_LIVE],
                messages: [MARCUS, ...shelfRows(2441)],
                verdicts: VERDICTS,
                health: makeCommHealth({ last_run_at: ago(MINUTE), last_success_at: ago(MINUTE) }),
              }),
            ),
        })) as unknown as typeof fetch;
      return <Story />;
    },
  ],
  parameters: {
    store: {
      comms: {
        // What the tab still holds: the seed it loaded with, hours stale on this clock.
        accounts: [PERSONAL_STALE, REALPLAY_STALE, WORKMAIL_ASLEEP, IMESSAGE_ASLEEP],
        messages: [MARCUS, ...shelfRows(2441)],
        verdicts: VERDICTS,
        health: makeCommHealth({ last_run_at: ago(3 * HOUR), last_success_at: ago(3 * HOUR) }),
      },
      commsSettings: { people: ROSTER },
    },
    visualTest: { target: '[data-testid="comms-frame"]' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByLabelText('personal · stale');

    // The tab comes back to the front — the signal the owner actually feels.
    document.dispatchEvent(new Event('visibilitychange'));

    await canvas.findByLabelText('personal · live');
    await canvas.findByLabelText('RealPlay · live');
    await canvas.findByLabelText('WorkMail · live');
    await canvas.findByLabelText('iMessage · live');
  },
};

const THREADED_PARAMETERS = {
  store: {
    comms: {
      accounts: [PERSONAL, REALPLAY_LIVE, WORKMAIL_LIVE, IMESSAGE_LIVE],
      messages: [...THREADED, ...shelfRows(12)],
      verdicts: VERDICTS,
      health: makeCommHealth({ last_run_at: ago(MINUTE), last_success_at: ago(MINUTE) }),
    },
    commsSettings: { people: ROSTER },
  },
  visualTest: { target: '[data-testid="comms-frame"]' },
};

/**
 * The queue in threads, collapsed: Dana's three-message thread is one ASAP row whose line is the
 * ASAP ask, attributed because two people wrote in it; Mom's chat is two Today rows split by a
 * quiet night; every count counts threads.
 */
export const ThreadedQueue: Story = { parameters: THREADED_PARAMETERS };

/** Dana's thread selected: its four verbs sit between the header and its messages. */
export const ThreadedQueueThreadSelected: Story = {
  parameters: THREADED_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /3 messages/ }));
    const asap = within(canvas.getByRole('region', { name: 'ASAP' }));
    const verbs = within(await asap.findByTestId('comms-thread-verbs'));
    await expect(verbs.getByRole('button', { name: 'Not replying' })).toBeVisible();
  },
};

/**
 * A message inside Dana's thread selected: Marco's follow-up shows its own detail and verbs, and
 * says "· Today" because its tier differs from the thread's; the header shows no verbs.
 */
export const ThreadedQueueMessageSelected: Story = {
  parameters: THREADED_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /3 messages/ }));
    await userEvent.click(await canvas.findByText('Wants the PO number confirmed too.'));
    await canvas.findByRole('button', { name: /Re-run classifier/ });
  },
};

/**
 * The shelf opened, drawn as conversations: the potluck thread is one row of four with its
 * refused reply rolled up onto it, the chat with Tomas is two rows (its bursts are more than six
 * hours apart), and a one-message conversation is an ordinary row. The thread is opened, so its
 * messages show beneath it as full rows, newest first.
 */
export const ShelfOpen: Story = {
  parameters: {
    store: {
      comms: {
        accounts: [PERSONAL, REALPLAY_LIVE, WORKMAIL_LIVE, IMESSAGE_LIVE],
        messages: [...SHELF_CONVERSATIONS, ...shelfRows(4)],
        verdicts: VERDICTS,
        health: makeCommHealth({ last_run_at: ago(MINUTE), last_success_at: ago(MINUTE) }),
      },
      commsSettings: { people: ROSTER },
    },
    visualTest: { target: '[data-testid="comms-frame"]' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /FYI · 12 messages/ }));
    await userEvent.click(await canvas.findByRole('button', { name: /4 messages/ }));
    await canvas.findByRole('button', { expanded: true, name: /4 messages/ });
  },
};
