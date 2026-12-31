#!/usr/bin/env node
/**
 * What the owner sees, in the real app `with-app.sh` booted: a ticket filed over MCP, from its Inbox
 * row to the story it becomes, then the prompts alfred's launch buttons open for stories like it.
 * claude.ai is never contacted: the opened tab is answered locally and its prompt read off the URL.
 */
import path from 'node:path';
import process from 'node:process';

import { chromium } from 'playwright';

import { APP, PROJECT, call, connect, seed, storedItems, story } from './shared.mjs';

const SHOTS = process.argv[2];
const TITLE = 'Bug: The weekly digest lists a completed task twice';
const NOTES = 'The digest query joins on the series id, so a repeated task appears once per run.';

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 });
await context.route('https://claude.ai/**', (route) => route.fulfill({ body: 'claude.ai (stubbed)' }));
const page = await context.newPage();
await page.goto(`${APP}/login`);
await page.getByLabel('Email').fill(process.env.E2E_USER_EMAIL);
await page.getByLabel('Password').fill(process.env.E2E_USER_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL(`${APP}/`);

const shot = (target, name, clip) =>
  target.screenshot({ path: path.join(SHOTS, `${name}.png`), animations: 'disabled', ...(clip && { clip }) });
const TOP = { x: 0, y: 0, width: 1100, height: 540 };
const row = (title) => page.getByRole('listitem').filter({ hasText: title });
const openDetails = async (title) => {
  await row(title).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Open details' }).click();
};
const flag = async () => {
  const item = (await storedItems()).find((stored) => stored.title.startsWith(TITLE));
  return `created_by_agent=${item.created_by_agent} source_session_id=${item.source_session_id}`;
};

await seed([], [
  { title: 'Group the digest by project', item_type: 'code' },
  { title: 'Bug: The capture box drops a pasted tab', item_type: 'code', created_by_agent: true },
]);
const client = await connect();
console.log(await call(client, 'file_code_ticket', {
  project: 'ac3charland/alfred', title: TITLE, notes: NOTES, epic_ref: 'ALF-1', session_id: 'cse_01Demo',
}));
await client.close();

await page.goto(`${APP}/?view=inbox`);
await row(TITLE).waitFor();
await shot(page, 'inbox', TOP);
await openDetails(TITLE);
await page.getByRole('link', { name: 'Filed by Claude session' }).waitFor();
await shot(row(TITLE), 'details');
await openDetails('The capture box drops');
await shot(row('The capture box drops'), 'details-no-session');
await page.goto(`${APP}/?view=inbox`);
await page.getByRole('button', { name: 'Select' }).click();
await shot(page, 'select', TOP);

await page.goto(`${APP}/?view=inbox`);
await openDetails(TITLE);
await page.getByRole('textbox', { name: /notes/i }).first().fill(`${NOTES} Seen twice this week.`);
await page.getByRole('textbox', { name: /notes/i }).first().blur();
await page.waitForTimeout(1000);
console.log(`after editing its notes: ${await flag()}`);
const { id } = (await storedItems()).find((stored) => stored.title === TITLE);
const cleared = await page.evaluate(
  async (url) =>
    (
      await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority: 'high', created_by_agent: false, source_session_id: null }),
      })
    ).status,
  `/api/items/${id}`,
);
console.log(`after a signed-in PATCH that sets a priority and tries to clear both (${cleared}): ${await flag()}`);
await row(TITLE).getByRole('button', { name: 'More actions' }).click();
await page.getByRole('menuitem', { name: 'Dispatch', exact: true }).click();
await page.getByText(/created alf-401/i).waitFor();
console.log(`after dispatching it as ALF-401: ${await flag()}`);

await page.goto(`${APP}/code/${PROJECT}`);
await page.getByRole('button', { name: /open ALF-401/i }).waitFor();
await shot(page.getByRole('region', { name: 'Ready for Dev' }), 'card');
await page.getByRole('button', { name: /open ALF-401/i }).click();
await shot(page.getByRole('dialog'), 'story');

// The prompts. One flagged story per launch button, and one of the owner's own to compare.
const filed = { created_by_agent: true, source_session_id: 'session_01Demo', notes: NOTES };
const refine = { state: 'needs_refinement' };
const SPEC = { spec_path: 'docs/specs/ALF-14.md', spec_sha: 'abc', spec_markdown: '# Spec' };
const implementable = story(14, 'Group the digest by project', filed);
Object.assign(implementable.code, SPEC);
const stories = [
  story(11, 'Sort the digest', { ...filed, ...refine }),
  story(12, 'Spike: Digest by email', { ...filed, notes: null }),
  story(13, 'Bug: The digest repeats', { ...filed, source_session_id: null }),
  implementable,
  story(15, 'Bug: The owner’s own report', { notes: 'My words.' }),
];
await seed(stories);
const prompts = {};
async function launch(label, ref, button) {
  await page.goto(`${APP}/code/${PROJECT}`);
  await page.getByRole('button', { name: new RegExp(`open ${ref} `, 'i') }).click();
  const popup = context.waitForEvent('page');
  await page.getByRole('dialog').getByRole('button', { name: button }).click();
  const tab = await popup;
  await tab.waitForURL('https://claude.ai/**');
  prompts[label] = new URL(tab.url()).searchParams.get('q');
  await tab.close();
}
await launch('refinement', 'ALF-11', /^refine/i);
// Launching moves a story on, so put ALF-11 back before its other button.
await seed(stories);
await launch('skip-refinement', 'ALF-11', /skip to development/i);
await launch('spike, filed with no notes', 'ALF-12', /run spike/i);
await launch('bug, filed with no session id', 'ALF-13', /fix bug/i);
await launch('implementation', 'ALF-14', /^implement/i);
await launch('bug, the owner’s own', 'ALF-15', /fix bug/i);
await page.goto(`${APP}/code/${PROJECT}`);
await page.getByRole('button', { name: 'Epic actions' }).first().click();
const [epicTab] = await Promise.all([
  context.waitForEvent('page'),
  page.getByRole('menuitem', { name: /implement/i }).click(),
]);
await epicTab.waitForURL('https://claude.ai/**');
prompts['epic implementation'] = new URL(epicTab.url()).searchParams.get('q');

for (const [label, prompt] of Object.entries(prompts)) {
  console.log(`\n=== ${label}: how it ends`);
  console.log(prompt.split('\n\n').at(-1).trim());
  const override = prompt.match(/If the ticket context below says otherwise[^.]*\./)?.[0];
  if (prompt.includes('ONE round of adversarial review')) console.log(`--- may its ticket context change the review? ${override ?? '(no such sentence)'}`);
  console.log(`--- out-of-scope bugs: ${prompt.match(/[^.:;]*[:;]?[^.:;]*file_code_ticket[^.]*\./)?.[0].trim() ?? '(no instruction)'}`);
}
await browser.close();
