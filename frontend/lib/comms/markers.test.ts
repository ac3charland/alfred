import { makeCommMessage, makeCommPerson, resetCommFixtureClock } from './fixtures';
import {
  EXPIRY_WARNING_DAYS,
  RETENTION_DAYS,
  attachmentNotRead,
  decodeFailed,
  expiresSoon,
  isFiltered,
  isRefused,
  isUnjudged,
  rollUpMarkers,
  rowMarkerKinds,
} from './markers';

const ACCOUNT = '00000000-0000-4000-8000-00000000000a';
const NOW = new Date('2026-03-01T12:00:00.000Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A message that arrived `age` days before {@link NOW}. */
function aged(age: number): ReturnType<typeof makeCommMessage> {
  return makeCommMessage(ACCOUNT, {
    received_at: new Date(NOW.getTime() - age * MS_PER_DAY).toISOString(),
  });
}

beforeEach(() => {
  resetCommFixtureClock();
});

describe('expiresSoon', () => {
  it('leaves a fresh row unmarked', () => {
    expect(expiresSoon(aged(3), NOW)).toEqual({ soon: false, daysUntilDeletion: 57 });
  });

  it('marks a row once the sweep is within its last week', () => {
    expect(expiresSoon(aged(55), NOW)).toEqual({ soon: true, daysUntilDeletion: 5 });
  });

  it('marks the exact boundary — the warning window is inclusive', () => {
    const boundary = aged(RETENTION_DAYS - EXPIRY_WARNING_DAYS);
    expect(expiresSoon(boundary, NOW).soon).toBe(true);
    expect(expiresSoon(aged(RETENTION_DAYS - EXPIRY_WARNING_DAYS - 1), NOW).soon).toBe(false);
  });

  it('rounds down, so the marker never promises more time than remains', () => {
    // 54.5 days old → 5.5 days left; the row is told it has 5.
    const half = makeCommMessage(ACCOUNT, {
      received_at: new Date(NOW.getTime() - 54.5 * MS_PER_DAY).toISOString(),
    });
    expect(expiresSoon(half, NOW).daysUntilDeletion).toBe(5);
  });

  it('reports a past-due row with a negative count', () => {
    expect(expiresSoon(aged(63), NOW).daysUntilDeletion).toBe(-3);
  });
});

describe('the can-not-judge markers', () => {
  it('flags a row that hit the classification ceiling', () => {
    expect(isUnjudged(makeCommMessage(ACCOUNT, { judged_by: 'unjudged' }))).toBe(true);
    expect(isUnjudged(makeCommMessage(ACCOUNT, { judged_by: 'model' }))).toBe(false);
  });

  it('flags a model refusal', () => {
    expect(isRefused(makeCommMessage(ACCOUNT, { judged_by: 'refusal' }))).toBe(true);
    expect(isRefused(makeCommMessage(ACCOUNT, { judged_by: 'filter' }))).toBe(false);
  });

  it('flags a row the header filter shelved rather than the model', () => {
    expect(isFiltered(makeCommMessage(ACCOUNT, { filtered_reason: 'newsletter' }))).toBe(true);
    expect(isFiltered(makeCommMessage(ACCOUNT))).toBe(false);
  });

  it('flags an attachment with no readable text beside it', () => {
    expect(
      attachmentNotRead(makeCommMessage(ACCOUNT, { has_attachments: true, body: '  \n' })),
    ).toBe(true);
    expect(
      attachmentNotRead(makeCommMessage(ACCOUNT, { has_attachments: true, body: 'Look at this' })),
    ).toBe(false);
    expect(attachmentNotRead(makeCommMessage(ACCOUNT, { body: '' }))).toBe(false);
  });

  it('flags a body that never decoded', () => {
    expect(decodeFailed(makeCommMessage(ACCOUNT, { body_extracted: false }))).toBe(true);
    expect(decodeFailed(makeCommMessage(ACCOUNT))).toBe(false);
  });
});

/** A roster naming the sender of {@link troubled} rows as someone who matters. */
const ROSTER = [
  {
    ...makeCommPerson('Dana Whitfield', { id: 'p-dana' }),
    comm_handles: [
      {
        id: 'p-dana-h',
        person_id: 'p-dana',
        handle: 'dana@example.com',
        kind: 'email' as const,
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  },
];

/** A row with everything wrong with it at once, to read the chip order off. */
function troubled(): ReturnType<typeof makeCommMessage> {
  return makeCommMessage(ACCOUNT, {
    sender_handle: 'dana@example.com',
    received_at: new Date(NOW.getTime() - 55 * MS_PER_DAY).toISOString(),
    reclassify_requested_at: NOW.toISOString(),
    judged_by: 'unjudged',
    has_attachments: true,
    body_extracted: false,
    filtered_reason: 'newsletter',
  });
}

describe('rowMarkerKinds', () => {
  it('lists a row’s chips in the order they are drawn', () => {
    expect(rowMarkerKinds(troubled(), ROSTER, NOW, true)).toEqual([
      'rerun-pending',
      'priority',
      'unjudged',
      'attachment',
      'decode-failed',
      'expiry',
      'filtered',
    ]);
    const refused = makeCommMessage(ACCOUNT, {
      judged_by: 'refusal',
      received_at: NOW.toISOString(),
    });
    expect(rowMarkerKinds(refused, ROSTER, NOW, true)).toEqual(['refused']);
  });

  it('keeps the two shelf-only chips off a queued row', () => {
    const refused = makeCommMessage(ACCOUNT, {
      judged_by: 'refusal',
      filtered_reason: 'newsletter',
      received_at: NOW.toISOString(),
    });

    expect(rowMarkerKinds(refused, ROSTER, NOW, false)).toEqual([]);
  });

  it('drops the expiry chip once the row has been cleared', () => {
    const cleared = { ...aged(55), cleared_at: NOW.toISOString() };

    expect(rowMarkerKinds(cleared, ROSTER, NOW, true)).toEqual([]);
  });
});

/** A message that just arrived, so no expiry chip muddies a rollup. */
function recent(overrides: Parameters<typeof makeCommMessage>[1]) {
  return makeCommMessage(ACCOUNT, { received_at: NOW.toISOString(), ...overrides });
}

describe('rollUpMarkers', () => {
  it('counts the messages carrying each chip, in the row’s own order', () => {
    const messages = [
      recent({ judged_by: 'refusal' }),
      recent({ has_attachments: true }),
      recent({ has_attachments: true }),
    ];

    expect(rollUpMarkers(messages, ROSTER, NOW)).toEqual([
      { kind: 'attachment', count: 2 },
      { kind: 'refused', count: 1 },
    ]);
  });

  it('leaves the expiry chip on the messages themselves', () => {
    expect(rollUpMarkers([aged(55), aged(56)], ROSTER, NOW)).toEqual([]);
  });

  it('never counts the priority chip, which describes a sender', () => {
    const messages = [
      recent({ sender_handle: 'dana@example.com' }),
      recent({ sender_handle: 'dana@example.com' }),
    ];

    expect(rollUpMarkers(messages, ROSTER, NOW)).toEqual([{ kind: 'priority', count: 1 }]);
  });
});
