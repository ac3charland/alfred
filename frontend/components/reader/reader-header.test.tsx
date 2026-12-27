import { render, screen } from '@testing-library/react';
import * as React from 'react';

import { makeCommAccount } from '@/lib/comms/fixtures';
import {
  INSTAPAPER_CREDENTIALS_ERROR,
  NO_READER_HEALTH,
  READER_HEALTH_FIXTURE_NOW,
  makeInstapaperHealth,
  makeReaderHealth,
  makeReaderPost,
  makeToInboxHealth,
  resetReaderFixtureClock,
} from '@/lib/reader/fixtures';
import type {
  CommAccount,
  ReaderHealth,
  ReaderHealthSnapshot,
  ReaderPostListItem,
} from '@/lib/types';

import { GMAIL_LABEL, ReaderHeader } from './reader-header';

const NOW = new Date(READER_HEALTH_FIXTURE_NOW);
const PUBLICATION_ID = '00000000-0000-4000-8000-000000000001';
const MINUTE_MS = 60 * 1000;

/** An instant `minutes` before the pinned now, as the columns store it. */
function ago(minutes: number): string {
  return new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString();
}

/** An instant `seconds` before the pinned now. */
function secondsAgo(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1000).toISOString();
}

const LIVE_ACCOUNT: CommAccount = makeCommAccount('Personal', {
  key: 'gmail-personal',
  last_seen_at: ago(1),
});

/** A health row with nothing recorded against it. */
function liveHealth(overrides: Partial<ReaderHealth> = {}): ReaderHealth {
  return makeReaderHealth('live', overrides, NOW);
}

/** A claimed post the tick should have summarised `minutes` ago. */
function waiting(minutes: number): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...listItem
  } = makeReaderPost(PUBLICATION_ID, {
    summary_state: 'pending',
    word_count: 1200,
    created_at: ago(minutes),
  });
  return listItem;
}

function renderHeader(
  snapshot: ReaderHealthSnapshot,
  posts: ReaderPostListItem[] = [],
  reconcileStartedAt: string | null = null,
) {
  return render(
    <ReaderHeader
      snapshot={snapshot}
      posts={posts}
      now={NOW}
      description="3 to read"
      reconcileStartedAt={reconcileStartedAt}
    />,
  );
}

beforeEach(() => {
  resetReaderFixtureClock();
});

describe('ReaderHeader — the heading', () => {
  it('keeps the list’s own name and count line beside the health block', () => {
    renderHeader({ health: liveHealth(), account: LIVE_ACCOUNT });

    expect(screen.getByText('Reader')).toBeInTheDocument();
    expect(screen.getByText('3 to read')).toBeInTheDocument();
  });
});

describe('ReaderHeader — the dots', () => {
  it('reads both sources as live, and says nothing more', () => {
    renderHeader({ health: liveHealth(), account: LIVE_ACCOUNT });

    // The summariser names its own state, so the line beside its dot carries the claim; the
    // mailbox takes the tone words, and its dot is what says them.
    expect(screen.getByText('summariser · live')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Gmail \(personal\) ·/ })).toBeInTheDocument();
    expect(screen.queryByTestId('reader-health-notes')).not.toBeInTheDocument();
  });

  it('names the summariser stalled, in the label rather than in the colour', () => {
    renderHeader({ health: makeReaderHealth('stalled', {}, NOW), account: LIVE_ACCOUNT });

    // The summariser's own word, not the dot's tone word — amber covers two states here, and the
    // line beside the dot is where it is both drawn and announced.
    expect(screen.getByText('summariser · stalled')).toBeInTheDocument();
  });

  it('names a summariser that has never run — an unstamped row is not a stall', () => {
    renderHeader({ health: makeReaderHealth('never', {}, NOW), account: LIVE_ACCOUNT }, [
      waiting(90),
    ]);

    expect(screen.getByText('summariser · never ran')).toBeInTheDocument();
  });

  it('reads a database with no health row at all the same way', () => {
    renderHeader({ ...NO_READER_HEALTH, account: LIVE_ACCOUNT }, [waiting(90)]);

    expect(screen.getByText('summariser · never ran')).toBeInTheDocument();
  });

  it('carries the mailbox state and how long it has been silent', () => {
    const account = { ...LIVE_ACCOUNT, last_seen_at: ago(360) };
    renderHeader({ health: liveHealth(), account });

    expect(screen.getByRole('img', { name: 'Gmail (personal) · stale' })).toBeInTheDocument();
    expect(screen.getByText('· 6h ago')).toBeInTheDocument();
  });

  it('quotes the refusal in the dot’s title', () => {
    const account = {
      ...LIVE_ACCOUNT,
      last_seen_at: ago(360),
      last_error_at: ago(120),
      last_error: 'invalid_grant',
    };
    renderHeader({ health: liveHealth(), account });

    expect(screen.getByTitle('Gmail (personal) — invalid_grant (2h ago)')).toBeInTheDocument();
  });

  it('draws no mailbox dot when no account was ever provisioned', () => {
    renderHeader({ health: liveHealth(), account: undefined });

    expect(screen.queryByRole('img', { name: /^Gmail/ })).not.toBeInTheDocument();
    expect(screen.getByText(/^summariser/)).toBeInTheDocument();
  });
});

