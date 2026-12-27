import { makeCodeStory, makeEpic, makeItem, makeProject } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * The Backlog (ALF-35): `/code/backlog` lists every outstanding story across projects, ranked by
 * global priority. It was the default Code view until ALF-174 handed that role to the
 * Needs-human-action queue; it now lives on its own explicit route. The owner re-ranks with up/down chevrons (an atomic
 * `swap_code_priority`), and a row's body deep-links into the story's detail modal on its board.
 *
 * A code story only surfaces in `v_code_stories` when a backing `items` row with the same id is
 * ALSO seeded (the view's inner join), so each story is an item + a code_items sidecar.
 */

const project = makeProject('Alfred', { id: 'p1', key: 'ALF' });
const epic = makeEpic('Communication Firewall', {
  id: 'e1',
  project_id: 'p1',
  ref_number: 1,
  ref: 'ALF-1',
});

const items = [
  makeItem('Draft the inbound filter spec', { id: 'i1', item_type: 'code' }),
  makeItem('Refine the routing rules', { id: 'i2', item_type: 'code' }),
  makeItem('Implement the allow-list parser', { id: 'i3', item_type: 'code' }),
];

const codeItems = [
  makeCodeStory({
    item_id: 'i1',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 3,
    ref: 'ALF-3',
    priority: 1,
  }),
  makeCodeStory({
    item_id: 'i2',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 4,
    ref: 'ALF-4',
    priority: 2,
  }),
  makeCodeStory({
    item_id: 'i3',
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 5,
    ref: 'ALF-5',
    priority: 3,
  }),
];

/** A promise the test resolves by hand, to hold a request on the wire. */
function makeGate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

test('renders the Backlog at /code/backlog, ranked by priority', async ({ page, seed }) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  await page.goto('/code/backlog');

  // The view names itself plainly; the module's hero name lives on the Dashboard now.
  await expect(page.getByRole('heading', { name: 'Backlog' })).toBeVisible();

  const rows = page.getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('ALF-3');
  await expect(rows.nth(1)).toContainText('ALF-4');
  await expect(rows.nth(2)).toContainText('ALF-5');
});

test('reorders a story up with the chevron and persists the new order', async ({ page, seed }) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('ALF-3');

  // Move ALF-4 up: it swaps priority with ALF-3 and leads the list, INSTANTLY (the on-screen
  // reorder isn't debounced, only the network sync is — see backlog-row.tsx). The swap exchanges
  // two ADJACENT priorities (2 ↔ 1) through the `swap_code_priority` RPC under a unique(priority)
  // index — the exact case that 409'd before 0006. A failed swap would roll the optimistic move
  // back, leaving ALF-3 on top; asserting the new order proves the swap actually committed.
  const reorderSynced = page.waitForResponse(
    (response) =>
      response.url().includes('/api/code/reorder') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Move ALF-4 up' }).click();
  await expect(rows.nth(0)).toContainText('ALF-4');
  await expect(rows.nth(1)).toContainText('ALF-3');

  // The swap persisted: wait for the debounced network sync to land, then a reload (re-seeded
  // read) keeps the new order.
  await reorderSynced;
  await page.reload();
  await expect(page.getByRole('listitem').nth(0)).toContainText('ALF-4');

  // Reorder again (ALF-4 back down) to exercise a second swap on the already-swapped rows —
  // repeated reorders must keep succeeding, never accumulating a constraint violation.
  await page.getByRole('button', { name: 'Move ALF-4 down' }).click();
  await expect(rows.nth(0)).toContainText('ALF-3');
  await expect(rows.nth(1)).toContainText('ALF-4');
});

