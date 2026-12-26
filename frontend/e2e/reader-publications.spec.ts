import { formatPostDate } from '@/components/reader/reader-format';

import {
  MOCK_URL,
  makeCommAccount,
  makeCommMessage,
  makeReaderPost,
  makeReaderPublication,
} from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * The publications roster (`/reader/publications`): pausing, renaming, promoting a candidate off
 * `v_reader_candidates`, and copying the Gmail filter query — against the mock backend's computed
 * views and its 409 on a duplicate handle.
 */

const ACCOUNT = makeCommAccount('Gmail personal', {
  id: '77777777-7777-4777-8777-777777777777',
  key: 'gmail-personal',
});

const ENABLED = makeReaderPublication('Second Thoughts', {
  id: '88888888-8888-4888-8888-888888888881',
  handle: 'secondthoughts@substack.com',
  source: 'auto',
});

const PAUSED = makeReaderPublication('Some Substack I stopped reading', {
  id: '88888888-8888-4888-8888-888888888882',
  handle: 'quietletter@substack.com',
  source: 'auto',
  enabled: false,
});

/** A bulk sender on the personal mailbox, inbound with a list header, not on the roster. */
function candidateMessage(overrides: Parameters<typeof makeCommMessage>[1] = {}) {
  return makeCommMessage(ACCOUNT.id, {
    direction: 'inbound',
    has_list_header: true,
    sender_handle: 'hello@bensbites.beehiiv.com',
    sender_name: "Ben's Bites",
    ...overrides,
  });
}

