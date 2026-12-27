import type { APIRequestContext, Page } from '@playwright/test';

import {
  MOCK_URL,
  makeFurtherReading,
  makeReaderOverview,
  makeReaderPost,
  makeReaderPublication,
} from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * A post's further reading, end to end: the ticks in the browser, the route on the Next server
 * reading the post's list and saving each link into the stand-in Instapaper's "To Reader" folder,
 * and the marks written back. Instapaper is reached from the Next server, where `page.route()`
 * can't go, so the mock process answers it and records what it was sent.
 */

const PUBLICATION = makeReaderPublication('Import AI', {
  id: '99999999-9999-4999-8999-999999999998',
});

const POST_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const TITLE = 'Import AI 412: three new evals, and a robot that folds';
const PIECES = makeFurtherReading();

function piece(index: number) {
  const found = PIECES[index];
  if (found === undefined) throw new Error(`the fixture holds no piece ${String(index)}`);
  return found;
}

const GAP = piece(0);
const TRANSFER = piece(1);
const FOLDBENCH = piece(2);

function seededPost() {
  return makeReaderPost(PUBLICATION.id, {
    id: POST_ID,
    title: TITLE,
    author: 'Import AI',
    summary_state: 'done',
    gist: 'Roundup issue. The one new item is a robotics dexterity eval.',
    overview: makeReaderOverview({ further_reading: PIECES }),
    received_at: '2026-09-16T12:00:00.000Z',
  });
}

interface MockState {
  instapaperRequests: { path: string; params: Record<string, string> }[];
  readerPosts: { id: string; further_sent_reader: string[]; further_sent_instapaper: string[] }[];
}

async function mockState(request: APIRequestContext): Promise<MockState> {
  const response = await request.get(`${MOCK_URL}/__mock__/state`);
  return (await response.json()) as MockState;
}

/** Open the post's overview and answer its Further reading section. */
async function openFurtherReading(page: Page) {
  const row = page.getByTestId('reader-row').filter({ hasText: TITLE });
  await row.getByRole('button', { name: 'Overview' }).click();
  return row
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Further reading' }) });
}

test('ticked links go to the Reader’s folder and stay marked across a reload', async ({
  page,
  seed,
  request,
}) => {
  await seed({ readerPublications: [PUBLICATION], readerPosts: [seededPost()] });
  await page.goto('/reader');
  const section = await openFurtherReading(page);

  await section.getByRole('checkbox', { name: GAP.title }).click();
  await section.getByRole('checkbox', { name: FOLDBENCH.title }).click();
  await section.getByRole('button', { name: 'Send to Reader' }).click();

  await expect(section.getByText('In Reader')).toHaveCount(2);
  await expect(section.getByRole('checkbox')).toHaveCount(2);
  await expect(section.getByRole('group', { name: 'Selected links' })).toHaveCount(0);

  const { instapaperRequests, readerPosts } = await mockState(request);
  expect(instapaperRequests.map((sent) => sent.path)).toEqual([
    '/api/1.1/folders/list',
    '/api/1/bookmarks/add',
    '/api/1/bookmarks/add',
  ]);
  expect(instapaperRequests[1]?.params).toEqual({
    url: GAP.url,
    title: GAP.title,
    description: GAP.note,
    folder_id: '77',
  });
  expect(instapaperRequests[2]?.params['url']).toBe(FOLDBENCH.url);
  expect(readerPosts.find((post) => post.id === POST_ID)).toMatchObject({
    further_sent_reader: [GAP.url, FOLDBENCH.url],
    further_sent_instapaper: [],
  });

  await page.reload();
  const reloaded = await openFurtherReading(page);
  await expect(reloaded.getByText('In Reader')).toHaveCount(2);
  await expect(reloaded.getByRole('checkbox', { name: TRANSFER.title })).toBeVisible();
});