describe('ReaderHeader — the sentences', () => {
  it('says when the summariser stopped, why, and what still happens', () => {
    const health = makeReaderHealth(
      'stalled',
      { last_error_at: ago(48), last_error: 'ANTHROPIC_API_KEY is not set' },
      NOW,
    );
    renderHeader({ health, account: LIVE_ACCOUNT });

    expect(
      screen.getByText(
        'Summariser stalled 48m ago — ANTHROPIC_API_KEY is not set. Posts are still arriving; none are being summarised.',
      ),
    ).toBeInTheDocument();
  });

  it('quotes the pre-flight failure the tick stamped before it could record a run', () => {
    // No run and an error is a misconfigured deploy, not a cron that never fired — the sentence
    // owes the owner the words the tick wrote rather than pointing them at the schedule.
    const health = makeReaderHealth(
      'preflight',
      { last_error_at: ago(2), last_error: 'ANTHROPIC_API_KEY is not set' },
      NOW,
    );
    renderHeader({ health, account: LIVE_ACCOUNT });

    expect(
      screen.getByText(
        'Summariser stalled 2m ago — ANTHROPIC_API_KEY is not set. Posts are still arriving; none are being summarised.',
      ),
    ).toBeInTheDocument();
    // The dot's title is the tick's own quoted words, so hovering it cannot contradict the line.
    expect(screen.getByTitle('ANTHROPIC_API_KEY is not set (2m ago)')).toBeInTheDocument();
  });

  it('blames the silence itself when the tick is running but nothing has been summarised', () => {
    const health = liveHealth({ last_success_at: ago(120) });
    renderHeader({ health, account: LIVE_ACCOUNT }, [waiting(90)]);

    expect(
      screen.getByText(
        'Summariser stalled 1h ago — no summary has landed since. Posts are still arriving; none are being summarised.',
      ),
    ).toBeInTheDocument();
    // The dot's title is the same silence, so hovering it cannot contradict the line beneath.
    expect(screen.getByTitle('no summary has landed since (1h ago)')).toBeInTheDocument();
  });

  it('blames the cron itself when the tick has stopped running and recorded nothing', () => {
    const health = liveHealth({ last_run_at: ago(20), last_success_at: ago(20) });
    renderHeader({ health, account: LIVE_ACCOUNT });

    expect(
      screen.getByText(
        'Summariser stalled 20m ago — the tick has stopped running. Posts are still arriving; none are being summarised.',
      ),
    ).toBeInTheDocument();
    // The dot's title is the same cause, so hovering it cannot contradict the line beneath.
    expect(screen.getByTitle('the tick has stopped running (20m ago)')).toBeInTheDocument();
  });

  it('sends the owner to the cron when the summariser has never run', () => {
    renderHeader({ health: makeReaderHealth('never', {}, NOW), account: undefined });

    expect(
      screen.getByText("The summariser has never run — check the Worker's cron."),
    ).toBeInTheDocument();
  });

  it('says a refused mailbox needs re-authorizing, in red', () => {
    const account = {
      ...LIVE_ACCOUNT,
      last_seen_at: ago(360),
      last_error_at: ago(120),
      last_error: 'invalid_grant',
    };
    renderHeader({ health: liveHealth(), account });

    const sentence = screen.getByText(
      'Gmail (personal) stopped ingesting 2h ago — invalid_grant. Nothing new reaches the Reader until it is re-authorized.',
    );
    expect(sentence).toHaveClass('text-accent-red');
  });

  it('says a silent mailbox has stopped polling, in amber', () => {
    renderHeader({ health: liveHealth(), account: { ...LIVE_ACCOUNT, last_seen_at: ago(360) } });

    const sentence = screen.getByText(
      'Gmail (personal) last synced 6h ago — the poll has stopped running. Nothing new reaches the Reader until it starts again.',
    );
    expect(sentence).toHaveClass('text-accent-amber');
  });

  it('says both when both are unhealthy — the dots keep the suppressed banner visible', () => {
    const health = makeReaderHealth('stalled', { last_error_at: ago(48) }, NOW);
    renderHeader({ health, account: { ...LIVE_ACCOUNT, last_seen_at: ago(360) } });

    expect(screen.getByTestId('reader-health-notes').childElementCount).toBe(2);
  });
});

