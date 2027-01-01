// Boots the app against the repo's in-memory Supabase mock and prints what went over the wire.
// Usage: node docs/demos/ALF-398/evidence.mjs journeys|weight [frontend directory]
// Every row is invented; the sign-in is the mock's built-in test user.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

import { chromium } from '@playwright/test';

const mode = process.argv[2] ?? 'journeys';
const app = path.resolve(process.argv[3] ?? 'frontend');
const appPort = process.env.APP_PORT ?? '3398';
const mockPort = process.env.MOCK_PORT ?? '54391';
const base = `http://localhost:${appPort}`;
const mock = `http://localhost:${mockPort}`;
const user = { email: 'demo@alfred.test', password: 'demo-password-123' };
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: mock,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_mock',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_mock',
  E2E_USER_EMAIL: user.email,
  E2E_USER_PASSWORD: user.password,
  MOCK_SUPABASE_PORT: mockPort,
};

const AT = '2026-01-01T00:00:00.000Z';
const P = '11111111-1111-4111-8111-111111111111';
const E = '22222222-2222-4222-8222-222222222222';
const id = (n) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
const project = {
  id: P, created_at: AT, name: 'Alfred', key: 'ALF', repo_owner: 'ac3charland', repo_name: 'alfred',
  github_url: null, ref_seq: 2000, description: null, color: null, cloud_environment: null,
  exclude_from_pr_ratio: false,
};
const epic = {
  id: E, created_at: AT, project_id: P, name: 'Importer rewrite', notes: null, ref_number: 1,
  ref: 'ALF-1', archived_at: null, spec_path: null, spec_sha: null, spec_markdown: null,
  refinement_pr_url: null,
};
const item = (n, title) => ({
  id: id(n), created_at: AT, title, notes: null, source_url: null, raw_capture: title,
  item_type: 'code', status: 'active', due_date: null, due_time: null, completed_at: null,
  folder_id: null, dispatched_at: null, parent_id: null, intended_project_id: null,
  intended_epic_id: null, occurrence_index: null, priority: null, recurrence: null,
  recurrence_series_id: null, sort_order: n, classified_at: null, classified_provider: null,
  classified_model: null, classified_prompt_version: null, classified_guess: null,
  classify_attempts: 0, weekly_plan_id: null, created_by_agent: false, source_session_id: null,
});
const code = (n, state, spec) => ({
  item_id: id(n), project_id: P, epic_id: E, ref_number: n, ref: `ALF-${n}`, factory_state: state,
  lane: 'human', spec_path: `docs/specs/ALF-${n}.html`, spec_sha: `sha-${n}`, spec_markdown: spec,
  refinement_pr_url: null, implementation_pr_url: null, blocked_reason: null, blocked_from: null,
  requires_refinement: true,
  done_at: state === 'done' ? `2026-01-0${n}T00:00:00.000Z` : null, created_at: AT, updated_at: `2026-01-0${state === 'done' ? n : 1}T00:00:00.000Z`, priority: n,
  priority_rev: 0,
});

const OPEN = [[2, 'Add the new importer', 'ready_for_dev'], [3, 'Validate uploaded files', 'in_development']];
const FINISHED = [
  [4, 'Retire the old importer', 'done'], [5, 'Archive import logs', 'done'],
  [6, 'Backfill import history', 'done'], [7, 'Document the CSV format', 'done'],
  [8, 'Sync with the old FTP server', 'abandoned'],
];

function seedFor() {
  if (mode === 'weight') {
    const numbers = Array.from({ length: 320 }, (_, index) => index + 2);
    return {
      projects: [project],
      epics: [epic],
      items: numbers.map((n) => item(n, `Invented ticket ${n}`)),
      codeItems: numbers.map((n) =>
        code(n, n <= 21 ? 'ready_for_dev' : 'done', `SPEC-TEXT-${n} ${'x'.repeat(50_000)}`),
      ),
    };
  }
  const all = [...OPEN, ...FINISHED];
  return {
    projects: [project],
    epics: [epic],
    items: all.map(([n, title]) => item(n, title)),
    codeItems: all.map(([n, , state]) => code(n, state, `<!doctype html><html><body><h1>SPEC-TEXT-${n}</h1></body></html>`)),
    projectDocs: [
      {
        id: '55555555-5555-4555-8555-555555555555', project_id: P, item_id: id(4), kind: 'spec',
        path: 'docs/specs/ALF-4.html', title: null, state: 'merged', pr_url: null,
        pr_updated_at: null, body: null, sha: 'sha-4', needs_fetch: false, session_id: null,
        landed_at: AT, read_at: null, seen_at: null, updated_since_seen: false, gist: null,
        action_items: [], sent_action_items: [], summary_state: 'none', attempts: 0,
        last_error: null, summarizing_since: null, model_called_at: null, summarized_at: null,
        model: null, prompt_version: null, created_at: AT,
      },
    ],
  };
}

const children = [];
function serve(command, args) {
  children.push(spawn(command, args, { cwd: app, env, stdio: 'ignore', detached: true }));
}
async function up(url) {
  for (let tries = 0; tries < 120; tries += 1) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`nothing answered at ${url}`);
}

