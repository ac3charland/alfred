import { makeCommMessage, resetCommFixtureClock } from './fixtures';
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

/** A row carrying every marker at once. */
function everything(): ReturnType<typeof makeCommMessage> {
  return makeCommMessage(ACCOUNT, {
    sender_handle: 'dana@example.com',
    reclassify_requested_at: NOW.toISOString(),
    judged_by: 'unjudged',
    has_attachments: true,
    body_extracted: false,
    filtered_reason: 'newsletter',
    received_at: new Date(NOW.getTime() - 55 * MS_PER_DAY).toISOString(),
  });
}

const DANA = {
  id: 'p',
  name: 'Dana',
  priority: 'high' as const,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
  comm_handles: [
    {
      id: 'h',
      person_id: 'p',
      handle: 'dana@example.com',
      kind: 'email' as const,
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
};

describe('rowMarkerKinds', () => {
  it('lists the chips in the order a row draws them', () => {
    expect(rowMarkerKinds(everything(), [DANA], NOW, true)).toEqual([
      'rerun-pending',
      'priority',
      'unjudged',
      'attachment',
      'decode-failed',
      'expiry',
      'filtered',
    ]);
  });

  it('keeps refused and filtered for shelf rows', () => {
    const refused = makeCommMessage(ACCOUNT, {
      judged_by: 'refusal',
      received_at: NOW.toISOString(),
    });

    expect(rowMarkerKinds(refused, [], NOW, true)).toEqual(['refused']);
    expect(rowMarkerKinds(refused, [], NOW, false)).toEqual([]);
  });
});

describe('rollUpMarkers', () => {
  it('counts each kind across the messages and drops expiry', () => {
    const plain = makeCommMessage(ACCOUNT, { received_at: NOW.toISOString() });

    expect(rollUpMarkers([everything(), plain, everything()], [DANA], NOW)).toEqual([
      { kind: 'rerun-pending', count: 2 },
      // About the sender, so two messages from one make it no more so.
      { kind: 'priority', count: 1 },
      { kind: 'unjudged', count: 2 },
      { kind: 'attachment', count: 2 },
      { kind: 'decode-failed', count: 2 },
      { kind: 'filtered', count: 2 },
    ]);
  });

  it('orders chips as a row does, whichever message carries them', () => {
    const refused = makeCommMessage(ACCOUNT, {
      judged_by: 'refusal',
      received_at: NOW.toISOString(),
    });
    const undecoded = makeCommMessage(ACCOUNT, {
      body_extracted: false,
      received_at: NOW.toISOString(),
    });

    expect(rollUpMarkers([refused, undecoded], [], NOW).map((marker) => marker.kind)).toEqual([
      'decode-failed',
      'refused',
    ]);
  });
});
