import type { Page } from '@playwright/test';

import { makeCodeStory, makeEpic, makeItem, makeProject } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * Guard for ALF-250: a burst of Down clicks must walk the row DOWN and leave it there. The burst
 * used to sync as one swap per click, and each swap's response (and realtime echo) carried an
 * intermediate rank that landed on top of the newer local order — the row jumped back up the
 * list and slid down again, and a click made mid-replay swapped against a stale neighbour. Now
 * the burst syncs as ONE write of every touched story's final rank.
 *
 * The moved row's index among the story rows is sampled once per animation frame across the
 * burst and its sync (a bespoke read — see the debug-animations skill — since the row is tracked
 * by its own node, not by position).
 */

const project = makeProject('Alfred', { id: 'p1', key: 'ALF' });
const epic = makeEpic('Firewall', { id: 'e1', project_id: 'p1', ref_number: 1, ref: 'ALF-1' });
const refs = ['ALF-3', 'ALF-4', 'ALF-5', 'ALF-6'];
const items = refs.map((_, index) =>
  makeItem(`story ${String(index)}`, { id: `i${String(index)}`, item_type: 'code' }),
);
const codeItems = refs.map((ref, index) =>
  makeCodeStory({
    item_id: `i${String(index)}`,
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: index + 3,
    ref,
    priority: index + 1,
  }),
);

/** Start recording, every frame, the index of ALF-3's row among the story rows. */
async function startIndexSampling(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples: number[] = [];
    Object.assign(globalThis, { __burstSamples: samples });
    const tick = () => {
      const rows = [...document.querySelectorAll('li:has(a[aria-label^="Open "])')];
      samples.push(rows.findIndex((row) => row.textContent.includes('ALF-3')));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test('a burst of Down clicks walks the row down, with no jump back up', async ({ page, seed }) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  let inFlight = 0;
  let synced = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/code/reorder')) inFlight += 1;
  });
  page.on('requestfinished', (request) => {
    if (request.url().includes('/api/code/reorder')) {
      inFlight -= 1;
      synced += 1;
    }
  });
  await page.goto('/code/backlog');
  const rows = page.locator('li:has(a[aria-label^="Open "])');
  await expect(rows.first()).toContainText('ALF-3');

  await startIndexSampling(page);
  // Three clicks inside one debounce window — one burst. Dispatched in-page so they can't drift
  // past it; the short gap lets React re-render between clicks, so each swaps with the LIVE
  // neighbour below, exactly as fast real clicks do.
  await page.getByRole('button', { name: 'Move ALF-3 down' }).evaluate(async (button) => {
    for (let click = 0; click < 3; click += 1) {
      (button as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  });

  // Let every burst sync; its reconcile renders as the response lands.
  await expect.poll(() => synced > 0 && inFlight === 0).toBe(true);
  await expect(rows.last()).toContainText('ALF-3');
  const samples = await page.evaluate(
    () => (globalThis as unknown as { __burstSamples: number[] }).__burstSamples,
  );

  // The row only ever moves down, ending at the bottom.
  const backUp = samples.findIndex((index, at) => at > 0 && index < (samples[at - 1] ?? index));
  expect(backUp).toBe(-1);
  expect(samples.at(-1)).toBe(3);

  // And the server holds the same order: a reload lists ALF-3 last.
  await page.reload();
  await expect(rows.last()).toContainText('ALF-3');
  await expect(rows.first()).toContainText('ALF-4');
});