test('jumps a story to the top and the bottom of the whole Backlog with the arrow-to-line icons', async ({
  page,
  seed,
}) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('ALF-3');
  await expect(rows.nth(2)).toContainText('ALF-5');

  // Bump the LAST row to the top: move_code_priority re-ranks it below every live priority in one
  // shot (min-1), unlike the adjacent swap. It should leap over BOTH rows above it, not just one.
  // The on-screen jump is instant; only the network sync debounces (see backlog-row.tsx).
  const moveSynced = page.waitForResponse(
    (response) =>
      response.url().includes('/api/code/move') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Move ALF-5 to top of list' }).click();
  await expect(rows.nth(0)).toContainText('ALF-5');

  // It persists across a reload once the debounced sync lands (re-seeded read), then send it
  // back to the bottom (max+1).
  await moveSynced;
  await page.reload();
  await expect(page.getByRole('listitem').nth(0)).toContainText('ALF-5');
  await page.getByRole('button', { name: 'Move ALF-5 to bottom of list' }).click();
  await expect(rows.nth(2)).toContainText('ALF-5');
});

test('jumps a story to the top/bottom of its own PROJECT without disturbing another project (ALF-110)', async ({
  page,
  seed,
}) => {
  const project2 = makeProject('Relay', { id: 'p2', key: 'RLP' });
  const epic2 = makeEpic('Routing', { id: 'e2', project_id: 'p2', ref_number: 1, ref: 'RLP-1' });
  const otherItem = makeItem('Other project story', { id: 'i4', item_type: 'code' });
  // Ranked BETTER than every p1 story, so a project-scoped jump must stop short of it.
  const otherStory = makeCodeStory({
    item_id: 'i4',
    project_id: 'p2',
    epic_id: 'e2',
    ref_number: 1,
    ref: 'RLP-1',
    priority: 0.5,
  });

  await seed({
    projects: [project, project2],
    epics: [epic, epic2],
    items: [...items, otherItem],
    codeItems: [...codeItems, otherStory],
  });
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('RLP-1');
  await expect(rows.nth(1)).toContainText('ALF-3');
  await expect(rows.nth(2)).toContainText('ALF-4');
  await expect(rows.nth(3)).toContainText('ALF-5');

  // Bump ALF-5 to the top of ITS PROJECT: it must outrank ALF-3/ALF-4 (its own project) but stay
  // BEHIND RLP-1 (the other project), which never moves. The on-screen jump is instant; only the
  // network sync debounces (see backlog-row.tsx).
  const moveInProjectSynced = page.waitForResponse(
    (response) =>
      response.url().includes('/api/code/move-project') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Move ALF-5 to top of project' }).click();
  await expect(rows.nth(0)).toContainText('RLP-1');
  await expect(rows.nth(1)).toContainText('ALF-5');

  await moveInProjectSynced;
  await page.reload();
  await expect(page.getByRole('listitem').nth(0)).toContainText('RLP-1');
  await expect(page.getByRole('listitem').nth(1)).toContainText('ALF-5');
});

test('filters the Backlog by status via the Filter by status dropdown', async ({ page, seed }) => {
  // Two outstanding stories plus one `done` story (hidden by the default filter).
  const filterItems = [
    makeItem('Draft the inbound filter spec', { id: 'i1', item_type: 'code' }),
    makeItem('Ship the release notes', { id: 'i2', item_type: 'code' }),
  ];
  const filterStories = [
    makeCodeStory({
      item_id: 'i1',
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: 3,
      ref: 'ALF-3',
      priority: 1,
      factory_state: 'needs_refinement',
    }),
    makeCodeStory({
      item_id: 'i2',
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: 6,
      ref: 'ALF-6',
      priority: 2,
      factory_state: 'done',
    }),
  ];
  await seed({ projects: [project], epics: [epic], items: filterItems, codeItems: filterStories });
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  // Done is hidden by default — the filter starts on the outstanding states only.
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('ALF-3');

  // Check "Done" in the multi-select filter; the menu stays open for further toggles, so close it
  // (Escape) before reading the rows it aria-hides while open.
  await page.getByRole('button', { name: /filter by status/i }).click();
  // `exact` avoids matching "Abandoned", whose accessible name contains "Done".
  await page.getByRole('menuitemcheckbox', { name: 'Done', exact: true }).click();
  await page.keyboard.press('Escape');

  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('ALF-3');
  await expect(rows.nth(1)).toContainText('ALF-6');
});

/**
 * Two projects with interleaved global ranks (ALF-156), so narrowing to one project must hide the
 * other's rows without touching the ranking of what's left.
 */
function seedTwoProjects() {
  const project2 = makeProject('Relay', { id: 'p2', key: 'RLP' });
  const epic2 = makeEpic('Routing', { id: 'e2', project_id: 'p2', ref_number: 1, ref: 'RLP-1' });
  return {
    projects: [project, project2],
    epics: [epic, epic2],
    items: [...items, makeItem('Extract newsletter insights', { id: 'i4', item_type: 'code' })],
    codeItems: [
      ...codeItems,
      makeCodeStory({
        item_id: 'i4',
        project_id: 'p2',
        epic_id: 'e2',
        ref_number: 2,
        ref: 'RLP-2',
        // Ranked BETWEEN two Alfred stories, so hiding Relay closes a gap in the middle.
        priority: 1.5,
      }),
    ],
  };
}

test('filters the Backlog by project via the Filter by project dropdown (ALF-156, ALF-201)', async ({
  page,
  seed,
}) => {
  await seed(seedTwoProjects());
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  // Nothing is checked at rest (ALF-201), so the Backlog opens cross-project with no count.
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('RLP-2');
  await expect(page.getByRole('button', { name: /filter by project/i })).not.toContainText('(');

  // Check "Alfred" — one tap narrows to that project. The menu stays open for further toggles,
  // so close it (Escape) before reading the rows it aria-hides while open.
  await page.getByRole('button', { name: /filter by project/i }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Alfred' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await page.getByRole('menuitemcheckbox', { name: 'Alfred' }).click();
  await page.keyboard.press('Escape');

  // Only the Alfred stories remain, still in global priority order, and the trigger counts the
  // narrowed selection.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('ALF-3');
  await expect(rows.nth(1)).toContainText('ALF-4');
  await expect(rows.nth(2)).toContainText('ALF-5');
  await expect(page.getByRole('button', { name: /filter by project/i })).toContainText('(1)');

  // The chevrons act on the VISIBLE order: ALF-4's neighbour above is now ALF-3, even though
  // RLP-2 still ranks between them globally.
  const reorderSynced = page.waitForResponse(
    (response) =>
      response.url().includes('/api/code/reorder') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Move ALF-4 up' }).click();
  await expect(rows.nth(0)).toContainText('ALF-4');
  await expect(rows.nth(1)).toContainText('ALF-3');
  await reorderSynced;

  // Uncheck Alfred: the Relay story comes back, ranked by the same global priority it never lost.
  await page.getByRole('button', { name: /filter by project/i }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Alfred' }).click();
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(4);
  // The swap EXCHANGED the two visible stories' global priorities (1 ↔ 2), so the hidden RLP-2
  // (1.5) is still sitting between them — hiding a project never re-ranked it.
  await expect(rows.nth(0)).toContainText('ALF-4');
  await expect(rows.nth(1)).toContainText('RLP-2');
  await expect(rows.nth(2)).toContainText('ALF-3');
  await expect(rows.nth(3)).toContainText('ALF-5');
});

test('keeps the Backlog project filter active across SPA navigation (ALF-156)', async ({
  page,
  seed,
}) => {
  await seed(seedTwoProjects());
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  await page.getByRole('button', { name: /filter by project/i }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Alfred' }).click();
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(3);

  // Navigate to a project board and back, both client-side History pushes via the sidebar.
  const projectNav = page.getByRole('navigation', { name: 'Projects' });
  await projectNav.getByRole('link', { name: /relay/i }).click();
  await expect(page).toHaveURL('/code/p2');

  await projectNav.getByRole('link', { name: 'Backlog' }).click();
  await expect(page).toHaveURL('/code/backlog');

  // The project selection survived the round-trip, exactly like the status filter (ALF-79).
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('button', { name: /filter by project/i })).toContainText('(1)');
});

test('keeps the Backlog status filter active across SPA navigation (ALF-79)', async ({
  page,
  seed,
}) => {
  // One outstanding story plus one `done` story (hidden by the default filter).
  const filterItems = [
    makeItem('Draft the inbound filter spec', { id: 'i1', item_type: 'code' }),
    makeItem('Ship the release notes', { id: 'i2', item_type: 'code' }),
  ];
  const filterStories = [
    makeCodeStory({
      item_id: 'i1',
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: 3,
      ref: 'ALF-3',
      priority: 1,
      factory_state: 'needs_refinement',
    }),
    makeCodeStory({
      item_id: 'i2',
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: 6,
      ref: 'ALF-6',
      priority: 2,
      factory_state: 'done',
    }),
  ];
  await seed({ projects: [project], epics: [epic], items: filterItems, codeItems: filterStories });
  await page.goto('/code/backlog');

  const rows = page.getByRole('listitem');
  // Reveal the `done` story by checking Done — a non-default selection.
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: /filter by status/i }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Done', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(2);

  // Navigate to the project board (a client-side History push via the sidebar), then back to
  // the Backlog the same way. Before ALF-79 the Backlog remounted at its default and re-hid the
  // `done` story; now its selection survives the round-trip.
  const projectNav = page.getByRole('navigation', { name: 'Projects' });
  await projectNav.getByRole('link', { name: /alfred/i }).click();
  await expect(page).toHaveURL('/code/p1');

  await projectNav.getByRole('link', { name: 'Backlog' }).click();
  await expect(page).toHaveURL('/code/backlog');

  // The filter is still on Done: both stories remain listed, and the trigger keeps its count.
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /filter by status/i })).toContainText('(7)');
});