describe('ReaderHeader — holding the mailbox dot through a reconnect (ALF-252)', () => {
  it('holds the mailbox dot live while a reconnect read is in flight, rather than flashing stale', () => {
    const account = {
      ...LIVE_ACCOUNT,
      expected_interval_seconds: 60,
      last_seen_at: secondsAgo(62),
    };
    // The read that would refresh this row launched while it was still inside its interval —
    // the dot holds that reading rather than the fresh "62s is over the 60s interval" one until
    // the read actually lands.
    renderHeader({ health: liveHealth(), account }, [], secondsAgo(2));

    expect(screen.getByRole('img', { name: `${GMAIL_LABEL} · live` })).toBeInTheDocument();
    expect(screen.queryByTestId('reader-health-notes')).not.toBeInTheDocument();
  });

  it('does not fabricate liveness a reconnect began after it was already gone', () => {
    const account = {
      ...LIVE_ACCOUNT,
      expected_interval_seconds: 60,
      last_seen_at: secondsAgo(600),
    };
    renderHeader({ health: liveHealth(), account }, [], secondsAgo(2));

    expect(screen.getByRole('img', { name: `${GMAIL_LABEL} · stale` })).toBeInTheDocument();
  });

  it('stops holding once the reconnect has clearly had its chance', () => {
    const account = {
      ...LIVE_ACCOUNT,
      expected_interval_seconds: 60,
      last_seen_at: secondsAgo(62),
    };
    // Well past ACCOUNT_RECONNECT_GRACE_MS (5s) — a read this old has had its chance, so the
    // dot reads the true clock again rather than holding forever.
    renderHeader({ health: liveHealth(), account }, [], secondsAgo(30));

    expect(screen.getByRole('img', { name: `${GMAIL_LABEL} · stale` })).toBeInTheDocument();
  });
});

