/**
 * With a mouse the ⋯ menu keeps its submenus. In a window too short for a long list, the Epic
 * submenu stops at the window's edge and its far end is still reachable, by keyboard and wheel.
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import { EPIC_ROW, LAST_EPIC, pickerSeed } from './support/picker-seed';

test.use({ viewport: { width: 1280, height: 500 } });

async function openEpicSubmenu(page: Page): Promise<Locator> {
  await page.goto('/?view=inbox');
  await page
    .getByRole('listitem')
    .filter({ hasText: EPIC_ROW })
    .getByRole('button', { name: 'More actions' })
    .click();
  await page.getByRole('menuitem', { name: 'Epic…' }).hover();
  const submenu = page.getByRole('menu').filter({ hasText: LAST_EPIC });
  await expect(submenu).toBeVisible();
  // A mouse gets the submenu, never the sheet.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return submenu;
}

async function expectInsideWindow(submenu: Locator) {
  await expect(async () => {
    const box = await submenu.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(500);
  }).toPass();
}

test('the last epic is reachable with the arrow keys', async ({ page, seed }) => {
  await seed(pickerSeed());
  const submenu = await openEpicSubmenu(page);
  await expectInsideWindow(submenu);
  const last = submenu.getByRole('menuitem', { name: LAST_EPIC });
  await expect(last).not.toBeInViewport();

  await page.keyboard.press('ArrowRight');
  await expect(submenu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('End');

  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
});

test('the last epic is reachable with the wheel', async ({ page, seed }) => {
  await seed(pickerSeed());
  const submenu = await openEpicSubmenu(page);
  await expectInsideWindow(submenu);
  const last = submenu.getByRole('menuitem', { name: LAST_EPIC });
  await expect(last).not.toBeInViewport();

  await submenu.hover();
  await page.mouse.wheel(0, 2000);

  await expect(last).toBeInViewport();
});
