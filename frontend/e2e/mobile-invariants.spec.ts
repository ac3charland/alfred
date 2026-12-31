/**
 * The phone contract, measured on a real touch layout (ALF-387): no route pans sideways, every
 * control is at least a 44px target, overlays stay on screen, and nothing waits for a hover.
 * jsdom can only pin the classes; only a layout engine reports what a thumb can hit.
 */
import type { Locator, Page } from '@playwright/test';

import { type SeedState, localDaysAgo, localToday, makeHabit } from './support/constants';
import { expect, test } from './support/fixtures';
import { VISIBLE_ABOVE_KEYBOARD_PX, fakeIosKeyboard } from './support/keyboard';
import {
  type HitAllowance,
  pastRightEdge,
  sidewaysPan,
  smallHitTargets,
} from './support/mobile-probe';
import {
  F_HOME,
  LONG_WIKI_PATH,
  P_ALF,
  codeSeed,
  commsSeed,
  habitsSeed,
  planSeed,
  readerSeed,
  tasksSeed,
  wikiSeed,
} from './support/mobile-seed';

/** Every exception to the 44px rule, each with its reason. */
const ALLOWED: HitAllowance[] = [
  {
    why: 'Dots of the force-laid wiki web sit closer than 44px; the landing list reaches each page.',
    data: '[data-wiki-node]',
  },
  { why: 'A link inside a sentence of prose (WCAG 2.5.8 inline).', role: 'a', name: '^the source' },
];

/** One seed for the tests that cross both modules. */
function tasksAndCodeSeed(): SeedState {
  const tasks = tasksSeed();
  const code = codeSeed();
  return { ...tasks, ...code, items: [...(tasks.items ?? []), ...(code.items ?? [])] };
}

/**
 * Assert both page invariants on each route. `ready` is something only the seeded page draws,
 * so an assertion cannot pass against a route that has not rendered yet.
 */
async function expectPhoneSafe(page: Page, routes: [url: string, ready: Locator][]): Promise<void> {
  for (const [url, ready] of routes) {
    await test.step(url, async () => {
      await page.goto(url);
      await expect(ready.first()).toBeVisible();
      // Polled: entrance animations scale boxes for a few frames.
      await expect
        .soft(async () => {
          expect({
            pan: await sidewaysPan(page),
            past: await pastRightEdge(page),
            small: await smallHitTargets(page, ALLOWED),
          }).toEqual({ pan: [], past: [], small: [] });
        }, url)
        .toPass({ timeout: 5000 });
    });
  }
}

/** The overlay sits wholly inside the viewport, and scrolls when its content is taller. */
async function expectOnScreen(page: Page, overlay: Locator): Promise<void> {
  await expect(overlay).toBeVisible();
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  await expect(async () => {
    const box = await overlay.evaluate((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      const scrollers = [element, ...element.querySelectorAll('*')];
      return {
        left,
        top,
        right,
        bottom,
        reachable:
          element.scrollHeight <= element.clientHeight + 1 ||
          scrollers.some(
            (node) =>
              ['auto', 'scroll'].includes(getComputedStyle(node).overflowY) &&
              node.scrollHeight > node.clientHeight,
          ),
      };
    });
    expect(box.left).toBeGreaterThanOrEqual(-0.5);
    expect(box.top).toBeGreaterThanOrEqual(-0.5);
    expect(box.right).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box.bottom).toBeLessThanOrEqual(viewport.height + 0.5);
    expect(box.reachable).toBe(true);
  }).toPass();
}

async function bottomOf(overlay: Locator): Promise<number | null> {
  const box = await overlay.boundingBox();
  return box === null ? null : Math.round(box.y + box.height);
}

