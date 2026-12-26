import type { Page, Route } from '@playwright/test';

import { makeCommAccount, makeCommMessage, makeItem } from './support/constants';
import { expect, test } from './support/fixtures';
import { installRealtimeStub, pushRowUpdate, waitForRealtimeJoin } from './support/realtime';

/**
 * ALF-297 — a tab running an old deployment reloads when you come back to it, before its old code
 * renders anything new. The server's answer is faked, the way a deploy would change it; the page,
 * the gate and the reload are the real build.
 */

const PERSONAL = makeCommAccount('personal', { id: '11111111-1111-4111-8111-111111111111' });
const MESSAGE = makeCommMessage(PERSONAL.id, {
  id: '22222222-2222-4222-8222-222222222222',
  tier: 'today',
  judged_by: 'model',
  sender_name: 'Dana W.',
  subject: 'Lunch Thursday?',
});
const CAPTURE = makeItem('Call the dentist', { id: '33333333-3333-4333-8333-333333333333' });

/** Mark this page load, so a reload shows as the mark having gone. */
async function markLoad(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.dataset['load'] = 'old';
  });
}

const oldLoad = (page: Page) => page.locator('html[data-load="old"]');

async function returnToTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** The body the server answers with once a newer deployment is live. */
const NEXT_DEPLOYMENT = { json: { deploymentId: 'dpl_next' } };

/** Wait until the page listens for the tab returning: one return makes it run a real check. */
async function waitUntilWatching(page: Page): Promise<void> {
  await expect(async () => {
    const check = page.waitForResponse('**/api/deployment', { timeout: 1000 });
    await returnToTab(page);
    await check;
  }).toPass({ timeout: 10_000 });
}

test('the server names the deployment it was built as, session or not', async ({ page }) => {
  await page.context().clearCookies();
  const response = await page.request.get('/api/deployment');
  expect(await response.json()).toEqual({ deploymentId: 'dpl_e2e' });
});

test('a return to a new deployment reloads before the old code renders new data', async ({
  page,
  seed,
}) => {
  await seed({ commAccounts: [PERSONAL], commMessages: [] });
  await page.goto('/comms');
  await waitUntilWatching(page);
  await markLoad(page);

  await seed({ commAccounts: [PERSONAL], commMessages: [MESSAGE] });
  const checks: Route[] = [];
  await page.route('**/api/deployment', (route) => {
    checks.push(route);
  });
  const read = page.waitForResponse((response) => response.url().includes('/api/comms/snapshot'));
  await returnToTab(page);
  // The new data is already in the browser while the check is still out.
  const snapshot = await read;
  await snapshot.finished();
  await page.waitForTimeout(300);
  await expect(oldLoad(page)).toBeAttached();
  await expect(page.getByText('Lunch Thursday?')).toHaveCount(0);

  for (const check of checks) await check.fulfill(NEXT_DEPLOYMENT);
  await expect(oldLoad(page)).not.toBeAttached();
  await expect(page.getByText('Lunch Thursday?').first()).toBeVisible();
});

test('a return to the same deployment lands the new data with no reload', async ({
  page,
  seed,
}) => {
  await seed({ commAccounts: [PERSONAL], commMessages: [] });
  await page.goto('/comms');
  await waitUntilWatching(page);
  await markLoad(page);

  await seed({ commAccounts: [PERSONAL], commMessages: [MESSAGE] });
  await returnToTab(page);
  await expect(page.getByText('Lunch Thursday?').first()).toBeVisible();
  await expect(oldLoad(page)).toBeAttached();
});

test('a draft holds the reload, and submitting it saves it first', async ({ page, seed }) => {
  await seed({ items: [CAPTURE] });
  await installRealtimeStub(page);
  await page.goto('/?view=inbox');
  await waitUntilWatching(page);
  await waitForRealtimeJoin(page, 'items');
  await markLoad(page);

  const box = page.getByLabel('Capture box');
  await box.fill('buy oat milk');
  await page.route('**/api/deployment', (route) => route.fulfill(NEXT_DEPLOYMENT));
  await returnToTab(page);
  await expect(page.getByText(/will reload once you finish this draft/)).toBeVisible();

  // Longer than the quiet period, so only the draft is holding the page.
  await pushRowUpdate(page, 'items', {
    ...CAPTURE,
    item_type: 'task',
    priority: 'high',
    classified_at: '2026-09-03T09:00:00Z',
    classified_provider: 'anthropic',
    classified_model: 'claude-haiku-4-5',
    classified_prompt_version: 1,
    classified_guess: { item_type: 'task', priority: 'high' },
  });
  await page.waitForTimeout(1500);
  await expect(oldLoad(page)).toBeAttached();
  await expect(box).toHaveValue('buy oat milk');
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: 'Call the dentist' })
      .getByRole('img', { name: 'Not yet classified' }),
  ).toBeVisible();

  await box.press('Enter');
  await expect(oldLoad(page)).not.toBeAttached();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'buy oat milk' }).first(),
  ).toBeVisible();
});
