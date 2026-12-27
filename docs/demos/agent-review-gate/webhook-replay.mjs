// Replays signed GitHub deliveries against the SHIPPING Worker entrypoint, with an in-memory
// `code_items` table standing in for PostgREST: it honours the `ref` and `factory_state` filters
// on each PATCH URL, so a guarded transition really does match, or miss, the story's current state.
import { register } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The Worker imports its siblings extensionless, which Node's type stripping won't resolve.
const HOOK = `
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('.') && !/\\.[cm]?[jt]s$/.test(specifier)) {
    const candidate = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
  }
  return next(specifier, context);
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK), import.meta.url);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { default: worker } = await import(resolve(root, 'workers/src/index.ts'));

const env = {
  GITHUB_WEBHOOK_SECRET: 'demo',
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
};

const stories = new Map();
let recorded; // the PR url column the latest PATCH wrote, if any
globalThis.fetch = async (input, init) => {
  const query = new URL(String(input)).searchParams;
  const ref = query.get('ref').replace('eq.', '');
  const allowed = query.get('factory_state')?.replace(/^in\.\(|\)$/g, '').split(',');
  const story = stories.get(ref);
  if (story === undefined || (allowed && !allowed.includes(story.factory_state))) {
    return Response.json([]);
  }
  const patch = JSON.parse(init.body);
  recorded = Object.keys(patch).find((column) => column.endsWith('_pr_url'));
  Object.assign(story, patch);
  return Response.json([story]);
};

async function sign(body) {
  const bytes = (text) => new TextEncoder().encode(text);
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', bytes('demo'), algorithm, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, bytes(body));
  return `sha256=${Buffer.from(mac).toString('hex')}`;
}

async function deliver(refs, phase, action, { draft, merged = false } = {}) {
  const body = JSON.stringify({
    action,
    pull_request: {
      body: ['```alfred', `alfred-ticket: ${refs.join(', ')}`, `phase: ${phase}`, '```'].join('\n'),
      html_url: 'https://github.com/ac3charland/alfred/pull/63',
      merged,
      draft,
      merge_commit_sha: null,
      head: { repo: { full_name: 'ac3charland/alfred' } },
    },
    repository: { full_name: 'ac3charland/alfred' },
  });
  const request = new Request('https://worker.example/github/webhook', {
    method: 'POST',
    body,
    headers: { 'X-GitHub-Event': 'pull_request', 'X-Hub-Signature-256': await sign(body) },
  });
  const response = await worker.fetch(request, env, { waitUntil: () => undefined });
  return { status: response.status, answer: await response.json() };
}

/** Seed the stories, deliver each event in turn, and print where every story stands after it. */
async function scenario(title, seed, phase, events) {
  stories.clear();
  for (const [ref, state] of Object.entries(seed)) stories.set(ref, { ref, factory_state: state });
  const board = () => [...stories.values()].map((s) => `${s.ref} ${s.factory_state}`).join(', ');
  console.log(`\n${title}\n  ${'start'.padEnd(34)} ${board()}`);
  for (const [action, options] of events) {
    recorded = undefined;
    const { status, answer } = await deliver(Object.keys(seed), phase, action, options);
    const flags = Object.entries(options ?? {}).map(([k, v]) => `${k}: ${v}`);
    const label = [action, ...flags].join(' · ');
    const matched = answer.tickets ? `matched [${answer.tickets.join(', ')}]` : answer.ignored;
    console.log(`  ${label.padEnd(34)} ${board()}   (${status}, ${matched}${recorded ? `, ${recorded} recorded` : ''})`);
  }
}

const dev = { 'ALF-301': 'in_development' };
await scenario('The gate: draft, reviewed, handed back, merged', dev, 'implementation', [
  ['opened', { draft: true }],
  ['ready_for_review', { draft: false }],
  ['converted_to_draft', { draft: true }],
  ['ready_for_review', { draft: false }],
  ['closed', { merged: true }],
]);
await scenario('A PR that opens ready has no gate', dev, 'implementation', [
  ['opened', { draft: false }],
]);
await scenario('A payload with no draft field reads as ready', dev, 'implementation', [['opened']]);
await scenario('A draft closed unmerged', dev, 'implementation', [
  ['opened', { draft: true }],
  ['closed', { merged: false }],
]);
await scenario('Marked ready, but delivered after the merge', { 'ALF-301': 'done' }, 'implementation', [
  ['ready_for_review', { draft: false }],
]);
await scenario('A blocked story stays blocked', { 'ALF-301': 'blocked' }, 'implementation', [
  ['ready_for_review', { draft: false }],
  ['converted_to_draft', { draft: true }],
]);
await scenario(
  'One PR, several stories: the guard applies to each',
  { 'ALF-301': 'in_agent_review', 'ALF-302': 'in_agent_review', 'ALF-303': 'blocked' },
  'implementation',
  [['ready_for_review', { draft: false }]],
);
const flips = [
  ['opened', { draft: true }],
  ['ready_for_review', { draft: false }],
  ['converted_to_draft', { draft: true }],
];
await scenario('A spike PR ignores the draft flag', dev, 'spike', flips);
await scenario('So does a refinement PR', { 'ALF-301': 'in_refinement' }, 'refinement', flips);
const epic = { 'ALF-12': '(an epic has no state)' };
await scenario('And an epic-refinement PR', epic, 'epic-refinement', flips);
await scenario('And an epic-implementation PR', epic, 'epic-implementation', flips);
