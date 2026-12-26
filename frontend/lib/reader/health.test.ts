import { makeCommAccount } from '@/lib/comms/fixtures';
import {
  READER_HEALTH_FIXTURE_NOW,
  makeInstapaperHealth,
  makeReaderHealth,
  makeReaderPost,
  makeToInboxHealth,
  resetReaderFixtureClock,
} from '@/lib/reader/fixtures';
import type { ReaderHealthSnapshot, ReaderPostListItem } from '@/lib/types';

import {
  READER_STALL_MINUTES,
  RETRYABLE_ATTEMPTS,
  ceilingReached,
  instapaperHealth,
  readerBanner,
  summariserStalled,
  toInboxHealth,
  waitingPosts,
} from './health';

const NOW = new Date(READER_HEALTH_FIXTURE_NOW);
const PUBLICATION_ID = '00000000-0000-4000-8000-000000000001';

const MINUTE_MS = 60 * 1000;

/** The last tick of the capped day in {@link deadAfterCap} — the moment its cron stopped. */
const LAST_RUN_BEFORE_DEATH = '2026-09-17T23:50:00.000Z';

/** An instant `minutes` before the pinned now, as the columns store it. */
function ago(minutes: number): string {
  return new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString();
}

function post(overrides: Partial<Omit<ReaderPostListItem, 'overview'>> = {}): ReaderPostListItem {
  const { text: _text, ...listItem } = makeReaderPost(PUBLICATION_ID, overrides);
  return listItem;
}

/** A claimed post the tick will still try, claimed `minutes` ago. */
function waiting(minutes: number, overrides: Partial<ReaderPostListItem> = {}): ReaderPostListItem {
  return post({
    summary_state: 'pending',
    summarize_attempts: 0,
    word_count: 1200,
    created_at: ago(minutes),
    ...overrides,
  });
}

/**
 * A research post dispatched `minutes` ago. Defaults to a delivered report waiting on its summary
 * (delivered as it was dispatched); a question still waiting for its report is stated via
 * `overrides`.
 */
function researchWaiting(
  minutes: number,
  overrides: Partial<ReaderPostListItem> = {},
): ReaderPostListItem {
  return waiting(minutes, {
    source: 'research',
    publication_id: null,
    research_state: 'done',
    research_delivered_at: ago(minutes),
    ...overrides,
  });
}

/** A clean health row: the tick ran a moment ago and has never recorded a failure. */
function liveRow() {
  return makeReaderHealth('live', {}, NOW);
}

/**
 * A row the tick is still stamping but has not passed cleanly inside the stall window — the
 * state where the waiting posts are the only thing left to read the summariser by.
 */
function quietRow() {
  return makeReaderHealth('live', { last_success_at: ago(120) }, NOW);
}

/** A row left by a cron that spent 2026-09-17's budget and then never fired again. */
function deadAfterCap() {
  return makeReaderHealth(
    'ceiling',
    {
      calls_day: '2026-09-17',
      calls_today: 30,
      daily_cap: 30,
      last_run_at: LAST_RUN_BEFORE_DEATH,
      // Its last clean pass is that same final tick: a success cannot postdate the run it was
      // made in, and a row saying otherwise would read as a summariser working after it died.
      last_success_at: LAST_RUN_BEFORE_DEATH,
    },
    NOW,
  );
}

beforeEach(() => {
  resetReaderFixtureClock();
});

