import type { Page } from '@playwright/test';

import {
  FURTHER_READING_FIXTURE,
  makeReaderOverview,
  makeReaderPost,
  makeReaderPublication,
} from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * A post's Further reading, end to end in the browser: expand the row, tick two links, Send to
 * Reader, and see them marked. The send route is stubbed at the browser with `page.route()` — the
 * route itself (the folder lookup, the saves, the append) is covered by its own suite, and the
 * stand-in Instapaper has no folders endpoint to answer it.
 */

const PUBLICATION = makeReaderPublication('Import AI', {
  id: '99999999-9999-4999-8999-999999999998',
});
const POST_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbf1';
const TITLE = 'Import AI 412: three new evals, and a robot that folds';
const [PAPER, , NOTES] = FURTHER_READING_FIXTURE.map((item) => item.url);

function seededPost() {
  return makeReaderPost(PUBLICATION.id, {
    id: POST_ID,
    title: TITLE,
    author: 'Import AI',
    word_count: 1900,
    text: 'The roundup.',
    summary_state: 'done',
    gist: 'Roundup issue. Worth the links more than the issue.',
    overview: makeReaderOverview({ further_reading: FURTHER_READING_FIXTURE }),
    received_at: '2026-09-16T12:00:00.000Z',
  });
}

function row(page: Page) {
  return page.getByTestId('reader-row').filter({ hasText: TITLE });
}

test.describe('sending Further reading', () => {
  test('ticks two links, sends them to the Reader, and shows them marked', async ({
    page,
    seed,
  }) => {
    const post = seededPost();
    await seed({ readerPublications: [PUBLICATION], readerPosts: [post] });

    const sent: unknown[] = [];
    await page.route(`**/api/reader/posts/${POST_ID}/further-reading`, async (route) => {
      sent.push(route.request().postDataJSON());
      const { text: _text, html: _html, ...listRow } = post;
      await route.fulfill({
        json: { post: { ...listRow, further_sent_reader: [PAPER, NOTES] }, unsent: [] },
      });
    });

    await page.goto('/reader');
    await row(page).getByRole('button', { name: 'Overview' }).click();
    const section = row(page).getByTestId('further-reading');
    await expect(section.getByRole('heading', { name: 'Further reading' })).toBeVisible();

    await section.getByRole('checkbox', { name: /The sim-to-real gap/ }).click();
    await section.getByRole('checkbox', { name: /FoldBench v2/ }).click();
    await expect(section.getByText('2 selected')).toBeVisible();
    await section.getByRole('button', { name: 'Send to Reader' }).click();

    await expect(section.getByText('In Reader')).toHaveCount(2);
    await expect(section.getByRole('checkbox')).toHaveCount(2);
    expect(sent).toEqual([{ destination: 'reader', urls: [PAPER, NOTES] }]);
    await expect(
      section.getByRole('link', { name: 'Open The sim-to-real gap in dexterous manipulation' }),
    ).toHaveAttribute('href', PAPER ?? '');
  });
});