test('opens a story modal on its project board from a Backlog row', async ({ page, seed }) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  await page.goto('/code/backlog');

  await page.getByRole('link', { name: /Open ALF-5/ }).click();
  await expect(page).toHaveURL(/\/code\/p1\?story=ALF-5/);

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('ALF-5')).toBeVisible();
  await expect(dialog.getByText('Implement the allow-list parser')).toBeVisible();

  // Closing the modal clears the ?story= param and stays on the board.
  await dialog.getByRole('button', { name: /close/i }).click();
  await expect(page).toHaveURL('/code/p1');
});

test('a slow reply to one click never drags the row back past the next (ALF-250)', async ({
  page,
  seed,
}) => {
  await seed({ projects: [project], epics: [epic], items, codeItems });
  // Hold the first swap on the wire until the second click has landed on screen.
  const firstSwapGate = makeGate();
  let swaps = 0;
  await page.route('**/api/code/reorder', async (route) => {
    swaps += 1;
    if (swaps === 1) await firstSwapGate.opened;
    await route.continue();
  });
  await page.goto('/code/backlog');
  const rows = page.getByRole('listitem');
  await expect(rows.nth(0)).toContainText('ALF-3');

  const firstSwap = page.waitForRequest('**/api/code/reorder');
  await page.getByRole('button', { name: 'Move ALF-3 down' }).click();
  await firstSwap;
  await page.getByRole('button', { name: 'Move ALF-3 down' }).click();
  await expect(rows.nth(2)).toContainText('ALF-3');

  // From here on the screen already shows what was asked for, so ALF-3 must never leave the
  // bottom again — not even for the frame between the two replies.
  await page.evaluate(() => {
    const list = document.querySelector('li')?.parentElement;
    if (!list) throw new Error('no Backlog list');
    new MutationObserver(() => {
      if (!list.lastElementChild?.textContent.includes('ALF-3')) {
        document.body.dataset['draggedBack'] = 'true';
      }
    }).observe(list, { childList: true });
  });
  const secondReply = page.waitForResponse(
    (response) =>
      response.url().includes('/api/code/reorder') &&
      (response.request().postData() ?? '').includes('ALF-5'),
  );
  firstSwapGate.open();
  const reply = await secondReply;
  await reply.finished();
  await expect(rows.nth(2)).toContainText('ALF-3');
  await expect(page.locator('body')).not.toHaveAttribute('data-dragged-back');

  await page.reload();
  await expect(rows.nth(0)).toContainText('ALF-4');
  await expect(rows.nth(1)).toContainText('ALF-5');
  await expect(rows.nth(2)).toContainText('ALF-3');
});
