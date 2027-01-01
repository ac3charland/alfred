import type { Page, Response } from '@playwright/test';

import { makeCodeStory, makeEpic, makeItem, makeProject } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * What the app reads, and when: a page load carries the open stories and no spec text; finished
 * stories arrive with the screen that shows them, and a spec with the ticket or epic opened.
 */

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const EPIC_ID = '22222222-2222-4222-8222-222222222222';
const OPEN_ID = '99999999-9999-4999-8999-999999999991';
const DONE_ID = '99999999-9999-4999-8999-999999999992';

const OPEN_MARKER = 'open-ticket-spec-marker';
const DONE_MARKER = 'finished-ticket-spec-marker';
const EPIC_MARKER = 'epic-spec-marker';
const DONE_TITLE = 'Retire the old importer';

const spec = (marker: string) => `<!doctype html><html><body><p>${marker}</p></body></html>`;

function board() {
  const project = makeProject('Alfred', {
    id: PROJECT_ID,
    key: 'ALF',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
  });
  const epic = makeEpic('Core', {
    id: EPIC_ID,
    project_id: PROJECT_ID,
    ref_number: 1,
    ref: 'ALF-1',
    spec_path: 'docs/specs/epics/ALF-1.html',
    spec_sha: 'epic-sha',
    spec_markdown: spec(EPIC_MARKER),
  });
  const story = (itemId: string, refNumber: number, marker: string) =>
    makeCodeStory({
      item_id: itemId,
      project_id: PROJECT_ID,
      epic_id: EPIC_ID,
      ref_number: refNumber,
      ref: `ALF-${String(refNumber)}`,
      factory_state: marker === DONE_MARKER ? 'done' : 'ready_for_dev',
      spec_path: `docs/specs/ALF-${String(refNumber)}.html`,
      spec_sha: `sha-${String(refNumber)}`,
      spec_markdown: spec(marker),
    });
  return {
    projects: [project],
    epics: [epic],
    items: [
      makeItem('Add the new importer', { id: OPEN_ID, item_type: 'code' }),
      makeItem(DONE_TITLE, { id: DONE_ID, item_type: 'code' }),
    ],
    codeItems: [story(OPEN_ID, 2, OPEN_MARKER), story(DONE_ID, 3, DONE_MARKER)],
  };
}

/** Every text body the app served the page, so a test can search all of it. */
function recordBodies(page: Page): () => Promise<string> {
  const bodies: Promise<string>[] = [];
  page.on('response', (response: Response) => {
    const type = response.headers()['content-type'] ?? '';
    if (/html|json|x-component/.test(type)) bodies.push(response.text().catch(() => ''));
  });
  return async () => {
    const texts = await Promise.all(bodies);
    return texts.join('\n');
  };
}

/** A promise, and the call that settles it. */
function gate(): { held: Promise<void>; release: () => void } {
  let settle: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return {
    held,
    release: () => {
      settle?.();
    },
  };
}

/** Hold the finished-story read until the test releases it. */
async function holdHistory(page: Page): Promise<() => void> {
  const { held, release } = gate();
  await page.route('**/api/code?scope=finished*', async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

test('spec text arrives only with the ticket or epic that is opened', async ({ page, seed }) => {
  await seed(board());
  const served = recordBodies(page);

  await page.goto(`/code/${PROJECT_ID}`);
  const done = page.getByRole('region', { name: 'Done' });
  await expect(done.getByText(DONE_TITLE)).toBeVisible();
  const atLoad = await served();
  expect(atLoad).toContain(DONE_TITLE);
  for (const marker of [OPEN_MARKER, DONE_MARKER, EPIC_MARKER]) {
    expect(atLoad).not.toContain(marker);
  }

  await page.getByText(DONE_TITLE).click();
  await expect(page.frameLocator('[data-testid="spec-html"]').getByText(DONE_MARKER)).toBeVisible();
  expect(await served()).not.toContain(OPEN_MARKER);
  await page.keyboard.press('Escape');

  await page.getByText('Add the new importer').click();
  await expect(page.frameLocator('[data-testid="spec-html"]').getByText(OPEN_MARKER)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await served()).not.toContain(EPIC_MARKER);

  await page.getByRole('button', { name: /epic actions/i }).click();
  await page.getByRole('menuitem', { name: /view spec/i }).click();
  await expect(page.frameLocator('[data-testid="spec-html"]').getByText(EPIC_MARKER)).toBeVisible();
});

test('a page load carries no finished story, and the board holds its place until they land', async ({
  page,
  seed,
}) => {
  await seed(board());
  const release = await holdHistory(page);
  const served = recordBodies(page);

  await page.goto(`/code/${PROJECT_ID}`);
  await expect(page.getByText('Add the new importer')).toBeVisible();
  const done = page.getByRole('region', { name: 'Done' });
  await expect(done.getByTestId('skeleton').first()).toBeVisible();
  await expect(done.getByText('No stories')).toHaveCount(0);
  expect(await served()).not.toContain(DONE_TITLE);

  release();

  await expect(done.getByText(DONE_TITLE)).toBeVisible();
  await expect(done.getByTestId('skeleton')).toHaveCount(0);
});

test('a deep link to a finished story opens once the history lands', async ({ page, seed }) => {
  await seed(board());
  const release = await holdHistory(page);

  await page.goto(`/code/${PROJECT_ID}?story=ALF-3`);
  await expect(page.getByText('Add the new importer')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  release();

  await expect(page.getByRole('dialog')).toContainText(DONE_TITLE);
});
