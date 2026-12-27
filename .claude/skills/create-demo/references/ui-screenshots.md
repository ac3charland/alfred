# Screenshotting the UI

Shots use the Playwright-managed Chromium the E2E suite installs (`npm run setup:chromium -w frontend`, a
no-op when it's already there). `verify` skips images, so they never make a doc flaky.

## Contents

- [Storybook: a component in one state](#storybook-a-component-in-one-state)
- [The live app: a page or a journey](#the-live-app-a-page-or-a-journey)
- [Timezone, locale and clock](#timezone-locale-and-clock)
- [Before and after a fix](#before-and-after-a-fix)
- [Gotchas for any still](#gotchas-for-any-still)

## Storybook: a component in one state

Components render outside the auth gate with per-story store seeds
(`parameters.store.{folders,tasks}`, see `.storybook/preview.ts`). If no story exercises the state
your change affects, **add one**; it doubles as a snapshot test. Build, serve, and shoot the story's
`iframe.html`:

```bash
npm run storybook:build -w frontend
npm run serve:storybook -w frontend &         # http-server on :6006
npx wait-on http://127.0.0.1:6006
# story id = kebab(title)--kebab(exportName): 'Tasks/TaskRow' + 'CompletedInFolder'
npm run screenshot -w frontend -- \
  "http://127.0.0.1:6006/iframe.html?id=tasks-taskrow--completed-in-folder&viewMode=story" /tmp/shot.png
npm run demo -- image "$DOC" /tmp/shot.png
```

**Stop the server before you push**: the pre-push hook's `test:storybook` needs port 6006 too and
dies with `EADDRINUSE`. Use `pkill -f '[h]ttp-server'`. The bracket matters: `-f` matches whole
command lines, so a bare `pkill -f http-server` also kills the shell running it, silently.

## The live app: a page or a journey

`npm run dev` hits the auth gate and redirects to `/login`. Drive the app through the E2E harness
instead: it boots the in-memory Supabase mock, the Next server and a logged-in session, with no
`.env.local` (`playwright` skill, "Mocking the backend"). Write a throwaway spec under
`frontend/e2e/`, named `*.spec.ts` or Playwright reports "No tests found":

```ts
// e2e/capture-flow.spec.ts — delete after capturing
import { makeItem } from './support/constants';
import { expect, test } from './support/fixtures';

test('capture: complete-a-task flow', async ({ page, seed }) => {
  await seed({ items: [makeItem('Submit the report', { item_type: 'task' })] });
  await page.goto('/?view=inbox');
  await page.screenshot({ path: '/tmp/flow-1-inbox.png' });

  await page.getByRole('button', { name: 'Mark "Submit the report" complete' }).click();
  await page.getByRole('link', { name: 'Completed' }).click();
  await page.screenshot({ path: '/tmp/flow-2-completed.png' });
});
```

Run it with `npm run test:e2e -w frontend -- capture-flow.spec.ts`, then embed each shot with
`npm run demo -- image`.

## Timezone, locale and clock

The `screenshot` helper uses the system timezone (UTC here). When the state depends on a timezone,
locale or date, shoot the served Storybook from a throwaway script, run with plain
`node frontend/e2e/capture-tz.ts`:

```ts
// frontend/e2e/capture-tz.ts — delete after capturing
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const ctx = await browser.newContext({
  timezoneId: 'America/Chicago',
  viewport: { width: 1280, height: 200 },
});
const page = await ctx.newPage();
await page.clock.setFixedTime(new Date(2026, 11, 31, 12)); // date-dependent states only
await page.goto('http://127.0.0.1:6006/iframe.html?id=tasks-taskrow--due-date-today&viewMode=story', {
  waitUntil: 'networkidle',
});
await page.screenshot({ path: '/tmp/tz-shot.png' });
await browser.close();
```

Storybook has no clock mock, so `setFixedTime` must come before `goto`, and only works against a
story whose dates derive from `new Date()`. To cross a deadline or midnight in the live app,
`page.clock.install({ time })` before `goto`, then `page.clock.fastForward('01:00')`. Wait for
hydration before the jump (`waitForTimeout(1500)`): text is visible sooner, and a page that hydrates
after midnight hides a stale-date bug.

## Before and after a fix

1. Commit the fix, then revert it in the working tree: `git checkout origin/main -- <files>`. (Before
   it's committed, `git stash` does the same.)
2. Rebuild, shoot, embed "before".
3. Restore it: `git checkout HEAD -- <files>` (or `git stash pop`).
4. Rebuild, shoot, embed "after".

## Gotchas for any still

- **Let motion settle.** `toBeVisible()` and `toHaveClass()` pass while an element is still fading or
  expanding, so the shot catches a half-drawn frame. Gate it on
  `await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)`. A spinner or
  pulse never ends, so with one on screen use `await page.waitForTimeout(400)` instead.
- **Shoot a phone layout with `isMobile: true`**, not `hasTouch` alone. A narrow desktop context
  paints a phantom ~15px strip over the right edge, a clipped layout that isn't there.
  `page.mouse.wheel` still works.
- **Save to an absolute `/tmp` path.** A relative `path` in a capture spec resolves against
  `frontend/`, and one inside the demo folder breaks `image` (`showboat` skill).
- **When recapturing an existing demo, anchor the fixtures to today**, not the dates the first run
  fell on, or the shot silently draws a different calendar.