const build = spawnSync('npm', ['run', 'build'], { cwd: app, env, stdio: 'ignore' });
if (build.status !== 0) throw new Error('build failed');
let browser;
try {
  serve('node', ['scripts/mock-supabase.mjs']);
  await up(`${mock}/__mock__/health`);
  serve('npm', ['run', 'start', '--', '-p', appPort]);
  await up(`${base}/login`);
  await fetch(`${mock}/__mock__/reset`, { method: 'POST' });
  const seeded = await fetch(`${mock}/__mock__/seed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(seedFor()),
  });
  if (!seeded.ok) throw new Error('seed failed');

  browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: base, viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${base}/`);

  let requests = [];
  let bodies = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^\/api\/(code|epics|reader)/.test(url.pathname))
      requests.push(`${request.method()} ${url.pathname}${url.search}`);
  });
  page.on('response', (response) => {
    if (/html|json|x-component/.test(response.headers()['content-type'] ?? ''))
      bodies.push(response.text().catch(() => ''));
  });
  const settle = async () => {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
  };
  const step = async (label, action) => {
    requests = [];
    await action();
    await settle();
    console.log(`${label}\n${requests.sort().map((line) => `    ${line}`).join('\n') || '    (no request)'}`);
  };
  const count = (text, marker) => text.split(marker).length - 1;

  if (mode === 'weight') {
    bodies = [];
    await page.goto('/code/backlog');
    await page.getByText('Invented ticket 2', { exact: true }).waitFor({ timeout: 60_000 });
    await settle();
    const all = (await Promise.all(bodies)).join('');
    console.log('320 invented tickets (20 open), 50 KB of spec each; hard load of /code/backlog');
    console.log(`HTML, JSON and server-component bodies: ${(Buffer.byteLength(all) / 1024 / 1024).toFixed(1)} MB`);
    console.log(`spec text in them: ${all.includes('SPEC-TEXT-') ? 'yes' : 'no'}`);
  } else {
    bodies = [];
    await step('hard load of /code/backlog', () => page.goto('/code/backlog'));
    const load = (await Promise.all(bodies)).join('');
    const inLoad = (rows) => rows.filter(([, title]) => load.includes(title));
    console.log(`    open ticket titles in the response bodies: ${inLoad(OPEN).length} of ${OPEN.length}`);
    console.log(`    finished ticket titles in the response bodies: ${inLoad(FINISHED).length} of ${FINISHED.length} (${inLoad(FINISHED).map(([n]) => `ALF-${n}, which has a Reader document`).join('; ')})`);
    console.log(`    spec text in the response bodies: ${count(load, 'SPEC-TEXT-') > 0 ? 'yes' : 'no'}`);

    const board = page.getByRole('region', { name: 'Done' });
    await step('first board visit', async () => {
      await page.getByRole('link', { name: /^Alfred/ }).click();
      await board.getByText('Document the CSV format').waitFor();
    });
    await step('Show more', () => board.getByRole('button', { name: /more/ }).click());
    await step('Show abandoned', () => page.getByRole('button', { name: 'Show abandoned' }).click());
    await step('to the Backlog', () => page.getByRole('link', { name: 'Backlog' }).click());
    await step('second board visit', () => page.getByRole('link', { name: /^Alfred/ }).click());

    const dialog = page.getByRole('dialog');
    const open = async () => {
      await page.getByText('Add the new importer').click();
      await page.frameLocator('iframe').getByText('SPEC-TEXT-2').waitFor();
    };
    await step('open ALF-2', open);
    await step('close it', async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    });
    await step('reopen ALF-2', open);
    await page.keyboard.press('Escape');

    const send = async (method, url, body) => {
      const reply = await page.evaluate(
        async (request) => {
          const response = await fetch(request.url, {
            method: request.method,
            ...(request.body && {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(request.body),
            }),
          });
          return { status: response.status, text: await response.text() };
        },
        { method, url, body },
      );
      const json = JSON.parse(reply.text);
      const first = Array.isArray(json) ? (json[0] ?? {}) : json;
      console.log(`${method} ${url} -> ${reply.status}${Array.isArray(json) ? `, ${json.length} rows (${json.map((row) => row.ref).sort().join(' ')})` : ''}`);
      console.log(`    keys: ${Object.keys(first).join(',')}`);
      console.log(`    spec_markdown or spec text in the reply: ${/spec_markdown|SPEC-TEXT/.test(reply.text) ? 'yes' : 'no'}`);
    };
    await send('GET', '/api/code');
    await send('GET', `/api/code?scope=finished&project=${P}`);
    await send('PATCH', '/api/code/ALF-2', { requires_refinement: false });
    await send('PATCH', `/api/epics/${E}`, { name: 'Importer rewrite' });
    await send('POST', '/api/code', {
      project_id: P, epic_id: E, title: 'Rate limit uploads', requires_refinement: true,
    });

    await page.route(/\/api\/reader\/docs\/[^/?]+/, (route) => route.abort());
    await page.goto('/reader/docs');
    await page.getByRole('button', { name: 'Read', exact: true }).first().click();
    await page.getByText('Retire the old importer').click();
    const href = await page.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href');
    console.log(`Open on GitHub, for the spec of a finished ticket: ${href}`);
  }
} finally {
  await browser?.close();
  for (const child of children) process.kill(-child.pid);
}
