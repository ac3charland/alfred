import type { APIRequestContext, Locator, Page } from '@playwright/test';

import type { ProjectDoc } from '@/lib/types';

import {
  MOCK_URL,
  makeCodeStory,
  makeEpic,
  makeItem,
  makeProject,
  makeProjectDoc,
} from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * Specs & spikes, end to end: the real routes over the mock backend. What the webhook and the
 * Reader's tick write is stood in for by patching the mock's row, then returning to the tab.
 */

const PROJECT = makeProject('alfred', { id: '11111111-1111-4111-8111-111111111111' });
const EPIC = makeEpic('Code module', {
  id: '22222222-2222-4222-8222-222222222222',
  project_id: PROJECT.id,
});
const SPEC_ITEM = '33333333-3333-4333-8333-333333333333';
const SPIKE_ITEM = '44444444-4444-4444-8444-444444444444';
const SPEC_DOC = '55555555-5555-4555-8555-555555555555';
const SPIKE_DOC = '66666666-6666-4666-8666-666666666666';
const PR = 'https://github.com/ac3charland/alfred/pull/506';
const SPEC_TITLE = 'Make the epic picker mobile-friendly';
const SPIKE_TITLE = 'Consolidate the cron triggers';

const html = (text: string) => `<!doctype html><html><body><h1>${text}</h1></body></html>`;

function seedState({
  spec = {},
  specStory = {},
}: { spec?: Partial<ProjectDoc>; specStory?: Parameters<typeof makeCodeStory>[0] } = {}) {
  const story = { project_id: PROJECT.id, epic_id: EPIC.id };
  return {
    projects: [PROJECT],
    epics: [EPIC],
    items: [
      makeItem(SPEC_TITLE, { id: SPEC_ITEM, item_type: 'code' }),
      makeItem(`Spike: ${SPIKE_TITLE}`, { id: SPIKE_ITEM, item_type: 'code' }),
    ],
    codeItems: [
      makeCodeStory({
        ...story,
        item_id: SPEC_ITEM,
        ref: 'ALF-374',
        ref_number: 374,
        factory_state: 'ready_for_dev',
        spec_path: 'docs/specs/ALF-374.html',
        spec_markdown: html('The approved spec'),
        ...specStory,
      }),
      makeCodeStory({
        ...story,
        item_id: SPIKE_ITEM,
        ref: 'ALF-351',
        ref_number: 351,
        factory_state: 'done',
        spec_path: 'docs/spikes/ALF-351.html',
        spec_markdown: html('The findings'),
      }),
    ],
    projectDocs: [
      makeProjectDoc({
        id: SPEC_DOC,
        project_id: PROJECT.id,
        item_id: SPEC_ITEM,
        kind: 'spec',
        path: 'docs/specs/ALF-374.html',
        gist: 'It opens a list that fits the screen.',
        ...spec,
      }),
      makeProjectDoc({
        id: SPIKE_DOC,
        project_id: PROJECT.id,
        item_id: SPIKE_ITEM,
        path: 'docs/spikes/ALF-351.html',
        session_id: 'session_01Spike',
        summary_state: 'done',
        gist: 'One trigger can replace all five.',
        action_items: [
          { title: 'Spike: can a Worker call itself?', notes: 'Probe a self binding.' },
          { title: 'Move the cron jobs behind one dispatcher', notes: 'Only if it passes.' },
        ],
      }),
    ],
  };
}

const IN_REVIEW: Partial<ProjectDoc> = {
  state: 'in_review',
  pr_url: PR,
  body: html('The draft'),
};

const row = (page: Page, title: string): Locator =>
  page.getByTestId('doc-row').filter({ hasText: title });
const nav = (page: Page): Locator => page.getByRole('navigation', { name: 'Reader' });

/** Land a change on the spec's row as the webhook would, then bring the tab back. */
async function land(page: Page, request: APIRequestContext, patch: Partial<ProjectDoc>) {
  const response = await request.patch(`${MOCK_URL}/rest/v1/project_docs?id=eq.${SPEC_DOC}`, {
    data: patch,
  });
  expect(response.ok()).toBeTruthy();
  const reread = page.waitForResponse((answer) => answer.url().endsWith('/api/reader/docs'));
  await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')));
  await reread;
}

/** Record what `window.open` is asked for, and open nothing. */
async function stubOpen(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(globalThis, { openedUrls: opened });
    globalThis.open = (url) => {
      opened.push(String(url));
      return null;
    };
  });
  return () => page.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls);
}

