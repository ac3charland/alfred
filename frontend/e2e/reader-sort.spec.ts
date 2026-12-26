import type { Page } from '@playwright/test';

import { makeReaderPost, makeReaderPublication } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * Sorting the reading list by arrival (ALF-341): the header control, the re-ordered rows, and the
 * choice surviving a trip through the router — which unmounts the view — but not a reload.
 */

const PUBLICATION = makeReaderPublication('Second Thoughts');

function seedState() {
  return {
    readerPublications: [PUBLICATION],
    readerPosts: ['14', '16', '15'].map((day) =>
      makeReaderPost(PUBLICATION.id, {
        title: `Issue of the ${day}th`,
        summary_state: 'done',
        gist: 'One paragraph.',
        received_at: `2026-09-${day}T12:00:00.000Z`,
      }),
    ),
  };
}

async function expectOrder(page: Page, days: string[]) {
  await expect(page.getByTestId('reader-row')).toContainText(
    days.map((day) => `Issue of the ${day}th`),
  );
}

test('the reading list opens newest first, sorts oldest first, and keeps that until a reload', async ({
  page,
  seed,
}) => {
  await seed(seedState());
  await page.goto('/reader');
  await expectOrder(page, ['16', '15', '14']);

  await page.getByRole('button', { name: 'Sort by: Newest' }).click();
  await page.getByRole('menuitem', { name: 'Oldest' }).click();
  await expectOrder(page, ['14', '15', '16']);

  const nav = page.getByRole('navigation', { name: 'Reader' });
  await nav.getByRole('link', { name: 'Archive' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Archive' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sort by:/ })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Reading list' }).click();
  await expect(page.getByRole('button', { name: 'Sort by: Oldest' })).toBeVisible();
  await expectOrder(page, ['14', '15', '16']);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Sort by: Newest' })).toBeVisible();
  await expectOrder(page, ['16', '15', '14']);
});