describe('ceilingReached', () => {
  it('is false with no health row at all', () => {
    expect(ceilingReached(undefined, NOW)).toBe(false);
  });

  it('is false when the tick has never recorded a cap', () => {
    const health = makeReaderHealth('ceiling', { daily_cap: null }, NOW);
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it('is false when nothing has ever been counted', () => {
    const health = makeReaderHealth('ceiling', { calls_today: null }, NOW);
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it('is false when no day has been counted yet', () => {
    const health = makeReaderHealth('ceiling', { calls_day: null }, NOW);
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it('is false under the cap on the current day', () => {
    const health = makeReaderHealth('live', { daily_cap: 30, calls_today: 29 }, NOW);
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it('is true at the cap on the current day', () => {
    const health = makeReaderHealth('ceiling', { daily_cap: 30, calls_today: 30 }, NOW);
    expect(ceilingReached(health, NOW)).toBe(true);
  });

  it('is false when the count at the cap belongs to another day the tick has since run in', () => {
    const health = makeReaderHealth(
      'ceiling',
      { calls_day: '2026-09-17', calls_today: 30, daily_cap: 30, last_run_at: ago(2) },
      NOW,
    );
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it("holds across the UTC rollover until the new day's first tick has run", () => {
    // Yesterday's count is still on the row and nothing has reset it, so the posts waiting are
    // waiting by design rather than because summarising stopped.
    const health = makeReaderHealth(
      'ceiling',
      {
        calls_day: '2026-09-17',
        calls_today: 30,
        daily_cap: 30,
        last_run_at: '2026-09-17T23:50:00.000Z',
      },
      NOW,
    );
    expect(ceilingReached(health, NOW)).toBe(true);
  });

  it('stops holding once the tick has run in the new day', () => {
    const health = makeReaderHealth(
      'ceiling',
      {
        calls_day: '2026-09-17',
        calls_today: 30,
        daily_cap: 30,
        last_run_at: '2026-09-18T00:05:00.000Z',
      },
      NOW,
    );
    expect(ceilingReached(health, NOW)).toBe(false);
  });

  it('holds when the tick has never run at all', () => {
    const health = makeReaderHealth(
      'ceiling',
      { calls_day: '2026-09-17', calls_today: 30, daily_cap: 30, last_run_at: null },
      NOW,
    );
    expect(ceilingReached(health, NOW)).toBe(true);
  });

  it('still holds the morning after a capped day whose cron then died', () => {
    // 08:00 on the day after the cap was spent, with no tick since: the count is yesterday's and
    // nothing has reset it, so the posts waiting are still waiting by design.
    const health = deadAfterCap();
    expect(ceilingReached(health, new Date('2026-09-18T08:00:00.000Z'))).toBe(true);
  });

  it('stops holding the day after that, however dead the cron is', () => {
    // Two days on, "the count is yesterday's" is no longer true of anything — a count that old
    // says nothing about today's budget, and the stall rules own the silence from here.
    const health = deadAfterCap();
    expect(ceilingReached(health, new Date('2026-09-19T08:00:00.000Z'))).toBe(false);
  });
});

describe('waitingPosts', () => {
  it('counts a claimed post the tick will still try', () => {
    const row = waiting(40);
    expect(waitingPosts([row])).toEqual([row]);
  });

  it('skips a post that is no longer pending', () => {
    expect(waitingPosts([waiting(40, { summary_state: 'done' })])).toEqual([]);
  });

  it('skips a post that has spent its retries', () => {
    expect(waitingPosts([waiting(40, { summarize_attempts: RETRYABLE_ATTEMPTS })])).toEqual([]);
  });

  it('skips a post whose text was swept — the tick has nothing left to summarise', () => {
    expect(waitingPosts([waiting(40, { text_swept_at: ago(10) })])).toEqual([]);
  });

  it('skips a post that never had a body', () => {
    expect(waitingPosts([waiting(40, { word_count: 0 })])).toEqual([]);
  });

  it.each(['queued', 'researching', 'failed'] as const)(
    'skips a research post whose report has not arrived (%s) — the summariser has nothing to do yet',
    (state) => {
      const question = researchWaiting(40, { research_state: state, word_count: 0 });
      expect(waitingPosts([question])).toEqual([]);
    },
  );

  it('counts a delivered research report like any post', () => {
    const report = researchWaiting(40);
    expect(waitingPosts([report])).toEqual([report]);
  });
});

describe('summariserStalled', () => {
  it('is "never" with no health row, even with a post waiting past the cadence', () => {
    expect(summariserStalled(undefined, [waiting(60)], NOW)).toEqual({
      state: 'never',
      since: null,
      cause: null,
    });
  });

  it('is "never" when the seeded row is blank — no run, no error, so the cron has not fired', () => {
    expect(summariserStalled(makeReaderHealth('never', {}, NOW), [waiting(60)], NOW)).toEqual({
      state: 'never',
      since: null,
      cause: null,
    });
  });

  it('is stalled, not "never", when the tick failed before it could stamp a run', () => {
    // The pre-flight failures — an unparsable cap, a missing credential, the ceiling count — are
    // stamped ahead of the run, so this row is a misconfigured deploy rather than a dead cron.
    const health = makeReaderHealth(
      'preflight',
      { last_error_at: ago(2), last_error: 'ANTHROPIC_API_KEY is not set' },
      NOW,
    );

    expect(health.last_run_at).toBeNull();
    expect(summariserStalled(health, [], NOW)).toEqual({
      state: 'stalled',
      since: ago(2),
      cause: 'ANTHROPIC_API_KEY is not set',
    });
  });

  it('is stalled when the tick recorded a failure more recently than a success', () => {
    const health = makeReaderHealth(
      'live',
      {
        last_success_at: ago(120),
        last_error_at: ago(48),
        last_error: 'ANTHROPIC_API_KEY is not set',
      },
      NOW,
    );

    expect(summariserStalled(health, [], NOW)).toEqual({
      state: 'stalled',
      since: ago(48),
      cause: 'ANTHROPIC_API_KEY is not set',
    });
  });

  it('is live when the last failure is older than the last success', () => {
    const health = makeReaderHealth(
      'live',
      { last_success_at: ago(5), last_error_at: ago(200) },
      NOW,
    );

    expect(summariserStalled(health, [], NOW)).toEqual({ state: 'live', since: null, cause: null });
  });

  it('is stalled when a claimed post has waited past the cadence and nothing was summarised in it', () => {
    const health = quietRow();
    const claimed = waiting(READER_STALL_MINUTES + 25);

    expect(summariserStalled(health, [claimed], NOW)).toEqual({
      state: 'stalled',
      since: claimed.created_at,
      cause: 'no summary has landed since',
    });
  });

  it('never reads a research question waiting for its report as a stalled summariser', () => {
    const question = researchWaiting(READER_STALL_MINUTES + 120, {
      research_state: 'researching',
      word_count: 0,
    });

    expect(summariserStalled(quietRow(), [question], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });
  });

  it('dates a delivered report’s wait from its delivery, not from its dispatch', () => {
    // Dispatched hours ago, delivered a moment ago: the summariser has had one minute, not hours.
    const report = researchWaiting(600, { research_delivered_at: ago(1) });

    expect(summariserStalled(quietRow(), [report], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });

    const late = researchWaiting(600, { research_delivered_at: ago(READER_STALL_MINUTES + 25) });
    expect(summariserStalled(quietRow(), [late], NOW)).toEqual({
      state: 'stalled',
      since: late.research_delivered_at,
      cause: 'no summary has landed since',
    });
  });

  it('dates that stall from the last summary that did land, not from the claim', () => {
    const health = quietRow();
    const summarised = post({ summary_state: 'done', summarized_at: ago(30) });

    expect(summariserStalled(health, [waiting(90), summarised], NOW)).toEqual({
      state: 'stalled',
      since: ago(30),
      cause: 'no summary has landed since',
    });
  });

  it('is live when a summary landed inside the cadence — the backlog is draining', () => {
    const health = quietRow();
    const summarised = post({ summary_state: 'done', summarized_at: ago(2) });

    expect(summariserStalled(health, [waiting(90), summarised], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });
  });

  it('is live when the backlog is waiting because the daily ceiling is spent', () => {
    const health = makeReaderHealth('ceiling', { last_success_at: ago(200) }, NOW);

    expect(summariserStalled(health, [waiting(90)], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });
  });

  it('reads a row that has only ever started — no success, no error — through the waiting post', () => {
    const health = makeReaderHealth('live', { last_run_at: ago(1), last_success_at: null }, NOW);
    const claimed = waiting(60);

    expect(summariserStalled(health, [claimed], NOW)).toEqual({
      state: 'stalled',
      since: claimed.created_at,
      cause: 'no summary has landed since',
    });
  });

  it('takes the earliest of the two signals, so the banner names when summarising stopped', () => {
    const health = makeReaderHealth(
      'live',
      { last_error_at: ago(20), last_error: 'the key was rejected', last_success_at: null },
      NOW,
    );

    expect(summariserStalled(health, [waiting(300)], NOW)).toEqual({
      state: 'stalled',
      since: ago(300),
      cause: 'the key was rejected',
    });
  });

  it('is stalled when the tick itself has not run inside the window, with nothing queued', () => {
    // The tick stamps a run every five minutes whether or not it finds work, so a run three
    // cadences old is the cron having stopped — an empty queue proves nothing either way.
    const health = makeReaderHealth(
      'live',
      { last_run_at: ago(20), last_success_at: ago(20) },
      NOW,
    );

    expect(summariserStalled(health, [], NOW)).toEqual({
      state: 'stalled',
      since: ago(20),
      cause: 'the tick has stopped running',
    });
  });

  it('is live when the tick ran inside the window and nothing is waiting', () => {
    const health = makeReaderHealth('live', { last_run_at: ago(4), last_success_at: ago(4) }, NOW);

    expect(summariserStalled(health, [], NOW)).toEqual({ state: 'live', since: null, cause: null });
  });

  it('counts a run stamped exactly at the cutoff as having stopped', () => {
    const health = makeReaderHealth(
      'live',
      { last_run_at: ago(READER_STALL_MINUTES), last_success_at: ago(READER_STALL_MINUTES) },
      NOW,
    );

    expect(summariserStalled(health, [], NOW)).toEqual({
      state: 'stalled',
      since: ago(READER_STALL_MINUTES),
      cause: 'the tick has stopped running',
    });
  });

  it('reads a cron that died over a capped day as stalled the morning after', () => {
    // The ceiling silences the waiting posts and nothing else: a capped day's ticks still stamp
    // runs, so a run that stopped with the budget is a dead cron however full yesterday was.
    expect(
      summariserStalled(deadAfterCap(), [waiting(600)], new Date('2026-09-18T08:00:00.000Z')),
    ).toEqual({
      state: 'stalled',
      since: LAST_RUN_BEFORE_DEATH,
      cause: 'the tick has stopped running',
    });
  });

  it('ignores a claimed post still inside the cadence', () => {
    const health = quietRow();

    expect(summariserStalled(health, [waiting(READER_STALL_MINUTES - 1)], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });
  });

  it('is live when the tick passed cleanly inside the window, however old the claim', () => {
    // A re-summarised post is re-queued with the `created_at` it was first claimed under, so an
    // ancient claim says nothing on its own — the tick's own clean pass is what answers it.
    const requeued = waiting(3 * 24 * 60);

    expect(summariserStalled(liveRow(), [requeued], NOW)).toEqual({
      state: 'live',
      since: null,
      cause: null,
    });
  });

  it('is stalled when the tick has not passed cleanly inside the window either', () => {
    const health = makeReaderHealth('live', { last_success_at: ago(20) }, NOW);
    const claimed = waiting(20);

    expect(summariserStalled(health, [claimed], NOW)).toEqual({
      state: 'stalled',
      since: claimed.created_at,
      cause: 'no summary has landed since',
    });
  });

  it('counts a post claimed exactly at the cutoff as having waited past it', () => {
    const health = quietRow();
    const claimed = waiting(READER_STALL_MINUTES);

    expect(summariserStalled(health, [claimed], NOW)).toEqual({
      state: 'stalled',
      since: claimed.created_at,
      cause: 'no summary has landed since',
    });
  });

  it('does not take a summary that landed exactly at the cutoff as proof of life', () => {
    const health = quietRow();
    const summarised = post({ summary_state: 'done', summarized_at: ago(READER_STALL_MINUTES) });

    expect(summariserStalled(health, [waiting(90), summarised], NOW)).toEqual({
      state: 'stalled',
      since: ago(READER_STALL_MINUTES),
      cause: 'no summary has landed since',
    });
  });

  it('does not take a clean tick pass at exactly the cutoff as proof of life either', () => {
    const health = makeReaderHealth('live', { last_success_at: ago(READER_STALL_MINUTES) }, NOW);
    const claimed = waiting(90);

    expect(summariserStalled(health, [claimed], NOW)).toEqual({
      state: 'stalled',
      since: claimed.created_at,
      cause: 'no summary has landed since',
    });
  });
});

describe('readerBanner', () => {
  const account = makeCommAccount('Personal', { key: 'gmail-personal' });

  function snapshot(overrides: Partial<ReaderHealthSnapshot> = {}): ReaderHealthSnapshot {
    return { health: makeReaderHealth('live', {}, NOW), account, ...overrides };
  }

  it('says nothing when the mailbox, the summariser and the ceiling are all fine', () => {
    expect(
      readerBanner(snapshot({ account: { ...account, last_seen_at: ago(1) } }), [], NOW),
    ).toBeNull();
  });

  it('puts the dead mailbox first when every state is bad at once', () => {
    const dead = {
      ...account,
      last_seen_at: ago(600),
      last_error_at: ago(120),
      last_error: 'invalid_grant',
    };
    const health = makeReaderHealth(
      'ceiling',
      { last_success_at: ago(200), last_error_at: ago(48), last_error: 'the key was rejected' },
      NOW,
    );

    expect(readerBanner({ health, account: dead }, [waiting(90)], NOW)).toEqual({
      kind: 'gmail',
      state: 'erroring',
      account: dead,
    });
  });

  it('puts the stall ahead of the ceiling', () => {
    const health = makeReaderHealth(
      'ceiling',
      { last_success_at: ago(200), last_error_at: ago(48), last_error: 'the key was rejected' },
      NOW,
    );

    expect(
      readerBanner({ health, account: { ...account, last_seen_at: ago(1) } }, [waiting(90)], NOW),
    ).toEqual({
      kind: 'stalled',
      since: ago(48),
      cause: 'the key was rejected',
    });
  });

  it('reports the ceiling with the cap the tick enforced and the posts waiting on it', () => {
    const health = makeReaderHealth('ceiling', { daily_cap: 30, calls_today: 30 }, NOW);

    expect(
      readerBanner(
        { health, account: { ...account, last_seen_at: ago(1) } },
        [waiting(90), waiting(120), post({ summary_state: 'done' })],
        NOW,
      ),
    ).toEqual({ kind: 'ceiling', cap: 30, waiting: 2 });
  });

  it('counts an article still in To Reader: a capped tick leaves it there for tomorrow', () => {
    const health = makeReaderHealth('ceiling', { daily_cap: 30, calls_today: 30 }, NOW);
    const sent = waiting(90, { source: 'instapaper', word_count: 0 });

    expect(readerBanner({ health, account: undefined }, [waiting(90), sent], NOW)).toEqual({
      kind: 'ceiling',
      cap: 30,
      waiting: 2,
    });
  });

  it('skips the mailbox check entirely when no account was ever provisioned', () => {
    const health = makeReaderHealth('ceiling', { daily_cap: 30, calls_today: 30 }, NOW);

    expect(readerBanner({ health, account: undefined }, [], NOW)).toEqual({
      kind: 'ceiling',
      cap: 30,
      waiting: 0,
    });
  });

  it('puts the stall ahead of a mailbox that has merely gone quiet', () => {
    const quiet = { ...account, last_seen_at: ago(600) };
    const health = makeReaderHealth(
      'stalled',
      { last_success_at: ago(200), last_error_at: ago(48), last_error: 'the key was rejected' },
      NOW,
    );

    expect(readerBanner({ health, account: quiet }, [], NOW)).toEqual({
      kind: 'stalled',
      since: ago(48),
      cause: 'the key was rejected',
    });
  });

  it('puts a refused mailbox ahead of the stall — only one of the two needs a person', () => {
    const dead = { ...account, last_seen_at: ago(600), last_error_at: ago(1), last_error: 'nope' };
    const health = makeReaderHealth('stalled', { last_error_at: ago(48) }, NOW);

    expect(readerBanner({ health, account: dead }, [], NOW)).toEqual({
      kind: 'gmail',
      state: 'erroring',
      account: dead,
    });
  });

  it('puts a quiet mailbox ahead of the ceiling — one is a fault and the other is the design', () => {
    const quiet = { ...account, last_seen_at: ago(600) };
    const health = makeReaderHealth('ceiling', {}, NOW);

    expect(readerBanner({ health, account: quiet }, [waiting(90)], NOW)).toEqual({
      kind: 'gmail',
      state: 'stale',
      account: quiet,
    });
  });

  it('puts a dead cron ahead of the ceiling the morning after a capped day', () => {
    // The ceiling still holds at 08:00 — yesterday's count, no tick since — and it silences the
    // waiting posts alone. The run age is a signal of its own, so the banner reports the cron
    // rather than telling the owner their budget is spent and everything is fine.
    const morningAfter = new Date('2026-09-18T08:00:00.000Z');

    expect(
      readerBanner({ health: deadAfterCap(), account: undefined }, [waiting(600)], morningAfter),
    ).toEqual({
      kind: 'stalled',
      since: LAST_RUN_BEFORE_DEATH,
      cause: 'the tick has stopped running',
    });
  });

  it('carries the recorded error when the tick failed before it could stamp a run', () => {
    const health = makeReaderHealth(
      'preflight',
      { last_error_at: ago(2), last_error: 'ANTHROPIC_API_KEY is not set' },
      NOW,
    );

    expect(
      readerBanner({ health, account: { ...account, last_seen_at: ago(1) } }, [], NOW),
    ).toEqual({ kind: 'stalled', since: ago(2), cause: 'ANTHROPIC_API_KEY is not set' });
  });

  it('says nothing about a summariser that has never run — there is nothing to be stalled from', () => {
    expect(readerBanner({ health: undefined, account: undefined }, [waiting(90)], NOW)).toBeNull();
    expect(
      readerBanner(
        { health: makeReaderHealth('never', {}, NOW), account: undefined },
        [waiting(90)],
        NOW,
      ),
    ).toBeNull();
  });
});

describe('instapaperHealth', () => {
  it('is hidden with no row, and with a row the leg has never stamped', () => {
    expect(instapaperHealth()).toEqual({ state: 'hidden' });
    // Unconfigured, or not yet run: both leave the three columns null.
    expect(instapaperHealth(makeReaderHealth('live'))).toEqual({ state: 'hidden' });
  });

  it('is live when the last success is newer than the last error', () => {
    expect(
      instapaperHealth(makeReaderHealth('live', { instapaper_last_success_at: ago(3) })),
    ).toEqual({ state: 'live', checkedAt: ago(3) });
    expect(
      instapaperHealth(
        makeReaderHealth('live', {
          instapaper_last_success_at: ago(3),
          instapaper_last_error: "Instapaper didn't answer",
          instapaper_last_error_at: ago(8),
        }),
      ),
    ).toEqual({ state: 'live', checkedAt: ago(3) });
  });

  it('is erroring when the error is newer, and counts from the last success, never the error', () => {
    expect(
      instapaperHealth(
        makeReaderHealth('live', {
          instapaper_last_success_at: ago(35),
          instapaper_last_error: "Instapaper rejected alfred's credentials.",
          instapaper_last_error_at: ago(2),
        }),
      ),
    ).toEqual({
      state: 'erroring',
      // The terminator goes: the note that quotes it supplies its own.
      error: "Instapaper rejected alfred's credentials",
      errorAt: ago(2),
      since: ago(35),
    });
  });

  it('is erroring with no success to count from when the leg has never succeeded', () => {
    expect(
      instapaperHealth(
        makeReaderHealth('live', {
          instapaper_last_error: 'there is no “To Reader” folder in Instapaper',
          instapaper_last_error_at: ago(2),
        }),
      ),
    ).toEqual({
      state: 'erroring',
      error: 'there is no “To Reader” folder in Instapaper',
      errorAt: ago(2),
      since: null,
    });
  });

  it('reads a tie as erroring: the error was written after the success it followed', () => {
    const at = ago(5);
    expect(
      instapaperHealth(
        makeReaderHealth('live', {
          instapaper_last_success_at: at,
          instapaper_last_error: "Instapaper didn't answer",
          instapaper_last_error_at: at,
        }),
      ),
    ).toMatchObject({ state: 'erroring' });
  });

  it('words an error with no words of its own', () => {
    expect(
      instapaperHealth(
        makeReaderHealth('live', {
          instapaper_last_error: '  ',
          instapaper_last_error_at: ago(2),
        }),
      ),
    ).toMatchObject({ state: 'erroring', error: "Instapaper didn't answer" });
  });
});

describe('toInboxHealth', () => {
  it('is hidden until its own columns are stamped, whatever To Reader’s say', () => {
    expect(toInboxHealth()).toEqual({ state: 'hidden' });
    expect(toInboxHealth(makeReaderHealth('live', makeInstapaperHealth('erroring')))).toEqual({
      state: 'hidden',
    });
  });

  it('is live after a clean pass', () => {
    expect(toInboxHealth(makeReaderHealth('live', makeToInboxHealth('live')))).toEqual({
      state: 'live',
      checkedAt: ago(1),
    });
  });

  it('keeps its error through To Reader’s next success, and leaves To Reader’s reading alone', () => {
    const health = makeReaderHealth('live', {
      ...makeToInboxHealth('erroring'),
      ...makeInstapaperHealth('live'),
      instapaper_last_success_at: ago(0),
    });
    expect(toInboxHealth(health)).toEqual({
      state: 'erroring',
      error: 'there is no “Reference” folder in Instapaper',
      errorAt: ago(2),
      since: ago(35),
    });
    expect(instapaperHealth(health)).toEqual({ state: 'live', checkedAt: ago(0) });
  });

  it('clears on its own next clean pass', () => {
    const health = makeReaderHealth('live', {
      ...makeToInboxHealth('erroring'),
      to_inbox_last_success_at: ago(1),
    });
    expect(toInboxHealth(health)).toEqual({ state: 'live', checkedAt: ago(1) });
  });

  it('has no success to count from when it has never worked', () => {
    expect(toInboxHealth(makeReaderHealth('live', makeToInboxHealth('refused')))).toMatchObject({
      state: 'erroring',
      since: null,
    });
  });
});
