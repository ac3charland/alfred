// Replays signed GitHub deliveries against the shipping Worker entrypoint, with one in-memory
// ticket standing in for PostgREST, and prints the ticket after each.
import { createHmac } from 'node:crypto';
import { register } from 'node:module';
import path from 'node:path';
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { default: worker } = await import(path.resolve(root, 'workers/src/index.ts'));

const OWN = 'ac3charland/alfred';
const env = {
  GITHUB_WEBHOOK_SECRET: 'demo',
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
};

let ticket;
let requests;
globalThis.fetch = async (_url, init) => {
  requests += 1;
  Object.assign(ticket, JSON.parse(init.body));
  return Response.json([ticket]);
};

async function deliver({ phase, action, from, number, merged = false }) {
  const body = JSON.stringify({
    action,
    pull_request: {
      body: ['```alfred', 'alfred-ticket: ALF-42', `phase: ${phase}`, '```'].join('\n'),
      html_url: `https://github.com/${OWN}/pull/${number}`,
      merged,
      draft: false,
      merge_commit_sha: null,
      head: { repo: from === null ? null : { full_name: from } },
    },
    repository: { full_name: OWN },
  });
  const signature = createHmac('sha256', 'demo').update(body).digest('hex');
  const request = new Request('https://worker.example/github/webhook', {
    method: 'POST',
    body,
    headers: { 'X-GitHub-Event': 'pull_request', 'X-Hub-Signature-256': `sha256=${signature}` },
  });
  requests = 0;
  const response = await worker.fetch(request, env, { waitUntil: () => undefined });
  return `${response.status} ${await response.text()}`;
}

async function scenario(title, start, events) {
  ticket = { ref: 'ALF-42', ...start };
  const show = () =>
    `ALF-42 is ${ticket.factory_state}, its PR link ${ticket.implementation_pr_url ?? 'none'}`;
  console.log(`\n${title}\n  before: ${show()}`);
  for (const event of events) {
    const answer = await deliver(event);
    const whose = event.from === null ? 'deleted fork' : event.from;
    console.log(`  ${event.phase} PR ${event.number} ${event.action} from ${whose}`);
    console.log(`    answered ${answer}, database requests: ${requests}`);
    console.log(`    ${show()}`);
  }
}

const review = {
  factory_state: 'ready_for_review',
  implementation_pr_url: `https://github.com/${OWN}/pull/60`,
};
const fork = 'stranger/alfred';

await scenario("A stranger's PR names a ticket that is in review", review, [
  { phase: 'implementation', action: 'opened', from: fork, number: 666 },
  { phase: 'implementation', action: 'closed', from: fork, number: 666 },
]);
await scenario('The other phases', review, [
  { phase: 'spike', action: 'opened', from: fork, number: 667 },
  { phase: 'refinement', action: 'closed', from: fork, number: 668 },
]);
await scenario('The stranger deletes the fork, which closes the PR', review, [
  { phase: 'implementation', action: 'closed', from: null, number: 666 },
]);
await scenario("Your own PR, from the repo's own branch", { factory_state: 'in_development' }, [
  { phase: 'implementation', action: 'opened', from: OWN, number: 70 },
  { phase: 'implementation', action: 'closed', from: OWN, number: 70, merged: true },
]);