describe('ReaderHeader — the Instapaper dot', () => {
  it('draws no dot, and says nothing, while the leg has never stamped its columns', () => {
    renderHeader({ health: liveHealth(), account: LIVE_ACCOUNT });

    expect(screen.queryByRole('img', { name: /^Instapaper/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Instapaper/)).not.toBeInTheDocument();
  });

  it('draws a live third dot with when To Reader was last checked, and no note', () => {
    renderHeader({ health: liveHealth(makeInstapaperHealth('live', NOW)), account: LIVE_ACCOUNT });

    const dots = screen.getByTestId('reader-health-dots');
    expect(dots.lastElementChild).toHaveTextContent('Instapaper');
    expect(screen.getByRole('img', { name: 'Instapaper · live' })).toBeInTheDocument();
    expect(screen.getByTitle('Instapaper — To Reader last checked 3m ago')).toBeInTheDocument();
    expect(screen.queryByTestId('reader-health-notes')).not.toBeInTheDocument();
  });

  it('goes red after a success, with the time since that success and one red note', () => {
    renderHeader({
      health: liveHealth(makeInstapaperHealth('erroring', NOW)),
      account: LIVE_ACCOUNT,
    });

    expect(screen.getByRole('img', { name: 'Instapaper · erroring' })).toBeInTheDocument();
    expect(screen.getByText('· 35m ago')).toBeInTheDocument();
    expect(
      screen.getByTitle("Instapaper — Instapaper rejected alfred's credentials (2m ago)"),
    ).toBeInTheDocument();
    const note = screen.getByText(
      "Instapaper stopped taking articles from To Reader 35m ago — Instapaper rejected alfred's " +
        "credentials. Articles wait there until it's fixed.",
    );
    expect(note).toHaveClass('text-accent-red');
    // Newsletters still flow: the summariser is not blamed for Instapaper's refusal.
    expect(screen.getByText('summariser · live')).toBeInTheDocument();
  });

  it('shows no time on the dot when the leg has never succeeded, and says it can’t take articles', () => {
    renderHeader({
      health: liveHealth(makeInstapaperHealth('refused', NOW)),
      account: LIVE_ACCOUNT,
    });

    expect(screen.getByRole('img', { name: 'Instapaper · erroring' })).toBeInTheDocument();
    expect(screen.queryByText(/^· \d+[mhd] ago$/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Instapaper can't take articles from To Reader — there is no “To Reader” folder in " +
          "Instapaper. Articles wait there until it's fixed.",
      ),
    ).toBeInTheDocument();
  });
});

/** The header over a healthy Reader whose Instapaper legs' columns read as given. */
function renderLegs(overrides: Partial<ReaderHealth>) {
  renderHeader({ health: liveHealth(overrides), account: LIVE_ACCOUNT });
}

describe('ReaderHeader — the Instapaper dot, shared with To Inbox', () => {
  const TO_INBOX_STOPPED =
    'To Inbox hit a problem 35m ago — there is no “Reference” folder in Instapaper. ' +
    'Your highlights are safe in Instapaper meanwhile.';
  const TO_READER_REFUSED =
    "Instapaper stopped taking articles from To Reader 35m ago — Instapaper rejected alfred's " +
    "credentials. Articles wait there until it's fixed.";

  it('is one live dot naming when each leg last checked', () => {
    renderLegs({ ...makeInstapaperHealth('live', NOW), ...makeToInboxHealth('live', NOW) });

    expect(screen.getAllByRole('img', { name: /^Instapaper/ })).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Instapaper · live' })).toBeInTheDocument();
    expect(
      screen.getByTitle('Instapaper — To Reader last checked 3m ago, To Inbox 1m ago'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('reader-health-notes')).not.toBeInTheDocument();
  });

  it('names To Inbox alone when it is the only leg that has run', () => {
    renderLegs(makeToInboxHealth('live', NOW));
    expect(screen.getByTitle('Instapaper — To Inbox last checked 1m ago')).toBeInTheDocument();
  });

  it('goes red for To Inbox while To Reader works, counting from To Inbox’s last success', () => {
    renderLegs({ ...makeInstapaperHealth('live', NOW), ...makeToInboxHealth('erroring', NOW) });

    expect(screen.getByRole('img', { name: 'Instapaper · erroring' })).toBeInTheDocument();
    expect(screen.getByText('· 35m ago')).toBeInTheDocument();
    expect(
      screen.getByTitle('Instapaper — there is no “Reference” folder in Instapaper (2m ago)'),
    ).toBeInTheDocument();
    const notes = screen.getByTestId('reader-health-notes');
    expect(notes.children).toHaveLength(1);
    expect(screen.getByText(TO_INBOX_STOPPED)).toHaveClass('text-accent-red');
  });

  it('says To Inbox isn’t working yet, with no time, before its first success', () => {
    renderLegs({ ...makeInstapaperHealth('live', NOW), ...makeToInboxHealth('refused', NOW) });

    expect(screen.queryByText(/^· \d+[mhd] ago$/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "To Inbox isn't working yet — there is no “To Inbox” folder in Instapaper. " +
          'Your highlights are safe in Instapaper meanwhile.',
      ),
    ).toBeInTheDocument();
  });

  it('stays red for To Reader while To Inbox works, with To Reader’s line alone', () => {
    renderLegs({ ...makeInstapaperHealth('erroring', NOW), ...makeToInboxHealth('live', NOW) });

    expect(screen.getByRole('img', { name: 'Instapaper · erroring' })).toBeInTheDocument();
    expect(screen.getByTestId('reader-health-notes').children).toHaveLength(1);
    expect(screen.getByText(TO_READER_REFUSED)).toBeInTheDocument();
  });

  it('shows both lines when the legs fail differently, the dot counting from To Reader’s', () => {
    renderLegs({
      ...makeInstapaperHealth('erroring', NOW),
      ...makeToInboxHealth('erroring', NOW),
      to_inbox_last_success_at: ago(50),
    });

    expect(screen.getByText('· 35m ago')).toBeInTheDocument();
    expect(
      screen.getByTitle("Instapaper — Instapaper rejected alfred's credentials (2m ago)"),
    ).toBeInTheDocument();
    expect(screen.getByText(TO_READER_REFUSED)).toBeInTheDocument();
    expect(screen.getByText(TO_INBOX_STOPPED.replace('35m', '50m'))).toBeInTheDocument();
  });

  it('shows only To Reader’s line when both fail with the same words', () => {
    renderLegs({
      ...makeInstapaperHealth('erroring', NOW),
      ...makeToInboxHealth('erroring', NOW),
      to_inbox_last_error: INSTAPAPER_CREDENTIALS_ERROR,
    });

    expect(screen.getByTestId('reader-health-notes').children).toHaveLength(1);
    expect(screen.getByText(TO_READER_REFUSED)).toBeInTheDocument();
  });
});
