import type { Locator, Page } from '@playwright/test';

import { makeReaderOverview, makeReaderPost, makeReaderPublication } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * A post's Further reading checklist in the browser: tick links, send them to the Reader, see the
 * marks. The send route is stubbed — its own suite covers what it says to Instapaper.
 */

const PUBLICATION = makeReaderPublication('Import Notes', {
  id: '66666666-6666-4666-8666-666666666666',
});
const POST_ID = '77777777-7777-4777-8777-777777777771';
const TITLE = 'Import Notes 412';

const ITEMS = [
  {
    url: 'https://example.com/sim-to-real',
    title: 'The sim-to-real gap',
    note: 'The paper behind the lead item.',
  },
  {
    url: 'https://example.com/evals',
    title: 'Why robotics evals do not transfer',
    note: 'The essay it answers.',
  },
  {
    url: 'https://example.com/foldbench',
    title: 'FoldBench release notes',
    note: 'The eval itself.',
  },
];

function roundupPost() {
  return makeReaderPost(PUBLICATION.id, {
    id: POST_ID,
    title: TITLE,
    summary_state: 'done',
    gist: 'A roundup; the robotics item is the new one.',
    overview: makeReaderOverview({ further_reading: ITEMS }),
    received_at: '2026-09-16T12:00:00.000Z',
  });
}

async function openRow(page: Page): Promise<Locator> {
  const row = page.getByTestId('reader-row').filter({ hasText: TITLE });
  await row.getByRole('button', { name: 'Overview' }).click();
  await expect(row.getByRole('heading', { name: 'Further reading' })).toBeVisible();
  return row;
}

test('ticks two links, sends them to the Reader, and marks them', async ({ page, seed }) => {
  const seeded = roundupPost();
  await seed({ readerPublications: [PUBLICATION], readerPosts: [seeded] });
  const requests: unknown[] = [];
  await page.route(`**/api/reader/posts/${POST_ID}/further-reading`, async (route) => {
    requests.push(route.request().postDataJSON());
    const { text: _text, html: _html, ...post } = seeded;
    await route.fulfill({
      json: {
        post: { ...post, further_sent_reader: [ITEMS[0]?.url, ITEMS[1]?.url] },
        unsent: [],
      },
    });
  });
  await page.goto('/reader');

  const row = await openRow(page);
  await row.getByRole('checkbox', { name: /The sim-to-real gap/ }).click();
  await row.getByRole('checkbox', { name: /Why robotics evals/ }).click();
  await expect(row.getByText('2 selected')).toBeVisible();
  await row.getByRole('button', { name: 'Send to Reader' }).click();

  await expect(row.getByText('In Reader', { exact: true })).toHaveCount(2);
  await expect(row.getByRole('checkbox', { name: /The sim-to-real gap/ })).toHaveCount(0);
  await expect(row.getByRole('group', { name: 'Selected links' })).toBeHidden();
  await expect(row.getByRole('link', { name: 'Open The sim-to-real gap' })).toBeVisible();
  expect(requests).toEqual([{ destination: 'reader', urls: [ITEMS[0]?.url, ITEMS[1]?.url] }]);
});
