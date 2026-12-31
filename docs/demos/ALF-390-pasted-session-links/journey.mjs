#!/usr/bin/env node
/**
 * Pasted launches against the real Next app booted by `with-app.sh`. Every session write goes to
 * the real record route in the shape the hook sends it: a pasted prompt wrapped in
 * `<pasted_content>` tags, and therefore no `ref`, since the hook finds none at its start.
 *
 *   1. A spec in review and a merged spike, neither PR naming a session: no link on either row.
 *   2. A pasted refinement launch's first-prompt write, then a pasted spike's: the ticket and both
 *      rows link them.
 *   3. (skipped when the second argument is `links`) a pasted hand-written prompt, the other prompt
 *      shapes, and the two launch prompts the app itself prefills.
 *
 * REAL: the record route, its prompt reading, the shell layout's seed read, the Reader rows, the
 * story detail and the launch buttons. STOOD UP LOCALLY: Supabase, as the E2E harness's in-memory
 * mock, which mirrors the RPC's column ownership but has no realtime socket, so pages are reloaded.
 */
import path from 'node:path';
import process from 'node:process';

import { chromium } from 'playwright';

const APP = process.env.APP_URL;
const MOCK = process.env.MOCK_URL;
const [SHOTS, SCOPE] = process.argv.slice(2);
const LEDGER = { 'Content-Type': 'application/json', Authorization: 'Bearer mock_ledger_key' };
const REPO = 'ac3charland/alfred';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const EPIC = '22222222-2222-4222-8222-222222222222';
const SPEC_TITLE = 'Session links for pasted launches';
const SPIKE_TITLE = 'Spike: how does the CLI wrap a paste?';

const item = (n) => `33333333-3333-4333-8333-000000000${String(n)}`;
const STORIES = [
  [390, SPEC_TITLE, 'in_refinement'],
  [391, SPIKE_TITLE, 'done'],
  [392, 'Show the retry count', 'needs_refinement'],
  [393, 'Spike: can a Worker call itself?', 'needs_refinement'],
];

const pasted = (prompt, id = '5088') =>
  `\n\n<pasted_content id="${id}">\n${prompt}\n</pasted_content id="${id}">\n`;
const REFINEMENT = `ALF-390: ${SPEC_TITLE}\n\nYou are refining the ticket ALF-390. Produce a SPEC ONLY.`;
const SPIKE = `ALF-391: ${SPIKE_TITLE}\n\nYou are running a SPIKE for the ticket ALF-391. Produce a FINDINGS DOCUMENT ONLY.`;

async function post(url, body, headers = { 'Content-Type': 'application/json' }) {
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${url}: ${String(response.status)} ${text}`);
  return text === '' ? undefined : JSON.parse(text);
}

async function stored(sessionId) {
  const state = await (await fetch(`${MOCK}/__mock__/state`)).json();
  return state.codeSessions.find((s) => s.session_id === sessionId);
}

/** One hook write, without a ref, then what the route left in the row. */
async function record(label, sessionId, prompt, event = 'prompt') {
  await post(
    `${APP}/api/code/sessions/record`,
    { event, session_id: sessionId, repo: REPO, prompt, warnings: [] },
    LEDGER,
  );
  const row = await stored(sessionId);
  console.log(
    `${label}\n  ref ${JSON.stringify(row.ref)} · lane ${JSON.stringify(row.launch_lane)}` +
      ` · stored prompt is the one sent: ${String(row.prompt === prompt)}`,
  );
  return row;
}

async function start(sessionId, createdAt) {
  await post(
    `${APP}/api/code/sessions/record`,
    { event: 'session-start', session_id: sessionId, repo: REPO, session_created_at: createdAt, warnings: [] },
    LEDGER,
  );
}

await post(`${MOCK}/__mock__/seed`, {
  projects: [{ id: PROJECT, name: 'Alfred', key: 'ALF', repo_owner: 'ac3charland', repo_name: 'alfred' }],
  epics: [{ id: EPIC, project_id: PROJECT, name: 'Reader', ref_number: 232, ref: 'ALF-232' }],
  items: STORIES.map(([n, title]) => ({ id: item(n), title, item_type: 'code' })),
  codeItems: STORIES.map(([n, , factory_state]) => ({
    item_id: item(n),
    project_id: PROJECT,
    epic_id: EPIC,
    ref_number: n,
    ref: `ALF-${String(n)}`,
    factory_state,
  })),
  projectDocs: [
    {
      project_id: PROJECT,
      item_id: item(390),
      kind: 'spec',
      path: 'docs/specs/ALF-390.html',
      state: 'in_review',
      pr_url: 'https://github.com/ac3charland/alfred/pull/520',
      body: '<h1>Spec</h1>',
      gist: 'A session started from a pasted prompt is linked from its spec row and its ticket.',
      landed_at: '2026-12-30T17:20:00Z',
    },
    {
      project_id: PROJECT,
      item_id: item(391),
      kind: 'spike',
      path: 'docs/spikes/ALF-391.html',
      body: '<h1>Findings</h1>',
      gist: 'Claude Code wraps a paste in tags before its hooks see it.',
      summary_state: 'done',
      landed_at: '2026-12-29T15:00:00Z',
    },
  ],
});

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 2 });
// The launch buttons open claude.ai; keep the request local and read its URL.
await context.route('https://claude.ai/**', (route) => route.fulfill({ body: '' }));
const page = await context.newPage();
await page.goto(`${APP}/login`);
await page.getByLabel('Email').fill(process.env.E2E_USER_EMAIL);
await page.getByLabel('Password').fill(process.env.E2E_USER_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL(`${APP}/`);

const settle = () => page.waitForTimeout(600);

async function sessionLinks(scope) {
  return scope.getByRole('link').evaluateAll((all) =>
    all
      .filter((a) => a.href.startsWith('https://claude.ai/code/'))
      .map((a) => `${a.textContent.trim()} → ${a.href}`),
  );
}

async function shootRows(name) {
  await page.goto(`${APP}/reader/docs`);
  await page.getByTestId('doc-row').first().waitFor();
  await settle();
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  for (const row of await page.getByTestId('doc-row').all()) {
    const ref = /ALF-\d+/.exec(await row.textContent())?.[0];
    console.log(`${name}: the ${ref} row's session links ${JSON.stringify(await sessionLinks(row))}`);
  }
}

