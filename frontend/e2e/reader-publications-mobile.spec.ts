import type { Locator } from '@playwright/test';

import { makeCommAccount, makeReaderPublication } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * A publication card's title row at a phone width (ALF-350). The row is name, provenance chip,
 * kind chip and pause toggle. When a name is too long for all of them to share one line, the three
 * controls move down to a second row together, left-aligned under the name, and the name stays
 * whole, never clipped; on one line they stay flush right. Before the
 * fix the row could neither wrap nor shrink: the name sat in `EditableTextField`'s display button,
 * a flex item whose automatic minimum width is its content's, so a long name shoved the kind chip
 * and the toggle out past the card's edge. Layout only happens in a real browser, so this is the
 * suite that can see it.
 */
test.use({ viewport: { width: 390, height: 844 } });

const LONG_NAME = 'Some Substack I stopped reading';
const SHORT_NAME = 'Import AI';

async function box(locator: Locator) {
  const measured = await locator.boundingBox();
  if (measured === null) throw new Error('element not laid out');
  return measured;
}

test('a long publication name moves the controls to a second row instead of overflowing', async ({
  page,
  seed,
}) => {
  await seed({
    commAccounts: [makeCommAccount('Gmail personal', { key: 'gmail-personal' })],
    readerPublications: [
      makeReaderPublication(LONG_NAME, { handle: 'quietletter@substack.com', source: 'auto' }),
      makeReaderPublication(SHORT_NAME, { handle: 'importai@substack.com', source: 'owner' }),
    ],
  });
  await page.goto('/reader/publications');

  const longCard = page.getByRole('listitem').filter({ hasText: LONG_NAME });
  const longToggle = longCard.getByRole('button', { name: 'Enabled' });
  await expect(longToggle).toBeVisible();

  const longName = longCard.getByText(LONG_NAME, { exact: true });
  const cardBox = await box(longCard);
  const nameBox = await box(longName);
  const toggleBox = await box(longToggle);
  const kindBox = await box(longCard.getByRole('button', { name: /^Summary type for/ }));
  const sourceBox = await box(longCard.getByText('auto', { exact: true }));

  // Every control stays inside the card.
  expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  // The name is shown whole, not clipped to an ellipsis.
  const clipped = await longName.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(clipped).toBe(false);
  // All three controls moved below the name, together.
  for (const control of [sourceBox, kindBox, toggleBox]) {
    expect(control.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
  }
  // …and the wrapped row lines up on the left, under the name.
  expect(Math.abs(sourceBox.x - nameBox.x)).toBeLessThanOrEqual(1);

  // A name short enough to share the line keeps everything on one row. The 44px controls leave no
  // phone-portrait card that room, so this half runs a little wider, still under the breakpoint.
  await page.setViewportSize({ width: 600, height: 844 });
  const shortCard = page.getByRole('listitem').filter({ hasText: SHORT_NAME });
  const shortNameBox = await box(shortCard.getByText(SHORT_NAME, { exact: true }));
  const shortToggleBox = await box(shortCard.getByRole('button', { name: 'Enabled' }));
  expect(shortToggleBox.y).toBeLessThan(shortNameBox.y + shortNameBox.height);
  // …with the controls still flush right, as on desktop. Within 2px: the controls' group takes a
  // 1/1000 sliver of the line's spare room, so "flush" lands a sub-pixel short of the padding edge.
  const shortCardBox = await box(shortCard);
  const cardPadding = 16;
  expect(shortToggleBox.x + shortToggleBox.width).toBeGreaterThanOrEqual(
    shortCardBox.x + shortCardBox.width - cardPadding - 2,
  );
});
