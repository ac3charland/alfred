/**
 * The digest's four reference states, as facts: what a normal Saturday, a Saturday with no model,
 * a Saturday with no plan, and a quiet Sunday each look like. Shared by `format.test.ts` and
 * `scripts/digest-preview.ts`, so the demo prints exactly what the suite pins.
 *
 * Every name and line is invented. `planHtml` is `weekly-plan.html` next door, passed in so this
 * module needs no file access.
 */
import type { DigestTaskRow } from '../due';
import type { DigestAsk, DigestFacts } from '../facts';
import type { DigestQueueRow } from '../threads';

const WIRE_NULL = JSON.parse('null') as null;

/** 07:00 CST on Saturday, Nov 7 2026, and on the Sunday after. */
export const SATURDAY = new Date('2026-11-07T13:00:00Z');
export const SUNDAY = new Date('2026-11-08T13:00:00Z');
export const ZONE = 'America/Chicago';
export const APP_URL = 'https://alfred-six-gamma.vercel.app';

let created = 0;
export function task(title: string, fields: Partial<DigestTaskRow> = {}): DigestTaskRow {
  created += 1;
  return {
    id: fields.id ?? title,
    parent_id: fields.parent_id ?? WIRE_NULL,
    title,
    status: fields.status ?? 'active',
    priority: fields.priority ?? WIRE_NULL,
    due_date: fields.due_date ?? WIRE_NULL,
    due_time: fields.due_time ?? WIRE_NULL,
    created_at: fields.created_at ?? `2026-10-${String(10 + (created % 20))}T00:00:00Z`,
  };
}

export function ask(tier: 'asap' | 'today', sender: string, text: string): DigestAsk {
  return { tier, sender, account: 'iMessage', ask: text, received_at: '2026-11-07T12:00:00Z' };
}

export function plan(html: string): NonNullable<DigestFacts['plan']> {
  return { id: 'plan-1', uploaded_at: '2026-11-06T22:00:00Z', html };
}

export function normalFacts(planHtml: string): DigestFacts {
  return {
    tasks: [
      task('Send RealPlay October invoice', {
        due_date: '2026-11-05',
        created_at: '2026-10-01T00:00:00Z',
      }),
      task('Plan Motivic beta', {
        id: 'beta',
        due_date: '2026-11-12',
        created_at: '2026-10-02T00:00:00Z',
      }),
      task('Write the beta invite', { parent_id: 'beta', due_date: '2026-11-06' }),
      task('Call the dentist about the crown', { due_date: '2026-11-07', due_time: '15:00:00' }),
      task('Draft Motivic chord-voicing notes', {
        due_date: '2026-11-07',
        priority: 'high',
        created_at: '2026-10-03T00:00:00Z',
      }),
      task('Pick a post-show bedtime', {
        due_date: '2026-11-07',
        created_at: '2026-10-04T00:00:00Z',
      }),
      task('Not yet', { due_date: '2026-11-09' }),
    ],
    comms: {
      counts: { asap: 1, today: 2, whenever: 6 },
      asks: [
        ask('asap', 'Dana', 'Can you confirm Thursday’s rehearsal time?'),
        ask('today', 'Chad', 'Wants your read on the 2.4 release notes.'),
        ask('today', 'Mom', 'Asks whether you’re coming Sunday.'),
      ],
    },
    reader_waiting: 12,
    plan: plan(planHtml),
  };
}

export function noPlanFacts(planHtml: string): DigestFacts {
  return {
    ...normalFacts(planHtml),
    tasks: [
      task('Send RealPlay October invoice', { due_date: '2026-11-05' }),
      task('Call the dentist about the crown', { due_date: '2026-11-07', due_time: '15:00:00' }),
    ],
    comms: {
      counts: { asap: 1, today: 0, whenever: 6 },
      asks: [ask('asap', 'Dana', 'Can you confirm Thursday’s rehearsal time?')],
    },
    plan: WIRE_NULL,
  };
}

export function quietFacts(planHtml: string): DigestFacts {
  return {
    tasks: [],
    comms: { counts: { asap: 0, today: 0, whenever: 0 }, asks: [] },
    reader_waiting: 0,
    plan: plan(planHtml),
  };
}

let queued = 0;
/** One queued message, as `digest_facts` returns it in `comms.queue`. */
export function queueRow(
  tier: DigestQueueRow['tier'],
  sender: string,
  text: string,
  at: string,
  thread: { account: string; kind: string; key: string },
): DigestQueueRow {
  queued += 1;
  return {
    id: `q-${String(queued).padStart(3, '0')}`,
    tier,
    account_id: thread.account,
    account_kind: thread.kind,
    thread_key: thread.key,
    received_at: at,
    sender,
    account: thread.account,
    ask: text,
  };
}