test.describe('the publications roster', () => {
  test('pausing a publication flips enabled on the server and the count line', async ({
    page,
    seed,
    request,
  }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED, PAUSED] });
    await page.goto('/reader/publications');

    await expect(page.getByText('1 enabled · 1 paused')).toBeVisible();

    await page.getByRole('button', { name: 'Enabled' }).click();

    await expect(page.getByText('0 enabled · 2 paused')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Paused' }).first()).toBeVisible();

    await expect
      .poll(async () => {
        const response = await request.get(`${MOCK_URL}/__mock__/state`);
        const state = (await response.json()) as {
          readerPublications: { id: string; enabled: boolean }[];
        };
        return state.readerPublications.find((row) => row.id === ENABLED.id)?.enabled;
      })
      .toBe(false);
  });

  test('renames a publication and it persists across a reload', async ({ page, seed }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED] });
    await page.goto('/reader/publications');

    await page.getByRole('button', { name: 'Second Thoughts', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Edit name for Second Thoughts' });
    await input.fill('Second Thoughts Weekly');
    await input.press('Enter');

    await expect(page.getByText('Second Thoughts Weekly')).toBeVisible();

    await page.reload();
    await expect(page.getByText('Second Thoughts Weekly')).toBeVisible();
  });

  test('promotes a candidate onto the roster with the owner chip, off the candidates list', async ({
    page,
    seed,
    request,
  }) => {
    await seed({ commAccounts: [ACCOUNT], commMessages: [candidateMessage()] });
    await page.goto('/reader/publications');

    await expect(page.getByText("Ben's Bites")).toBeVisible();
    await expect(page.getByText('No publications yet.')).toBeVisible();

    await page.getByRole('button', { name: "Add Ben's Bites as…" }).click();
    await page.getByRole('menuitem', { name: /^Essay/ }).click();

    await expect(page.getByText('No candidates.')).toBeVisible();
    const card = page.getByRole('listitem').filter({ hasText: 'hello@bensbites.beehiiv.com' });
    await expect(card).toBeVisible();
    await expect(card.getByText('owner')).toBeVisible();
    // The name the candidate row showed, not the handle's local part ("hello").
    await expect(card.getByText("Ben's Bites")).toBeVisible();

    const response = await request.get(`${MOCK_URL}/__mock__/state`);
    const state = (await response.json()) as {
      readerPublications: { handle: string; name: string; source: string }[];
    };
    expect(
      state.readerPublications.some(
        (row) =>
          row.handle === 'hello@bensbites.beehiiv.com' &&
          row.source === 'owner' &&
          row.name === "Ben's Bites",
      ),
    ).toBe(true);
  });

  test('changes a publication’s summary type in one pick, and it persists across a reload', async ({
    page,
    seed,
    request,
  }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED] });
    await page.goto('/reader/publications');

    await page.getByRole('button', { name: 'Summary type for Second Thoughts: Auto-pick' }).click();
    await page.getByRole('button', { name: /^Roundup/ }).click();

    await expect(
      page.getByRole('button', { name: 'Summary type for Second Thoughts: Roundup' }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const response = await request.get(`${MOCK_URL}/__mock__/state`);
        const state = (await response.json()) as {
          readerPublications: { id: string; summary_kind: string }[];
        };
        return state.readerPublications.find((row) => row.id === ENABLED.id)?.summary_kind;
      })
      .toBe('roundup');

    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Summary type for Second Thoughts: Roundup' }),
    ).toBeVisible();
  });

  test('sets a pinned publication back to Auto-pick, and it is still so after a reload', async ({
    page,
    seed,
    request,
  }) => {
    await seed({
      commAccounts: [ACCOUNT],
      readerPublications: [{ ...ENABLED, summary_kind: 'roundup' }],
    });
    await page.goto('/reader/publications');

    await page.getByRole('button', { name: 'Summary type for Second Thoughts: Roundup' }).click();
    // All four options show at once: the picker has nothing to scroll.
    const picker = page.getByRole('dialog');
    await expect(picker.getByRole('button')).toHaveCount(4);
    expect(await picker.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
      true,
    );
    await picker.getByRole('button', { name: /^Auto-pick/ }).click();

    const chip = page.getByRole('button', {
      name: 'Summary type for Second Thoughts: Auto-pick',
    });
    await expect(chip).toBeVisible();
    await expect
      .poll(async () => {
        const response = await request.get(`${MOCK_URL}/__mock__/state`);
        const state = (await response.json()) as {
          readerPublications: { id: string; summary_kind: string | null }[];
        };
        return state.readerPublications.find((row) => row.id === ENABLED.id)?.summary_kind;
      })
      .toBeNull();

    await page.reload();
    await expect(chip).toBeVisible();
  });

  test('adds a candidate as Alerts, and its card says so', async ({ page, seed, request }) => {
    await seed({
      commAccounts: [ACCOUNT],
      commMessages: [
        candidateMessage({ sender_handle: 'store-news@amazon.com', sender_name: 'Amazon.com' }),
      ],
    });
    await page.goto('/reader/publications');

    await page.getByRole('button', { name: 'Add Amazon.com as…' }).click();
    await page.getByRole('menuitem', { name: /^Alerts/ }).click();

    await expect(page.getByText('No candidates.')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Summary type for Amazon.com: Alerts' }),
    ).toBeVisible();

    const response = await request.get(`${MOCK_URL}/__mock__/state`);
    const state = (await response.json()) as {
      readerPublications: { handle: string; summary_kind: string }[];
    };
    expect(
      state.readerPublications.find((row) => row.handle === 'store-news@amazon.com')?.summary_kind,
    ).toBe('alerts');
  });

  test('ranks candidates by message volume, the loudest sender first', async ({ page, seed }) => {
    await seed({
      commAccounts: [ACCOUNT],
      commMessages: [
        // Amazon is seeded FIRST — if the view served rows in insertion order rather than
        // ranking them, the quieter sender would come out on top and this assertion would
        // catch it. Seeding the louder sender first would let the test pass even with the
        // `.order()` chain deleted, since insertion order and rank order would coincide.
        candidateMessage({ sender_handle: 'store-news@amazon.com', sender_name: 'Amazon.com' }),
        // Ben's Bites: three messages — the louder sender — seeded after, so it must still rank
        // above Amazon, exercising the view's `.order(message_count).order(last_seen_at)`.
        candidateMessage(),
        candidateMessage(),
        candidateMessage(),
      ],
    });
    await page.goto('/reader/publications');

    const candidateRows = page.getByRole('listitem').filter({ hasText: /message/ });
    await expect(candidateRows).toHaveCount(2);
    await expect(candidateRows.first()).toContainText("Ben's Bites");
    await expect(candidateRows.first()).toContainText('3 messages');
    await expect(candidateRows.last()).toContainText('Amazon.com');
    await expect(candidateRows.last()).toContainText('1 message ·');
  });

  test('shows a publication’s last post date, or that it has none yet', async ({ page, seed }) => {
    const LAST_POST_AT = '2026-09-16T12:00:00.000Z';
    const withPost = makeReaderPublication('Second Thoughts', {
      id: '88888888-8888-4888-8888-888888888883',
      handle: 'secondthoughts@substack.com',
      source: 'auto',
    });
    const withoutPost = makeReaderPublication('Fresh Letter', {
      id: '88888888-8888-4888-8888-888888888884',
      handle: 'fresh@substack.com',
      source: 'auto',
    });
    await seed({
      commAccounts: [ACCOUNT],
      readerPublications: [withPost, withoutPost],
      readerPosts: [makeReaderPost(withPost.id, { received_at: LAST_POST_AT })],
    });
    await page.goto('/reader/publications');

    const withPostCard = page.getByRole('listitem').filter({ hasText: 'Second Thoughts' });
    // The card formats this in LOCAL time, and the IANA tz database spans a 26-hour range, so no
    // fixed instant renders the same calendar date in every zone the suite might run in. Rather
    // than pin a literal date, derive the expectation from the same formatter the card uses —
    // Playwright's browser inherits the host's TZ, so Node here and the page agree.
    await expect(
      withPostCard.getByText(`last post ${formatPostDate(LAST_POST_AT, new Date())}`),
    ).toBeVisible();

    const withoutPostCard = page.getByRole('listitem').filter({ hasText: 'Fresh Letter' });
    await expect(withoutPostCard.getByText('no posts yet')).toBeVisible();
  });

  test('copies the Gmail filter query over the enabled, sorted handles', async ({
    page,
    seed,
    context,
  }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED, PAUSED] });
    // The copy is a real clipboard write; grant the permission so it succeeds (and the
    // confirming toast fires) under headless Chromium, mirroring `code-links.spec.ts`.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/reader/publications');

    await page.getByRole('button', { name: 'Copy Gmail filter query' }).click();

    await expect(page.getByText('Gmail filter query copied')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe('*@substack.com AND -no-reply@substack.com');
  });
});

