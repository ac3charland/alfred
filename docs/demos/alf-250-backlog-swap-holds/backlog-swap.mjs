// Drive the real Backlog: ALF-1 is nudged Down twice in one burst while the server's answers are
// held back, then the answers (and a realtime echo of the swap's own row writes) arrive late.
// Prints the on-screen order after every step and saves a screenshot of each.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { chromium } from '@playwright/test';

import {
  installRealtimeStub,
  pushRowUpdate,
  waitForRealtimeJoin,
} from '../../../frontend/e2e/support/realtime.ts';

// Screenshots go outside the repo; the demo doc embeds copies of the ones it shows.
const SHOTS = path.join(tmpdir(), 'alf-250-shots');
mkdirSync(SHOTS, { recursive: true });
const { APP_URL, MOCK_URL } = process.env;
const at = '2026-01-01T00:00:00.000Z';
const project = {
  id: 'p1', created_at: at, name: 'Alfred', key: 'ALF', repo_owner: 'ac3charland',
  repo_name: 'alfred', github_url: null, ref_seq: 4, description: null, color: null,
};
const epic = {
  id: 'e1', created_at: at, project_id: 'p1', name: 'Bug Fixes', notes: null, ref_number: 9,
  ref: 'ALF-9', archived_at: null, spec_path: null, spec_sha: null, spec_markdown: null,
  refinement_pr_url: null,
};
const titles = ['Nudge me down', 'Second story', 'Third story', 'Fourth story'];
const items = titles.map((title, i) => ({
  id: `i${String(i + 1)}`, created_at: at, title, notes: null, source_url: null, raw_capture: title,
  item_type: 'code', status: 'active', due_date: null, completed_at: null, folder_id: null,
  dispatched_at: null, parent_id: null, intended_project_id: null, intended_epic_id: null,
  occurrence_index: null, priority: null, recurrence: null, recurrence_series_id: null,
  sort_order: i, classified_at: null, classified_provider: null, classified_model: null,
  classified_prompt_version: null, classified_guess: null, classify_attempts: 0,
  weekly_plan_id: null,
}));
const sidecar = (n, priority) => ({
  item_id: `i${String(n)}`, project_id: 'p1', epic_id: 'e1', ref_number: n, ref: `ALF-${String(n)}`,
  factory_state: 'needs_refinement', lane: 'human', spec_path: null, spec_sha: null,
  spec_markdown: null, refinement_pr_url: null, implementation_pr_url: null, blocked_reason: null,
  blocked_from: null, requires_refinement: true, done_at: null, created_at: at, updated_at: at,
  priority,
});

await fetch(`${MOCK_URL}/__mock__/reset`, { method: 'POST' });
await fetch(`${MOCK_URL}/__mock__/seed`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    projects: [project], epics: [epic], items, codeItems: [1, 2, 3, 4].map((n) => sidecar(n, n)),
  }),
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 420 } });
await page.goto(`${APP_URL}/login`);
await page.getByLabel('Email').fill('demo@alfred.test');
await page.getByLabel('Password').fill('demo-password-123');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL(`${APP_URL}/`);

// Hold every reorder request until the script lets it through, like a slow network.
const held = [];
await page.route('**/api/code/reorder', (route) => {
  held.push(route);
});
await installRealtimeStub(page);
await page.goto(`${APP_URL}/code/backlog`);
await waitForRealtimeJoin(page, 'code_items');
const rows = page.getByRole('listitem');
await rows.nth(3).waitFor();

let shot = 0;
async function show(label) {
  await page.waitForTimeout(400); // let the FLIP animation settle before reading the order
  const order = await rows.evaluateAll((els) =>
    els.map((el) => el.textContent.match(/ALF-\d+/)?.[0]),
  );
  shot += 1;
  await page.screenshot({ path: path.join(SHOTS, `step-${String(shot)}.png`) });
  console.log(`${label.padEnd(58)} ${order.join(' → ')}`);
}
async function release() {
  const route = held.shift();
  const answered = page.waitForResponse('**/api/code/reorder');
  await route.continue();
  await answered;
}

await show('seeded');
const down = page.getByRole('button', { name: 'Move ALF-1 down' });
await down.click();
await down.click();
await page.waitForTimeout(500); // past the 200 ms debounce: the burst's first swap is sent
await show('Down ×2 (both swaps on screen, none answered)');
// While the first swap is in flight, its row writes stream back — the old RPC parked ALF-1
// above every story before landing it.
await pushRowUpdate(page, 'code_items', sidecar(1, 0));
await show('realtime: ALF-1 parked at rank 0 mid-swap');
await release();
await show("1st swap answered (ALF-1 at 2 — already stale)");
await release();
await show('2nd swap answered');
await page.reload();
await rows.nth(3).waitFor();
await show('after a full reload (the server order)');
await browser.close();