/**
 * A Saturday whose queue is mostly threads: Dana's three-message invoice thread (ASAP because its
 * oldest message is), Mom's iMessage chat split by a quiet night into two, and two Whenever
 * messages on one thread. The RPC's per-message `counts` and `asks` ride along as it sends them,
 * so dropping `queue` gives the same morning as an RPC from before threads.
 */
export function threadedFacts(planHtml: string): DigestFacts {
  const invoice = { account: 'RealPlay', kind: 'gmail', key: 'invoice' };
  const mom = { account: 'iMessage', kind: 'imessage', key: 'mom' };
  const walkthrough = { account: 'personal', kind: 'gmail', key: 'walkthrough' };
  const draft = { account: 'personal', kind: 'gmail', key: 'draft' };
  const momAsks = 'Asking whether you’re coming Sunday — wants a yes or no.';
  const queue = [
    queueRow(
      'today',
      'Dana Whitfield',
      'Sent the revised invoice — see attached.',
      '2026-11-07T12:02:00Z',
      invoice,
    ),
    queueRow(
      'today',
      'Marco Ruiz',
      'Wants the PO number confirmed too.',
      '2026-11-07T11:40:00Z',
      invoice,
    ),
    queueRow(
      'asap',
      'Dana Whitfield',
      'Needs the Q3 invoice approved before the 5pm billing run.',
      '2026-11-07T11:14:00Z',
      invoice,
    ),
    queueRow('today', 'Mom', momAsks, '2026-11-07T10:02:00Z', mom),
    queueRow('today', 'Mom', 'Sunday? Let me know.', '2026-11-07T09:50:00Z', mom),
    queueRow(
      'today',
      'Priya Raghavan',
      'Waiting on your availability for the Thursday walkthrough.',
      '2026-11-06T22:00:00Z',
      walkthrough,
    ),
    queueRow('today', 'Mom', 'Can you pick up the cake on your way?', '2026-11-06T20:00:00Z', mom),
    queueRow(
      'whenever',
      'Jae-won Sohn',
      'Wants your notes on the draft before he circulates it.',
      '2026-10-12T15:00:00Z',
      draft,
    ),
    queueRow('whenever', 'Jae-won Sohn', 'Any thoughts yet?', '2026-10-10T15:00:00Z', draft),
  ];
  return {
    ...normalFacts(planHtml),
    comms: {
      counts: { asap: 1, today: 6, whenever: 2 },
      asks: [
        ask('asap', 'Dana Whitfield', 'Needs the Q3 invoice approved before the 5pm billing run.'),
        ask('today', 'Dana Whitfield', 'Sent the revised invoice — see attached.'),
        ask('today', 'Marco Ruiz', 'Wants the PO number confirmed too.'),
        ask('today', 'Mom', momAsks),
        ask('today', 'Mom', 'Sunday? Let me know.'),
      ],
      queue,
    },
  };
}

/** {@link threadedFacts} as an RPC from before threads sends it: no `queue`. */
export function unthreadedFacts(planHtml: string): DigestFacts {
  const facts = threadedFacts(planHtml);
  const { queue: _dropped, ...legacy } = facts.comms;
  return { ...facts, comms: legacy };
}

/** One reference state: the facts, the instant, and the opener a model would have written. */
export interface DigestState {
  facts: DigestFacts;
  now: Date;
  opener: string | undefined;
}

export const OPENERS = {
  normal:
    'Long-run day, so the shape is: clear Dana’s rehearsal question first, then finish the RealPlay invoice that slipped Thursday before you head out. The Motivic notes are the week’s Rock 1 thread — an hour this afternoon keeps the win condition in reach.',
  noPlan:
    'No week plan covers today, so the list below is the whole picture: the invoice is two days late and Dana is waiting on you — those two first.',
  quiet: 'Nothing is due and no one is waiting on you. The plan has today as a rest day — take it.',
} as const;

export function digestStates(planHtml: string): Record<string, DigestState> {
  return {
    normal: { facts: normalFacts(planHtml), now: SATURDAY, opener: OPENERS.normal },
    'model-unavailable': { facts: normalFacts(planHtml), now: SATURDAY, opener: undefined },
    'no-plan': { facts: noPlanFacts(planHtml), now: SATURDAY, opener: OPENERS.noPlan },
    quiet: { facts: quietFacts(planHtml), now: SUNDAY, opener: OPENERS.quiet },
    threaded: { facts: threadedFacts(planHtml), now: SATURDAY, opener: OPENERS.normal },
    unthreaded: { facts: unthreadedFacts(planHtml), now: SATURDAY, opener: OPENERS.normal },
  };
}
