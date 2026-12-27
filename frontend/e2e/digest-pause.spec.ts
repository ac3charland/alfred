import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';

/**
 * Pausing the morning digest from the account menu, end to end: the write goes through the real
 * route to the (mock) table, so a reload — a fresh server read and a fresh seed — is what proves
 * the pause was stored rather than only held in the tab.
 */

const PAUSED = 'Account menu — morning digest paused';

async function openMenu(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('menu')).toBeVisible();
}

test('pause until a preset survives a reload, and Resume now clears it', async ({ page, seed }) => {
  await seed({});
  await page.goto('/');

  await openMenu(page, 'Account menu');
  await page.getByRole('menuitem', { name: 'Pause morning digest…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pause the morning digest' });
  await expect(dialog).toBeVisible();

  const monday = dialog.getByRole('button', { name: /^Monday / });
  const hint = ((await monday.textContent()) ?? '').replace(/^Monday/, '').trim();
  await monday.click();
  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: PAUSED })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: PAUSED })).toBeVisible();
  await expect(page.getByTestId('digest-paused-dot')).toBeVisible();
  await openMenu(page, PAUSED);
  await expect(page.getByRole('menu')).toContainText(`Digest paused · resumes`);
  await expect(page.getByRole('menu')).toContainText(hint);

  await page.getByRole('menuitem', { name: 'Resume now' }).click();
  await expect(page.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();
  await expect(page.getByTestId('digest-paused-dot')).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();
  await expect(page.getByTestId('digest-paused-dot')).toHaveCount(0);
});

test('no end date takes the link, then a confirm screen, and persists', async ({ page, seed }) => {
  await seed({});
  await page.goto('/');

  await openMenu(page, 'Account menu');
  await page.getByRole('menuitem', { name: 'Pause morning digest…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Pause with no end date…' }).click();
  await expect(dialog.getByRole('heading', { name: 'Pause with no end date?' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Back' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Pause indefinitely' }).click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await openMenu(page, PAUSED);
  await expect(page.getByRole('menu')).toContainText('Digest paused · no end date');
});