test('a spec in review is read without being marked, and follows its PR to Implement', async ({
  page,
  request,
  seed,
}) => {
  await seed(seedState({ spec: IN_REVIEW }));
  await page.goto('/reader/docs');

  const spec = row(page, SPEC_TITLE);
  await expect(page.getByRole('heading', { name: 'Specs · 1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Spikes · 1' })).toBeVisible();
  await expect(nav(page).getByLabel('2 unread')).toBeVisible();
  await expect(spec.getByText('In review')).toBeVisible();
  await expect(spec.getByRole('link', { name: 'Review PR' })).toHaveAttribute('href', PR);
  await expect(spec.getByRole('link', { name: 'Review PR' })).toHaveAttribute('target', '_blank');

  // The draft under review, not the text the story last had approved.
  await spec.getByRole('button', { name: SPEC_TITLE }).click();
  const viewer = page.getByRole('dialog', { name: SPEC_TITLE });
  const frame = viewer.frameLocator('iframe');
  await expect(frame.getByRole('heading', { name: 'The draft' })).toBeVisible();

  // New commits while it is open: coming back to the tab loads them.
  await land(page, request, {
    body: html('The revision'),
    sha: 'sha-2',
    updated_since_seen: true,
  });
  await expect(frame.getByRole('heading', { name: 'The revision' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Close document' }).click();
  await expect(spec.getByText('Updated')).toBeHidden();
  await expect(nav(page).getByLabel('2 unread')).toBeVisible();

  await land(page, request, { state: 'merged', body: null });
  await expect(spec.getByRole('button', { name: 'Implement' })).toBeVisible();
  await expect(spec.getByRole('link', { name: 'Review PR' })).toBeHidden();
  await expect(spec.getByText('In review')).toBeHidden();
});

test('Mark read moves a document to the Read tab for good, and Mark unread moves it back', async ({
  page,
  seed,
}) => {
  await seed(seedState());
  await page.goto('/reader/docs');

  await row(page, SPIKE_TITLE).getByRole('button', { name: 'Read', exact: true }).click();
  const saved = page.waitForResponse((answer) => answer.request().method() === 'PATCH');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark read' }).click();
  await saved;
  await expect(row(page, SPIKE_TITLE)).toBeHidden();
  await expect(nav(page).getByLabel('1 unread')).toBeVisible();

  await page.reload();
  await expect(row(page, SPEC_TITLE)).toBeVisible();
  await expect(row(page, SPIKE_TITLE)).toBeHidden();
  const show = page.getByRole('group', { name: 'Show' });
  await expect(async () => {
    await show.getByRole('button', { name: 'Read', exact: true }).click();
    await expect(row(page, SPIKE_TITLE)).toBeVisible({ timeout: 1000 });
  }).toPass();

  await row(page, SPIKE_TITLE).getByRole('button', { name: 'Mark unread' }).click();
  await expect(row(page, SPIKE_TITLE)).toBeHidden();
  await show.getByRole('button', { name: 'Unread' }).click();
  await expect(row(page, SPIKE_TITLE)).toBeVisible();
});

test('Implement opens the session, moves the story, and clears the spec', async ({
  page,
  seed,
}) => {
  const opened = await stubOpen(page);
  await seed(seedState());
  await page.goto('/reader/docs');

  await row(page, SPEC_TITLE).getByRole('button', { name: 'Implement' }).click();

  await expect.poll(opened).toHaveLength(1);
  const [url] = await opened();
  expect(url).toContain('https://claude.ai/code');
  await expect(row(page, SPEC_TITLE)).toBeHidden();
  await page
    .getByRole('group', { name: 'Show' })
    .getByRole('button', { name: 'Read' })
    .last()
    .click();
  await expect(row(page, SPEC_TITLE).getByText('In Development')).toBeVisible();
});

test('launching the implementation from the board clears the spec too', async ({ page, seed }) => {
  const opened = await stubOpen(page);
  await seed(seedState());
  await page.goto(`/code/${PROJECT.id}`);
  await page.getByRole('button', { name: 'Implement in Claude Code' }).click();
  await expect.poll(opened).toHaveLength(1);

  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/reader/docs');
  });
  await expect(row(page, SPIKE_TITLE)).toBeVisible();
  await expect(row(page, SPEC_TITLE)).toBeHidden();
});

test('ticked action items land in the Inbox once, and stay sent', async ({
  page,
  request,
  seed,
}) => {
  await seed(seedState());
  await page.goto('/reader/docs');
  const spike = row(page, SPIKE_TITLE);
  await spike.getByRole('button', { name: 'Action items · 2' }).click();
  await spike.getByRole('checkbox', { name: /call itself/ }).click();
  await spike.getByRole('button', { name: 'Add 1 to Inbox' }).click();
  await expect(spike.getByText('Sent', { exact: true })).toBeVisible();
  await expect(spike.getByRole('checkbox')).toHaveCount(1);

  const stored = await request.get(`${MOCK_URL}/__mock__/state`);
  const state = (await stored.json()) as {
    items: { title: string }[];
  };
  expect(state.items.filter(({ title }) => title.includes('call itself'))).toEqual([
    expect.objectContaining({
      title: 'Spike: can a Worker call itself?',
      item_type: 'code',
      intended_project_id: PROJECT.id,
      source_url: 'https://github.com/ac3charland/alfred/blob/main/docs/spikes/ALF-351.html',
      notes: `Probe a self binding.\n\nFrom the findings: “${SPIKE_TITLE}” — ALF-351`,
    }),
  ]);

  await page.getByRole('link', { name: 'Added to Inbox' }).click();
  await expect(page.getByText('Spike: can a Worker call itself?')).toBeVisible();

  await page.goto('/reader/docs');
  await expect(async () => {
    await spike.getByRole('button', { name: 'Action items · 2' }).click({ timeout: 1000 });
  }).toPass();
  await expect(spike.getByText('Sent', { exact: true })).toBeVisible();
});

test('a row links to its session and its ticket, and captures an Inbox item', async ({
  page,
  seed,
}) => {
  await seed(seedState());
  await page.goto('/reader/docs');
  const spike = row(page, SPIKE_TITLE);
  await expect(spike.getByRole('link', { name: 'Spike session' })).toHaveAttribute(
    'href',
    'https://claude.ai/code/session_01Spike',
  );

  await spike.getByRole('button', { name: 'Add to Inbox' }).click();
  const create = page.waitForRequest(
    (call) => call.method() === 'POST' && call.url().endsWith('/api/items'),
  );
  await spike.getByRole('textbox', { name: 'New Inbox item' }).fill('Ask about the budget');
  await spike.getByRole('textbox', { name: 'New Inbox item' }).press('Enter');
  const link = 'https://github.com/ac3charland/alfred/blob/main/docs/spikes/ALF-351.html';
  const sent = await create;
  expect(sent.postDataJSON()).toMatchObject({
    title: 'Ask about the budget',
    source_url: link,
    notes: `From the Reader: “${SPIKE_TITLE}” — ALF-351\n${link}`,
  });

  await spike.getByRole('link', { name: 'ALF-351' }).click();
  await expect(page.getByRole('dialog')).toContainText('ALF-351');
});

test('a document with no text yet says so, and can still be marked read', async ({
  page,
  seed,
}) => {
  await seed(seedState({ specStory: { spec_markdown: null } }));
  await page.goto('/reader/docs');
  await row(page, SPEC_TITLE).getByRole('button', { name: 'Read', exact: true }).click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.getByText('Couldn’t load this document')).toBeVisible();
  await expect(viewer.getByRole('link', { name: 'Open on GitHub' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Mark read' }).click();
  await expect(row(page, SPEC_TITLE)).toBeHidden();
});

test('⌘K reaches Specs & spikes', async ({ page, seed }) => {
  await seed(seedState());
  await page.goto('/');
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('listbox')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.type('spikes');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/reader\/docs$/);
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('nothing scrolls sideways, and the viewer’s buttons sit at the bottom', async ({
    page,
    seed,
  }) => {
    await seed(seedState({ spec: IN_REVIEW }));
    await page.goto('/reader/docs');
    await row(page, SPIKE_TITLE).getByRole('button', { name: 'Action items · 2' }).click();
    // Edges rather than the document's scroll width: a pane that scrolls hides its own overflow.
    const rightmost = () =>
      page.evaluate(() => {
        const nodes = document.querySelectorAll('main *, [role="dialog"], [role="dialog"] *');
        return Math.max(...Array.from(nodes, (node) => node.getBoundingClientRect().right));
      });
    expect(await rightmost()).toBeLessThanOrEqual(390);

    await row(page, SPEC_TITLE).getByRole('button', { name: 'Read', exact: true }).click();
    const viewer = page.getByRole('dialog');
    const mark = viewer.getByRole('button', { name: 'Mark read' });
    await expect(mark).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'Review PR' })).toBeVisible();
    const box = await mark.boundingBox();
    expect(box?.y).toBeGreaterThan(844 - 80);
    expect(await rightmost()).toBeLessThanOrEqual(390);
  });
});
