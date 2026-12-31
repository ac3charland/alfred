/**
 * Picking a value on a phone: every secondary list off a task row, from the ⋯ menu or a chip,
 * rises as a bottom sheet that fits the screen, scrolls, and has thumb-sized rows. Geometry, the
 * menu-to-sheet focus hand-off and the drag sensors need a real engine; the per-field titles,
 * ticks and options are pinned in components/tasks/task-row-touch.test.tsx.
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import {
  EPIC_ROW,
  LAST_EPIC,
  TASK_ROW,
  UNBROKEN_EPIC,
  WRAPPING_EPIC,
  pickerSeed,
} from './support/picker-seed';
import { sampleDuring } from './support/probe';
import { createTouch, swipeUp } from './support/touch';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  return box;
}

const row = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ hasText: title }).first();

const sheetNamed = (page: Page, name: string) => page.getByRole('dialog', { name });

const option = (sheet: Locator, name: string) => sheet.getByRole('button', { name });

/** Wait out entrance and exit transitions before measuring. */
async function settle(page: Page) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
}

async function openInbox(page: Page) {
  await page.goto('/?view=inbox');
  await expect(row(page, EPIC_ROW)).toBeVisible();
}

async function openFromMenu(page: Page, title: string, entry: string, sheetName: string) {
  await row(page, title).getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: entry }).tap();
  const sheet = sheetNamed(page, sheetName);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('menu')).toBeHidden();
  await settle(page);
  return sheet;
}

/** A finger swipe up the sheet's list, returning how far down it now is. */
function swipeUpList(page: Page, sheet: Locator) {
  return swipeUp(page, sheet.getByRole('button', { name: 'No epic' }).locator('xpath=..'));
}

/** A tap on the dimmed area, well above any sheet. */
async function tapDimmed(page: Page) {
  await page.touchscreen.tap(195, 40);
}

async function expectInsideViewport(page: Page, sheet: Locator) {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const box = await boxOf(sheet);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
}

test('⋯ → Epic… raises a sheet that fits, scrolls to the last epic and saves it', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);

  const sheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');
  await expectInsideViewport(page, sheet);

  // Every row is a thumb-sized target, and so is the ×.
  const rows = sheet.getByRole('button').filter({ hasNotText: '×' });
  for (const height of await rows.evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().height),
  )) {
    expect(height).toBeGreaterThanOrEqual(44);
  }
  const close = await boxOf(sheet.getByRole('button', { name: 'Close' }));
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);

  const last = option(sheet, LAST_EPIC);
  await expect(last).not.toBeInViewport();
  expect(await swipeUpList(page, sheet)).toBeGreaterThan(0);
  await swipeUpList(page, sheet);
  await expect(last).toBeInViewport();
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeInViewport();
  await last.tap();

  await expect(sheet).toBeHidden();
  await expect(row(page, EPIC_ROW).getByRole('button', { name: 'Epic: ALF-20' })).toBeVisible();
  await expect(row(page, EPIC_ROW).getByRole('button', { name: 'More actions' })).toBeFocused();
});

test('the Epic sheet swipes from a chip and from Open details too', async ({ page, seed }) => {
  await seed(pickerSeed());
  await openInbox(page);
  const menuSheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');
  await option(menuSheet, 'Inbox triage and dispatch').tap();
  await expect(menuSheet).toBeHidden();
  const sheet = sheetNamed(page, 'Epic');

  await row(page, EPIC_ROW).getByRole('button', { name: 'Epic: ALF-1' }).tap();
  await expect(sheet).toBeVisible();
  await settle(page);
  expect(await swipeUpList(page, sheet)).toBeGreaterThan(0);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();

  await row(page, EPIC_ROW).getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Open details' }).tap();
  await page
    .getByTestId('task-detail-panel')
    .getByRole('button', { name: 'Epic', exact: true })
    .tap();
  await expect(sheet).toBeVisible();
  await settle(page);
  expect(await swipeUpList(page, sheet)).toBeGreaterThan(0);
});

// Stands in for an iOS in-app browser that misreports the visible height with no keyboard up.
test('the Epic sheet is on screen even when the browser misreports what is visible', async ({
  page,
  seed,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(VisualViewport.prototype, 'height', { get: () => 0 });
  });
  await seed(pickerSeed());
  await openInbox(page);
  const sheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');

  await expect(sheet).toBeInViewport({ ratio: 1 });
  const box = await boxOf(sheet);
  expect(box.y + box.height).toBe(844);
});