test.describe('phone, portrait', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  // Each test walks several routes.
  test.describe.configure({ timeout: 120_000 });

  test('tasks routes', async ({ page, seed }) => {
    await seed(planSeed());
    await expectPhoneSafe(page, [
      ['/', page.getByRole('link', { name: 'View inbox' })],
      ['/?view=inbox', page.getByText('water heater')],
      ['/today', page.getByText('Water the plants')],
      ['/priority', page.getByText('Pay property tax')],
      [`/folders/${F_HOME}`, page.getByText('Water the plants')],
      ['/completed', page.getByText('Book flights')],
      ['/plan', page.getByRole('button', { name: 'View the week plan full screen' })],
    ]);
  });

  test('habits routes', async ({ page, seed }) => {
    await seed(habitsSeed());
    await expectPhoneSafe(page, [['/habits', page.getByText('Morning routine')]]);
  });

  test('code routes', async ({ page, seed }) => {
    await seed(codeSeed());
    await expectPhoneSafe(page, [
      // The hero, not the PR-ratio card: that card renders only where a GitHub token is configured.
      ['/code', page.getByRole('heading', { name: 'The Software Factory' })],
      [`/code/${P_ALF}`, page.getByText('Communication Firewall')],
      ['/code/backlog', page.getByText('Draft the inbound filter spec')],
      ['/code/dashboard', page.getByText('Draft the inbound filter spec')],
      ['/code/needs-human-action', page.getByText('Bug: the board overflows')],
    ]);
  });

  test('comms routes', async ({ page, seed }) => {
    await seed(commsSeed());
    await expectPhoneSafe(page, [
      ['/comms', page.getByText('Needs the Q3 invoice approved')],
      ['/comms/people', page.getByText('Dana Whitfield')],
      ['/comms/rubric', page.getByText('What matters')],
      ['/comms/examples', page.getByText('Marcus Okonkwo')],
    ]);
  });

  test('reader routes', async ({ page, seed }) => {
    await seed(readerSeed());
    await expectPhoneSafe(page, [
      ['/reader', page.getByText('Renegotiate the annual')],
      ['/reader/publications', page.getByText('Import AI')],
      ['/reader/archive', page.getByText('Renegotiate the annual')],
      ['/reader/docs', page.getByText('Renegotiate the annual')],
    ]);
  });

  test('wiki routes', async ({ page, seed }) => {
    await seed(wikiSeed());
    await expectPhoneSafe(page, [
      ['/wiki', page.getByRole('main').getByRole('heading')],
      ['/wiki/concepts/spaced-repetition', page.getByRole('main').getByRole('heading')],
      [LONG_WIKI_PATH, page.getByRole('heading', { name: /Renegotiate the annual/ })],
    ]);
  });

  test('shell overlays stay on screen with 44px controls', async ({ page, seed }) => {
    await seed(tasksAndCodeSeed());
    const expectUsable = async (overlay: Locator) => {
      await expectOnScreen(page, overlay);
      await expect(async () => {
        expect(await smallHitTargets(page, ALLOWED)).toEqual([]);
      }).toPass({ timeout: 5000 });
    };

    await test.step('navigation drawer', async () => {
      await page.goto('/today');
      await page.getByRole('button', { name: 'Open navigation' }).tap();
      await expectUsable(page.getByRole('dialog'));
    });

    await test.step('new story dialog', async () => {
      await page.goto(`/code/${P_ALF}`);
      await page.getByRole('button', { name: /^New story in Communication/ }).tap();
      await expectUsable(page.getByRole('dialog'));
    });

    await test.step('row menu', async () => {
      await page.goto(`/folders/${F_HOME}`);
      await page.getByRole('button', { name: 'More actions' }).first().tap();
      await expectUsable(page.getByRole('menu'));
    });

    await test.step('delete confirm', async () => {
      await page.goto('/?view=inbox');
      await page.getByRole('button', { name: 'More actions' }).first().tap();
      await page.getByRole('menuitem', { name: 'Delete' }).tap();
      await expectUsable(page.getByRole('dialog'));
    });

    await test.step('row picker sheet', async () => {
      await page.goto(`/folders/${F_HOME}`);
      await page.getByRole('button', { name: 'More actions' }).first().tap();
      await page.getByRole('menuitem', { name: 'Priority…' }).tap();
      await expectUsable(page.getByRole('dialog'));
    });

    await test.step('due date sheet', async () => {
      await page.goto(`/folders/${F_HOME}`);
      await page
        .getByRole('button', { name: /^Due date/ })
        .first()
        .tap();
      await expectUsable(page.getByRole('dialog'));
    });
  });
});

