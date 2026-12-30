import type { APIRequestContext, Page } from '@playwright/test';

import { MOCK_URL, makeItem } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * Article rows, end to end: a captured link arrives as an article, and Dispatch saves it into the
 * owner's Instapaper folder "To Reader" and takes the row out of the Inbox. Proven across the whole
 * stack because the claim spans it: the capture box, the store, the route that calls Instapaper
 * from the Next server (the mock process stands in and records each call), and the delete that only
 * a confirmed save may trigger.
 */

const LINK = 'https://worksinprogress.example/issue/why-ferries-are-late';

interface MockState {
  items: { title: string; item_type: string }[];
  instapaperRequests: { path: string; params: Record<string, string> }[];
}

/** The items still in the database. */
async function storedItems(request: APIRequestContext): Promise<MockState['items']> {
  const { items } = await mockState(request);
  return items;
}

async function mockState(request: APIRequestContext): Promise<MockState> {
  const response = await request.get(`${MOCK_URL}/__mock__/state`);
  return (await response.json()) as MockState;
}

/** The Inbox row for a title. */
function inboxRow(page: Page, title: string) {
  return page.getByRole('listitem').filter({ hasText: title });
}

/** Dispatch a row from its own menu. */
async function dispatch(page: Page, title: string): Promise<void> {
  await inboxRow(page, title).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Dispatch' }).click();
}

test('a captured link arrives as an article, and Dispatch saves it for the Reader', async ({
  page,
  request,
  seed,
}) => {
  await seed({ items: [] });
  await page.goto('/?view=inbox');

  const box = page.getByRole('combobox', { name: 'Capture box' });
  await box.fill(LINK);
  await box.press('Enter');

  const row = inboxRow(page, LINK);
  await expect(row.getByRole('img', { name: 'Article' })).toBeVisible();
  await expect(row.getByRole('img', { name: 'Ready to dispatch' })).toBeVisible();
  await expect(row.getByRole('img', { name: 'Not yet classified' })).toHaveCount(0);
  await expect
    .poll(() => storedItems(request))
    .toEqual([expect.objectContaining({ title: LINK, item_type: 'article' })]);

  await dispatch(page, LINK);

  await expect(
    page.getByRole('link', { name: 'Sent 1 article to Reader — it lands within a few minutes' }),
  ).toHaveAttribute('href', '/reader');
  await expect(row).toHaveCount(0);

  const { items, instapaperRequests } = await mockState(request);
  expect(items).toHaveLength(0);
  expect(instapaperRequests.map(({ path, params }) => ({ path, params }))).toEqual([
    { path: '/api/1.1/folders/list', params: {} },
    { path: '/api/1/bookmarks/add', params: { url: LINK, folder_id: '7700001' } },
  ]);
});

test('a row classified as Article by hand sends its link, with the words as the note', async ({
  page,
  request,
  seed,
}) => {
  const title = `Read this on ferries ${LINK}`;
  await seed({ items: [makeItem(title, { notes: 'Mentioned at dinner.' })] });
  await page.goto('/?view=inbox');

  await inboxRow(page, title).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Classify as…' }).hover();
  await page.getByRole('menuitem', { name: 'Article' }).click();
  await expect(inboxRow(page, title).getByRole('img', { name: 'Article' })).toBeVisible();
  await dispatch(page, title);

  await expect(inboxRow(page, title)).toHaveCount(0);
  await expect.poll(() => storedItems(request)).toEqual([]);
  const { instapaperRequests } = await mockState(request);
  expect(instapaperRequests.at(-1)?.params).toEqual({
    url: LINK,
    description: 'Read this on ferries\n\nMentioned at dinner.',
    folder_id: '7700001',
  });
});

test('a refused link stays in the Inbox, and the toast says why', async ({
  page,
  request,
  seed,
}) => {
  await seed({ items: [makeItem(LINK, { item_type: 'article' })], instapaperErrorCode: 1221 });
  await page.goto('/?view=inbox');

  await dispatch(page, LINK);

  await expect(page.getByText(/^1 of 1 couldn't be dispatched — .+/)).toBeVisible();
  await expect(inboxRow(page, LINK)).toBeVisible();
  expect(await storedItems(request)).toHaveLength(1);
});

test('with no To Reader folder, nothing is saved and the row stays', async ({
  page,
  request,
  seed,
}) => {
  await seed({ items: [makeItem(LINK, { item_type: 'article' })], instapaperFolders: [] });
  await page.goto('/?view=inbox');

  await dispatch(page, LINK);

  await expect(page.getByText(/there is no “To Reader” folder in Instapaper/)).toBeVisible();
  await expect(inboxRow(page, LINK)).toBeVisible();
  const { items, instapaperRequests } = await mockState(request);
  expect(items).toHaveLength(1);
  expect(instapaperRequests.map((call) => call.path)).toEqual(['/api/1.1/folders/list']);
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test('a long unbroken link never pushes the page sideways', async ({ page, seed }) => {
    const long = `https://example.com/${'a-very-long-slug'.repeat(12)}`;
    await seed({ items: [makeItem(long, { item_type: 'article' })] });
    await page.goto('/?view=inbox');

    /** How far the page's content runs past the viewport. */
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    const title = page.getByText(long, { exact: true });

    // Ordinarily the link wraps inside the row, so all of it can be read.
    await expect(title).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    const wrapped = await title.boundingBox();
    expect(wrapped?.height).toBeGreaterThan(40);
    expect((wrapped?.x ?? 0) + (wrapped?.width ?? 0)).toBeLessThanOrEqual(375);
    await expect(page.getByRole('button', { name: 'More actions' })).toBeInViewport({ ratio: 1 });

    // In select mode it is cut instead: two lines on touch, where the title is what you choose by.
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await expect(page.getByRole('button', { name: `Select "${long}"` })).toBeInViewport({
      ratio: 1,
    });
    expect(await overflow()).toBeLessThanOrEqual(0);
    const cut = await title.boundingBox();
    expect(cut?.height).toBeLessThanOrEqual(40);
  });
});