async function shootTicket(name) {
  await page.goto(`${APP}/code/${PROJECT}`);
  await page.getByRole('button', { name: /open ALF-390/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await settle();
  await dialog.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  console.log(`${name}: ALF-390's session links ${JSON.stringify(await sessionLinks(dialog))}`);
}

await shootRows('rows-before-launch');

await start('session_01PastedSpec', '2026-12-30T17:01:00Z');
await record(
  'a pasted refinement launch, first prompt, no stop yet',
  'session_01PastedSpec',
  pasted(REFINEMENT),
);
await shootTicket('ticket');

await start('session_01PastedSpike', '2026-12-29T14:30:00Z');
await record('a pasted spike launch, first prompt', 'session_01PastedSpike', pasted(SPIKE));
await shootRows('rows');

if (SCOPE !== 'links') {
  await start('session_01ByHand', '2026-12-30T18:45:00Z');
  await record(
    'a pasted hand-written prompt',
    'session_01ByHand',
    pasted('ALF-390: have another look at the open questions'),
  );
  await shootTicket('ticket-by-hand');

  console.log('');
  await record('the same refinement launch, arriving unwrapped', 'session_01Raw', REFINEMENT);
  await record(
    'launch notes that quote a paste tag',
    'session_01Quoted',
    pasted(`${REFINEMENT}\n\nNotes: the hook saw <pasted_content id="5088"> and </pasted_content id="5088">.`),
  );
  await record(
    'two pastes: a spike launch, then a refinement launch',
    'session_01Two',
    `${pasted(SPIKE, 'aaaa')}${pasted(REFINEMENT, 'bbbb')}`,
  );
  await record('typed text, then a paste', 'session_01Typed', `do this:${pasted(REFINEMENT)}`);

  // A session an unfixed server recorded: the prompt is stored, the ref and lane are blank.
  await post(`${MOCK}/rest/v1/code_sessions`, {
    session_id: 'session_01Running',
    repo: REPO,
    prompt: pasted(REFINEMENT),
    prompt_source: 'recorded',
    ref: null,
    launch_lane: null,
    skills: [],
    warnings: [],
  });
  const blank = await stored('session_01Running');
  console.log(
    `already running at deploy, before its next turn ends\n  ref ${JSON.stringify(blank.ref)} · lane ${JSON.stringify(blank.launch_lane)}`,
  );
  await record('…after the next stop', 'session_01Running', pasted(REFINEMENT), 'stop');

  console.log('');
  for (const [ref, button] of [
    ['ALF-392', 'Refine in Claude Code'],
    ['ALF-393', 'Spike in Claude Code'],
  ]) {
    await page.goto(`${APP}/code/${PROJECT}`);
    await page.getByRole('button', { name: new RegExp(`open ${ref}`, 'i') }).click();
    const popup = context.waitForEvent('page');
    await page.getByRole('dialog').getByRole('button', { name: button }).click();
    const opened = await popup;
    await opened.waitForURL(/claude\.ai/);
    const prompt = new URL(opened.url()).searchParams.get('q');
    const lines = prompt.split('\n');
    const at = lines.findIndex((line) => line.startsWith('End the PR description'));
    console.log(`${ref} · ${button} prefills, after the alfred block:`);
    console.log(lines.slice(at - 6, at + 1).join('\n'));
    await opened.close();
  }
}

await browser.close();