/**
 * Adding a feed by its URL. The route fetches the URL from the Next server, where page.route()
 * can't reach, so the mock backend serves the feed (and a homepage that isn't one).
 */
test.describe('adding a feed', () => {
  const FEED_URL = `${MOCK_URL}/__mock__/feeds/blog.xml`;

  test('adds a feed: the card appears named from the feed’s title, and it is on the server', async ({
    page,
    seed,
    request,
  }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED] });
    await page.goto('/reader/publications');

    const field = page.getByRole('textbox', { name: 'Feed URL' });
    await field.fill(FEED_URL);
    await field.press('Enter');

    const card = page.getByRole('listitem').filter({ hasText: 'Mock Blog' });
    await expect(card.getByText('feed', { exact: true })).toBeVisible();
    await expect(card.getByText(`${FEED_URL} · no posts yet · not checked yet`)).toBeVisible();
    await expect(
      card.getByRole('button', { name: /summary type for mock blog: auto-pick/i }),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: 'Enabled' })).toBeVisible();
    await expect(field).toHaveValue('');
    await expect(page.getByText('2 enabled · 0 paused')).toBeVisible();

    const response = await request.get(`${MOCK_URL}/__mock__/state`);
    const state = (await response.json()) as {
      readerPublications: { feed_url: string | null; handle: string | null; source: string }[];
    };
    expect(state.readerPublications.find((row) => row.feed_url === FEED_URL)).toMatchObject({
      handle: null,
      source: 'owner',
    });
  });

  test('refuses a page that is not a feed, keeping the text and adding nothing', async ({
    page,
    seed,
  }) => {
    await seed({ commAccounts: [ACCOUNT], readerPublications: [ENABLED] });
    await page.goto('/reader/publications');

    const field = page.getByRole('textbox', { name: 'Feed URL' });
    await field.fill(`${MOCK_URL}/__mock__/feeds/homepage`);
    await page.getByRole('button', { name: 'Add feed' }).click();

    await expect(page.getByRole('form', { name: 'Add a feed' }).getByRole('alert')).toHaveText(
      "That page isn't an RSS or Atom feed. Paste the feed's own URL, often ending in /feed.xml, /rss or /atom.xml.",
    );
    await expect(field).toHaveValue(`${MOCK_URL}/__mock__/feeds/homepage`);
    await expect(page.getByText('1 enabled · 0 paused')).toBeVisible();
  });

  test('says a feed already on the roster is already there', async ({ page, seed }) => {
    await seed({
      commAccounts: [ACCOUNT],
      readerPublications: [
        makeReaderPublication('Mock Blog', { feed_url: FEED_URL, handle: null, source: 'owner' }),
      ],
    });
    await page.goto('/reader/publications');

    await page.getByRole('textbox', { name: 'Feed URL' }).fill(FEED_URL);
    await page.getByRole('button', { name: 'Add feed' }).click();

    await expect(page.getByRole('form', { name: 'Add a feed' }).getByRole('alert')).toHaveText(
      'That feed is already on the roster.',
    );
  });
});