test('a long epic name takes at most two lines, keeping its ref and tick in view', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  const sheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');

  for (const name of [WRAPPING_EPIC, UNBROKEN_EPIC]) {
    const label = sheet.getByText(name, { exact: true });
    const lines = await label.evaluate(
      (element) =>
        element.getBoundingClientRect().height /
        Number.parseFloat(getComputedStyle(element).lineHeight),
    );
    expect(Math.round(lines)).toBe(2);
  }

  await option(sheet, UNBROKEN_EPIC).tap();
  await expect(sheet).toBeHidden();
  // Reopened, the long name is the ticked row, hoisted to the top.
  const reopened = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');
  const ticked = reopened.locator('[aria-current="true"]');
  await expect(ticked).toContainText(UNBROKEN_EPIC);
  await expect(ticked.getByText('ALF-3', { exact: true })).toBeInViewport();
  await expect(ticked.locator('svg')).toBeInViewport();
  // Neither the sheet nor its scrolling list can be panned sideways.
  for (const box of [reopened, ticked.locator('xpath=..')]) {
    expect(await box.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});

test('the Epic chip, on the row and in Open details, raises the same rows', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  const menuSheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');
  await option(menuSheet, LAST_EPIC).tap();
  await expect(menuSheet).toBeHidden();

  const rowChip = row(page, EPIC_ROW).getByRole('button', { name: 'Epic: ALF-20' });
  await rowChip.tap();
  const sheet = sheetNamed(page, 'Epic');
  await expect(sheet).toBeVisible();
  const rowRows = await sheet.getByRole('button').allTextContents();
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
  await expect(rowChip).toBeFocused();

  await row(page, EPIC_ROW).getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Open details' }).tap();
  const panel = page.getByTestId('task-detail-panel');
  const detailChip = panel.getByRole('button', { name: 'Epic', exact: true });
  await detailChip.tap();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button')).toHaveText(rowRows);
});

test('×, the dimmed area and Escape close the sheet and write nothing', async ({ page, seed }) => {
  await seed(pickerSeed());
  await openInbox(page);
  let writes = 0;
  page.on('request', (request) => {
    if (request.method() === 'PATCH') writes += 1;
  });

  for (const dismiss of [
    (sheet: Locator) => sheet.getByRole('button', { name: 'Close' }).tap(),
    () => tapDimmed(page),
    () => page.keyboard.press('Escape'),
  ]) {
    const sheet = await openFromMenu(page, TASK_ROW, 'Priority…', 'Priority');
    await dismiss(sheet);
    await expect(sheet).toBeHidden();
  }

  expect(writes).toBe(0);
});

test('dismissing from Open details closes only the sheet, keeping the notes draft', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  await row(page, TASK_ROW).getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Open details' }).tap();
  const panel = page.getByTestId('task-detail-panel');
  const notes = panel.getByRole('textbox', { name: 'Notes' });
  await notes.fill('half a thought');
  const chip = panel.getByRole('button', { name: 'Priority', exact: true });

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    for (const dismiss of [() => tapDimmed(page), () => page.keyboard.press('Escape')]) {
      await chip.tap();
      const sheet = sheetNamed(page, 'Priority');
      await expect(sheet).toBeVisible();
      await settle(page);
      await dismiss();
      await expect(sheet).toBeHidden();
      await expect(panel).toBeVisible();
      await expect(notes).toHaveValue('half a thought');
    }
  }
});

test('Due date → Custom… shows the calendar in the same sheet; a time stays, a day closes', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  const sheet = await openFromMenu(page, TASK_ROW, 'Due date…', 'Due date');
  await option(sheet, 'Custom…').tap();

  const day = sheet.getByRole('button', { name: /^[A-Z][a-z]+ 15, \d{4}$/ });
  await expect(day).toBeVisible();
  await settle(page);
  await expectInsideViewport(page, sheet);
  for (const control of [
    day,
    sheet.getByRole('button', { name: 'Previous month' }),
    sheet.getByRole('button', { name: 'Next month' }),
    sheet.getByRole('button', { name: 'Add time' }),
    sheet.getByRole('button', { name: 'Clear' }),
    sheet.getByRole('button', { name: 'Today' }),
  ]) {
    const box = await boxOf(control);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }

  await sheet.getByRole('button', { name: 'Add time' }).tap();
  const time = sheet.getByLabel('Due time');
  const timeBox = await boxOf(time);
  expect(timeBox.height).toBeGreaterThanOrEqual(44);
  await time.fill('15:30');
  await time.press('Enter');
  await expect(sheet).toBeVisible();
  // By attribute: the open sheet hides the row behind it from role queries.
  await expect(page.locator('[aria-label^="Due date:"][aria-label$="15:30"]')).toHaveCount(1);

  await day.tap();
  await expect(sheet).toBeHidden();
  await expect(
    row(page, TASK_ROW).getByRole('button', { name: /^Due date: \d{4}-\d\d-15 15:30$/ }),
  ).toBeVisible();
});

test('a coarse pointer at tablet width gets the sheet, centred', async ({ page, seed }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await seed(pickerSeed());
  await openInbox(page);

  const sheet = await openFromMenu(page, EPIC_ROW, 'Epic…', 'Epic');
  const box = await boxOf(sheet);

  expect(box.width).toBeLessThanOrEqual(448);
  expect(Math.abs(box.x + box.width / 2 - 512)).toBeLessThanOrEqual(1);
});

