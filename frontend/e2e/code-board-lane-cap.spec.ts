import type { Page } from '@playwright/test';

import { makeCodeStory, makeEpic, makeItem, makeProject } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * The swimlane cap on a touch screen (ALF-391): an unfinished lane shows its 3 highest-priority
 * cards, plus any blocked one, behind a "Show N more" / "Show less" control. The cap is pure CSS
 * (`touch:hidden`), which jsdom never applies, so this is the suite that proves what is visible.
 */

const PROJECT = makeProject('Alfred', { id: 'p1', key: 'ALF' });
const EPIC = makeEpic('Communication Firewall', {
  id: 'e1',
  project_id: 'p1',
  ref_number: 1,
  ref: 'ALF-1',
});

// Seeded out of priority order, so "the first three seeded" can't pass for "the top three".
// The blocked story ranks last and still belongs to the Ready for Dev lane.
const STORIES = [
  { title: 'Fifth priority', priority: 5 },
  { title: 'Second priority', priority: 2 },
  { title: 'Fourth priority', priority: 4 },
  { title: 'First priority', priority: 1 },
  { title: 'Third priority', priority: 3 },
  { title: 'Blocked, ranked last', priority: 6, blocked: true },
].map((story, index) => ({ ...story, id: `i${String(index)}`, number: index + 2 }));

const SEED = {
  projects: [PROJECT],
  epics: [EPIC],
  items: STORIES.map(({ id, title }) => makeItem(title, { id, item_type: 'code' })),
  codeItems: STORIES.map(({ id, number, priority, blocked }) =>
    makeCodeStory({
      item_id: id,
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: number,
      ref: `ALF-${String(number)}`,
      priority,
      factory_state: blocked === true ? 'blocked' : 'ready_for_dev',
      blocked_from: blocked === true ? 'ready_for_dev' : null,
    }),
  ),
};

const lane = (page: Page) => page.getByRole('region', { name: 'Ready for Dev' });

/** The titles of the cards a person can actually see in the lane, top to bottom. */
async function visibleTitles(page: Page): Promise<string[]> {
  const titles: string[] = [];
  for (const card of await lane(page)
    .getByRole('button', { name: /^open /i })
    .all()) {
    if (!(await card.isVisible())) continue;
    const text = await card.textContent();
    titles.push(STORIES.find((story) => text?.includes(story.title))?.title ?? '');
  }
  return titles;
}

const CAPPED = ['First priority', 'Second priority', 'Third priority', 'Blocked, ranked last'];
const ALL = [
  'First priority',
  'Second priority',
  'Third priority',
  'Fourth priority',
  'Fifth priority',
  'Blocked, ranked last',
];

for (const [device, viewport] of [
  ['a phone', { width: 390, height: 844 }],
  // Wider than `md`: the cap follows the finger, not the width.
  ['a phone held sideways', { width: 844, height: 390 }],
] as const) {
  test.describe(`on ${device}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('caps the lane at its top 3, then expands and folds', async ({ page, seed }) => {
      await seed(SEED);
      await page.goto('/code/p1');

      await expect(lane(page).getByText('First priority')).toBeVisible();
      await expect(lane(page).getByText('Fourth priority')).toBeHidden();
      expect(await visibleTitles(page)).toEqual(CAPPED);

      const expand = lane(page).getByRole('button', { name: 'Show 2 more' });
      const box = await expand.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await expand.tap();

      await expect(lane(page).getByText('Fifth priority')).toBeVisible();
      expect(await visibleTitles(page)).toEqual(ALL);

      await lane(page).getByRole('button', { name: 'Show less' }).tap();
      await expect(lane(page).getByText('Fourth priority')).toBeHidden();
      expect(await visibleTitles(page)).toEqual(CAPPED);
    });
  });
}

test('shows every card and no control on a desktop', async ({ page, seed }) => {
  await seed(SEED);
  await page.goto('/code/p1');

  await expect(lane(page).getByText('Fifth priority')).toBeVisible();
  expect(await visibleTitles(page)).toEqual(ALL);
  await expect(lane(page).getByRole('button', { name: /show/i })).toBeHidden();
});
