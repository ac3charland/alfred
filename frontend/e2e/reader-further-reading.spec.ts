import type { APIRequestContext, Page } from '@playwright/test';

import {
  FURTHER_READING_FIXTURE,
  MOCK_URL,
  makeReaderOverview,
  makeReaderPost,
  makeReaderPublication,
} from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * A post's Further reading, end to end: expand the row, tick links, send them, and see them
 * marked — through the real route on the Next server, the stand-in Instapaper in the mock process
 * (its `folders/list` answers one "To Reader" folder, id 77) and the mock's append RPC.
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

/** The saves the stand-in Instapaper recorded, as the forms it was sent. */
async function savedForms(request: APIRequestContext): Promise<Record<string, string>[]> {
  const response = await request.get(`${MOCK_URL}/__mock__/state`);
  const state = (await response.json()) as {
    instapaperRequests: { params: Record<string, string> }[];
  };
  return state.instapaperRequests.map((sent) => sent.params);
}

function row(page: Page) {
  return page.getByTestId('reader-row').filter({ hasText: TITLE });
}

test.describe('sending Further reading', () => {
  test('ticks two links, sends them to the Reader, and shows them marked after a reload', async ({
    page,
    seed,
    request,
  }) => {
    await seed({ readerPublications: [PUBLICATION], readerPosts: [seededPost()] });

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
    // Each saved by URL into the To Reader folder, with the summariser's title and note.
    expect(await savedForms(request)).toEqual([
      {
        url: PAPER,
        title: 'The sim-to-real gap in dexterous manipulation',
        description: 'The paper behind the lead item — per-task numbers for the folding benchmark.',
        folder_id: '77',
      },
      {
        url: NOTES,
        title: 'FoldBench v2 release notes',
        description: 'The eval itself; skim it for the task list.',
        folder_id: '77',
      },
    ]);
    await expect(
      section.getByRole('link', { name: 'Open The sim-to-real gap in dexterous manipulation' }),
    ).toHaveAttribute('href', PAPER ?? '');

    // The marks were written, not just drawn.
    await page.reload();
    await row(page).getByRole('button', { name: 'Overview' }).click();
    await expect(row(page).getByTestId('further-reading').getByText('In Reader')).toHaveCount(2);
  });

  test('Send to Instapaper saves to Unread, with no folder', async ({ page, seed, request }) => {
    await seed({ readerPublications: [PUBLICATION], readerPosts: [seededPost()] });

    await page.goto('/reader');
    await row(page).getByRole('button', { name: 'Overview' }).click();
    const section = row(page).getByTestId('further-reading');
    await section.getByRole('checkbox', { name: /Why most robotics/ }).click();
    await section.getByRole('button', { name: 'Send to Instapaper' }).click();

    await expect(section.getByText('In Instapaper')).toHaveCount(1);
    const forms = await savedForms(request);
    expect(forms).toHaveLength(1);
    expect(forms[0]).not.toHaveProperty('folder_id');
  });
});