test('a row that leaves the view takes its sheet with it, and the page still works', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  const sheet = await openFromMenu(page, TASK_ROW, 'Folder…', 'Folder');
  await option(sheet, 'Household').tap();
  await expect(sheet).toBeHidden();
  await expect(
    row(page, TASK_ROW).getByRole('button', { name: 'Folder: Household' }),
  ).toBeVisible();
  await row(page, TASK_ROW).getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Dispatch', exact: true }).tap();
  await expect(page.getByRole('listitem').filter({ hasText: TASK_ROW })).toHaveCount(0);
  // The write has landed once the toast says so; only then is the folder view worth loading.
  await expect(page.getByText('Dispatched to Household')).toBeVisible();

  await page.goto(`/folders/${pickerSeed().folders?.[0]?.id ?? ''}`);
  const move = await openFromMenu(page, TASK_ROW, 'Move to…', 'Move to');
  await option(move, 'Inbox').tap();

  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: TASK_ROW })).toHaveCount(0);
  // Nothing left holding the page: no scroll lock, and a tap still lands.
  await expect(page.locator('body')).not.toHaveAttribute('data-scroll-locked');
  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('holding the sheet’s title or the dimmed area starts no row drag', async ({ page, seed }) => {
  await seed(pickerSeed());
  await openInbox(page);
  // A task row: the one kind here that can be dragged at all.
  const sheet = await openFromMenu(page, TASK_ROW, 'Priority…', 'Priority');
  const title = await boxOf(sheet.getByText('Priority', { exact: true }).last());
  const touch = await createTouch(page);

  for (const point of [
    { x: title.x + title.width / 2, y: title.y + title.height / 2 },
    { x: 195, y: 40 },
  ]) {
    await expect(sheet).toBeVisible();
    await touch.down(point.x, point.y);
    // Longer than the touch sensor's 250ms activation delay; a lifted row dims to 40%.
    const frames = await sampleDuring(
      page,
      { selector: '.opacity-40', read: { kind: 'rect', props: ['height'] }, durationMs: 600 },
      () => Promise.resolve(),
    );
    expect(frames.every((frame) => frame.values === null)).toBe(true);
    await touch.up();
  }
});

test('a failed save puts the old value back, says so, and the sheet reopens', async ({
  page,
  seed,
}) => {
  await seed(pickerSeed());
  await openInbox(page);
  const first = await openFromMenu(page, TASK_ROW, 'Priority…', 'Priority');
  await option(first, 'Low').tap();
  const chip = row(page, TASK_ROW).getByRole('button', { name: /^Priority:/ });
  await expect(chip).toHaveAccessibleName('Priority: Low');

  await page.route('**/api/items/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, json: { error: 'boom' } })
      : route.continue(),
  );
  await chip.tap();
  const sheet = sheetNamed(page, 'Priority');
  await option(sheet, 'High').tap();

  await expect(page.getByRole('alert').or(page.getByRole('status')).first()).toBeVisible();
  await expect(chip).toHaveAccessibleName('Priority: Low');
  await chip.tap();
  await expect(sheet).toBeVisible();
});

test('the sheet keeps its content while it fades out', async ({ page, seed }) => {
  await seed(pickerSeed());
  await openInbox(page);
  const sheet = await openFromMenu(page, TASK_ROW, 'Priority…', 'Priority');
  const open = await boxOf(sheet);

  const frames = await sampleDuring(
    page,
    { selector: '[role="dialog"]', read: { kind: 'rect', props: ['height'] }, durationMs: 500 },
    () => option(sheet, 'Medium').tap(),
  );
  const heights = frames
    .map((frame) => (frame.values === null ? null : Number(frame.values['height'])))
    .filter((height): height is number => height !== null);

  expect(heights.length).toBeGreaterThan(0);
  expect(Math.min(...heights)).toBe(open.height);
  expect(frames.at(-1)?.values).toBeNull();
});

test('a pick that changes the list leaves the closing sheet as it was', async ({ page, seed }) => {
  await seed(pickerSeed());
  await openInbox(page);
  const first = await openFromMenu(page, TASK_ROW, 'Due date…', 'Due date');
  await option(first, 'Tomorrow').tap();
  await expect(first).toBeHidden();
  const sheet = await openFromMenu(page, TASK_ROW, 'Due date…', 'Due date');
  const open = await boxOf(sheet);

  // Clearing takes "No due date" out of the list in the same render that closes the sheet.
  const frames = await sampleDuring(
    page,
    { selector: '[role="dialog"]', read: { kind: 'rect', props: ['height'] }, durationMs: 500 },
    () => option(sheet, 'No due date').tap(),
  );
  const heights = frames
    .map((frame) => (frame.values === null ? null : Number(frame.values['height'])))
    .filter((height): height is number => height !== null);

  expect(heights.length).toBeGreaterThan(0);
  expect(Math.min(...heights)).toBe(open.height);
});