// 0 hides a sheet above the screen; 470, a keyboard's worth, only lifts it off the edge.
for (const reading of [0, 470]) {
  test.describe(`phone, with ${String(reading)}px reported visible and no keyboard up`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('overlays rest on the bottom edge all the same', async ({ page, seed }) => {
      await page.addInitScript((height) => {
        Object.defineProperty(VisualViewport.prototype, 'height', { get: () => height });
      }, reading);
      await seed(tasksAndCodeSeed());
      const expectAtRest = async (name?: string) => {
        const overlay = page.getByRole('dialog', name === undefined ? {} : { name });
        await expectOnScreen(page, overlay);
        await expect.poll(() => bottomOf(overlay)).toBe(844);
      };

      await test.step('row picker sheet', async () => {
        await page.goto(`/folders/${F_HOME}`);
        await page.getByRole('button', { name: 'More actions' }).first().tap();
        await page.getByRole('menuitem', { name: 'Priority…' }).tap();
        await expectAtRest('Priority');
      });

      await test.step('delete confirm', async () => {
        await page.goto('/?view=inbox');
        await page.getByRole('button', { name: 'More actions' }).first().tap();
        await page.getByRole('menuitem', { name: 'Delete' }).tap();
        await expectAtRest();
      });

      await test.step('story sheet', async () => {
        await page.goto('/code/needs-human-action');
        await page.getByText('Bug: the board overflows').first().tap();
        await expectAtRest();
      });
    });
  });
}

test.describe('phone, with the keyboard up', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  // The tap takes focus off the field before it clicks: a surface that dropped at once would
  // leave the finger over something else.
  for (const button of ['Cancel', 'Create']) {
    test(`a form lifts clear of it, and one tap on ${button} lands`, async ({ page, seed }) => {
      await fakeIosKeyboard(page);
      await seed(tasksAndCodeSeed());
      await page.goto(`/code/${P_ALF}`);
      await page.getByRole('button', { name: /^New story in Communication/ }).tap();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox').first().fill('Typed on a phone');
      await expect.poll(() => bottomOf(dialog)).toBe(VISIBLE_ABOVE_KEYBOARD_PX);

      await dialog.getByRole('button', { name: button }).tap();
      await expect(dialog).toBeHidden();
    });
  }

  test('a bottom sheet lifts clear of it, comes down after, and one tap on Done lands', async ({
    page,
    seed,
  }) => {
    await fakeIosKeyboard(page);
    await seed({
      habits: [
        makeHabit('Water', {
          started_on: localDaysAgo(30),
          criteria: [
            { key: 'glasses', label: 'Glasses', kind: 'count', target: 3, comparator: 'gte' },
          ],
        }),
      ],
    });
    await page.goto('/habits');
    await page.locator(`[data-date="${localToday()}"] button`).tap();
    const sheet = page.getByRole('dialog', { name: /Water/ });
    const count = sheet.getByLabel('Glasses', { exact: true });
    await count.tap();
    await expect.poll(() => bottomOf(sheet)).toBe(VISIBLE_ABOVE_KEYBOARD_PX);
    await count.blur();
    await expect.poll(() => bottomOf(sheet)).toBe(844);

    await count.tap();
    await expect.poll(() => bottomOf(sheet)).toBe(VISIBLE_ABOVE_KEYBOARD_PX);
    await sheet.getByRole('button', { name: 'Done' }).tap();
    await expect(sheet).toBeHidden();
  });
});

test.describe('phone, landscape', () => {
  // Wider than the md breakpoint: only the coarse pointer says this is a phone.
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('row actions show without a hover and dialog actions are reachable', async ({
    page,
    seed,
  }) => {
    await seed(tasksAndCodeSeed());

    await page.goto(`/folders/${F_HOME}`);
    const actions = page.getByRole('main').getByRole('button', { name: 'More actions' });
    await expect(actions.first()).toBeVisible();
    // The reveal is an ancestor's opacity as often as the button's own, so multiply the chain.
    await expect
      .poll(async () =>
        actions.evaluateAll(
          (buttons) =>
            buttons.filter((button) => {
              for (let node: Element | null = button; node; node = node.parentElement)
                if (getComputedStyle(node).opacity !== '1') return true;
              return false;
            }).length,
        ),
      )
      .toBe(0);

    await page.goto(`/code/${P_ALF}`);
    await page.getByRole('button', { name: /^New story in Communication/ }).tap();
    const dialog = page.getByRole('dialog');
    await expectOnScreen(page, dialog);
    for (const name of ['Cancel', /create|add/i]) {
      const button = dialog.getByRole('button', { name });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
    }
  });
});
