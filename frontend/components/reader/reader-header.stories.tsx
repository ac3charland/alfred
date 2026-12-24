import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';

import { SortMenu } from '@/components/atoms/sort-menu';
import { makeCommAccount } from '@/lib/comms/fixtures';
import {
  READER_HEALTH_FIXTURE_NOW,
  makeInstapaperHealth,
  makeReaderHealth,
  makeReaderPost,
  makeToInboxHealth,
} from '@/lib/reader/fixtures';
import { DEFAULT_READER_SORT, READER_SORT_OPTIONS } from '@/lib/reader/post-sort';
import type { ReaderPostListItem } from '@/lib/types';

import { ReaderHeader } from './reader-header';

/**
 * One story per state the health block can be in — healthy, mailbox dead, summariser stalled,
 * daily ceiling spent, summariser never run — and in the Instapaper dot: To Reader live, refused
 * after a success, and refused before any; then To Inbox, which shares the dot. Everything here is
 * read against `now`, so the instant is pinned: an unpinned header would bake the capture day into
 * its own baseline.
 */

const NOW = new Date(READER_HEALTH_FIXTURE_NOW);
const MINUTE_MS = 60 * 1000;
const PUBLICATION_ID = '00000000-0000-4000-8000-000000000001';

function ago(minutes: number): string {
  return new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString();
}

const LIVE_ACCOUNT = makeCommAccount('Personal', {
  id: '00000000-0000-4000-8000-0000000000aa',
  key: 'gmail-personal',
  last_seen_at: ago(1),
});

/** A claimed post the tick has not summarised yet — what the stall and ceiling states read. */
function waiting(minutes: number): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...listItem
  } = makeReaderPost(PUBLICATION_ID, {
    id: `p-waiting-${String(minutes)}`,
    summary_state: 'pending',
    word_count: 1200,
    created_at: ago(minutes),
    received_at: ago(minutes),
  });
  return listItem;
}

const withFrame: Decorator = (Story) => (
  <div data-testid="header-frame" className="w-[720px] bg-background p-4">
    <Story />
  </div>
);

const meta = {
  title: 'Reader/ReaderHeader',
  component: ReaderHeader,
  decorators: [withFrame],
  args: { now: NOW, posts: [], description: '6 to read' },
  parameters: { visualTest: { target: '[data-testid="header-frame"]' } },
} satisfies Meta<typeof ReaderHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Everything working: two green dots, no sentence, no banner. */
export const Healthy: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', {}, NOW),
      account: LIVE_ACCOUNT,
    },
  },
};

/** The mailbox is refusing the poll — the dot goes red and the sentence says what to do. */
export const GmailDead: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', {}, NOW),
      account: {
        ...LIVE_ACCOUNT,
        last_seen_at: ago(360),
        last_error_at: ago(120),
        last_error: 'invalid_grant',
      },
    },
  },
};

/** The tick recorded a failure more recently than a success: posts arrive, none are summarised. */
export const SummariserStalled: Story = {
  args: {
    posts: [waiting(90)],
    snapshot: {
      health: makeReaderHealth(
        'stalled',
        { last_error_at: ago(48), last_error: 'ANTHROPIC_API_KEY is not set' },
        NOW,
      ),
      account: LIVE_ACCOUNT,
    },
  },
};

/**
 * Today's model budget is spent. The dots stay green — nothing is broken, the waiting is by
 * design — and the banner above the header is what says so.
 */
export const CeilingReached: Story = {
  args: {
    posts: [waiting(90), waiting(120), waiting(150), waiting(180)],
    snapshot: { health: makeReaderHealth('ceiling', {}, NOW), account: LIVE_ACCOUNT },
  },
};

/** The seeded row with nothing stamped on it — the cron has never fired, which is not a stall. */
export const NeverRan: Story = {
  args: {
    posts: [waiting(90)],
    snapshot: { health: makeReaderHealth('never', {}, NOW), account: LIVE_ACCOUNT },
  },
};

/**
 * The mailbox's own interval has technically lapsed, but the module's reconnect — the health
 * read a returning tab kicks off — only just launched. The dot holds the live reading it had
 * right before that read began instead of flashing offline for the fraction of a second the read
 * takes (ALF-252). Contrast `GmailDead`: there nothing has looked live in hours and there is no
 * read in flight for the dot to hold against.
 */
export const ReconnectingHoldsLive: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', {}, NOW),
      account: {
        ...LIVE_ACCOUNT,
        expected_interval_seconds: 60,
        last_seen_at: new Date(NOW.getTime() - 62_000).toISOString(),
      },
    },
    reconcileStartedAt: new Date(NOW.getTime() - 2000).toISOString(),
  },
};

/** The To Reader leg is working: a third green dot, and nothing more to say. */
export const InstapaperLive: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', makeInstapaperHealth('live', NOW), NOW),
      account: LIVE_ACCOUNT,
    },
  },
};

/**
 * Instapaper started refusing alfred 35 minutes after its last clean pass: the third dot goes red
 * with how long it has been, and one red line says what waits where. The summariser stays green —
 * newsletters are still flowing.
 */
export const InstapaperErroring: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', makeInstapaperHealth('erroring', NOW), NOW),
      account: LIVE_ACCOUNT,
    },
  },
};

/** The leg has failed since it first ran — here, no "To Reader" folder: red, and no time. */
export const InstapaperNeverSucceeded: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', makeInstapaperHealth('refused', NOW), NOW),
      account: LIVE_ACCOUNT,
    },
  },
};

/** To Inbox stopped after working, while To Reader still does: the shared dot is red for it. */
export const ToInboxStopped: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth(
        'live',
        { ...makeInstapaperHealth('live', NOW), ...makeToInboxHealth('erroring', NOW) },
        NOW,
      ),
      account: LIVE_ACCOUNT,
    },
  },
};

/** To Inbox has failed since it first ran — its folder was never made: red, and no time. */
export const ToInboxNeverWorked: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth(
        'live',
        { ...makeInstapaperHealth('live', NOW), ...makeToInboxHealth('refused', NOW) },
        NOW,
      ),
      account: LIVE_ACCOUNT,
    },
  },
};

/** Both legs failing for different reasons: one dot, and a line for each. */
export const BothInstapaperLegsFailing: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth(
        'live',
        { ...makeInstapaperHealth('erroring', NOW), ...makeToInboxHealth('erroring', NOW) },
        NOW,
      ),
      account: LIVE_ACCOUNT,
    },
  },
};

/** With the reading list's sort off its default, beside all three dots — the widest header. */
export const SortedOldestFirst: Story = {
  args: {
    snapshot: {
      health: makeReaderHealth('live', makeInstapaperHealth('live', NOW), NOW),
      account: LIVE_ACCOUNT,
    },
    controls: (
      <SortMenu
        options={READER_SORT_OPTIONS}
        value="oldest"
        defaultValue={DEFAULT_READER_SORT}
        onChange={() => {}}
      />
    ),
  },
};
