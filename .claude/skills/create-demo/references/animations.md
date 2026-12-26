# Recording a GIF

For motion or timing only: a click-through flow is a series of stills, which are smaller and diff
cleanly in git.

Record with Playwright video through the E2E harness (`ui-screenshots.md`, "The live app"). Keep the
file small at the source: a small viewport with a matching `video.size`, and a test body that holds
only the animation, triggered at once.

```ts
// e2e/capture-anim.spec.ts — delete after capturing
import { makeItem } from './support/constants';
import { test } from './support/fixtures';

test.use({ viewport: { width: 720, height: 540 }, video: { mode: 'on', size: { width: 720, height: 540 } } });

test('capture: inbox reveal fade', async ({ page, seed }) => {
  await seed({ items: [makeItem('A captured thought')] });
  await page.goto('/');
  await page.getByRole('link', { name: 'View inbox' }).click(); // triggers animate-fade-in
  await page.getByRole('list', { name: 'Tasks' }).waitFor(); // stop once it settles
});
```

Then convert it; the command embeds the GIF and deletes the `.webm`, which GitHub won't render:

```bash
npm run demo -- video "$DOC" "$(find frontend/test-results -name '*.webm' | head -1)" "inbox reveal fade"
```

- **Showing timing** (a form that closes while its request is in flight): slow the call 2–3 s with
  `page.route()`, and `page.waitForTimeout()` at the moments that matter.
- **Keep `test.use({ video })` at the file's top level.** Inside a `describe`, Playwright refuses to
  run the file ("forces a new worker"), so a recording beside stills at another viewport gets its own
  spec.
- **Every recording opens on ~0.3 s of blank page**, because Playwright records from context creation.
  There's no trim option; keep the clip long enough that the flash is a small part of it.
- **Check a mid-clip frame every time.** The Read tool shows only frame 0, the blank flash, and a
  small viewport can leave the revealed element below the fold. Load the GIF as a `data:` URI `<img>`
  in Playwright's Chromium, from a small `.mjs` inside `frontend/` (so `@playwright/test` resolves)
  run with plain `node`; `waitForTimeout` to the moment you want and screenshot the `<img>`. If the
  target is off-screen, scroll it near the top before the animation starts.
