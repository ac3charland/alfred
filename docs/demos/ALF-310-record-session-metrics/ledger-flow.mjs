/**
 * A recorded session's ledger row, end to end, against a REAL Postgres.
 *
 * Boots the database package's throwaway cluster and applies every migration as production does.
 * Then plays the three writers in the order they meet a real session: the hook's writes (through
 * `record_code_session`, with the contract stop body the hook assembles), the Worker's daily price
 * refresh (the real page parser over the committed pricing-page fixture, into
 * `append_model_prices`), and a backfill run (`upsert_code_sessions`).
 *
 * Every printed value is a stored column or a derived boolean, never a timestamp, so the output is
 * identical on every run and `demo -- verify` stays green.
 *
 * Run from the repo root: `node docs/demos/ALF-310-record-session-metrics/ledger-flow.mjs`
 */
import { readFileSync } from 'node:fs';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { parsePricingPage } from '../../../workers/src/pricing/page.ts';

const STOP = JSON.parse(
  readFileSync('tools/session-ledger/src/hook/__fixtures__/recorded-row.json', 'utf8'),
);
const PAGE = readFileSync('workers/src/pricing/__fixtures__/pricing-2026-12-27.md', 'utf8');
const START = {
  event: 'session-start',
  session_id: STOP.session_id,
  repo: STOP.repo,
  base_sha: 'a'.repeat(40),
  builder_sha: 'b'.repeat(40),
  session_created_at: '2026-10-03T09:12:40Z',
  warnings: [],
};

async function show(client, heading) {
  const { rows } = await client.query(
    `select prompt_source, left(prompt, 22) as prompt, jsonb_array_length(skills) as skills,
            base_sha = repeat('a', 40) as base_is_recorded, output_tokens, subagent_count,
            cost_usd, warnings, pr_number, pr_state, launch_lane,
            recorded_at is not null as recorded
       from code_sessions where session_id = $1`,
    [STOP.session_id],
  );
  console.log(`\n${heading}`);
  for (const [key, value] of Object.entries(rows[0] ?? {})) {
    console.log(`  ${key.padEnd(17)} ${JSON.stringify(value)}`);
  }
}

const cluster = await startCluster();
const client = new pg.Client({
  host: cluster.host,
  port: cluster.port,
  user: cluster.user,
  database: cluster.database,
});
try {
  await client.connect();
  await bootstrapSupabase(client);
  await applyMigrations(client);
  await client.query('set role service_role');

  for (const row of [START, STOP]) {
    await client.query('select * from record_code_session($1::jsonb)', [JSON.stringify(row)]);
  }
  await show(client, '1. The hook recorded start + one turn; the price history is still empty:');

  const parsed = parsePricingPage(PAGE, new Set());
  if (!parsed.ok) throw new Error(parsed.error);
  const { rows } = await client.query(
    `select appended, cardinality(changed) as models, repriced
       from append_model_prices($1::jsonb, 'https://platform.claude.com/docs/en/about-claude/pricing.md')`,
    [JSON.stringify(parsed.rates)],
  );
  console.log(`\n2. The daily refresh parses the page and appends it: ${JSON.stringify(rows[0])}`);
  await show(client, '   …and the recorded row is priced at the rates in effect for it:');

  await client.query('select * from upsert_code_sessions($1::jsonb)', [
    JSON.stringify([
      {
        session_id: STOP.session_id,
        repo: STOP.repo,
        prompt: 'a rebuilt guess at the prompt',
        prompt_source: 'reconstructed',
        skills: [],
        base_sha: 'c'.repeat(40),
        output_tokens: 999_999,
        cost_usd: 99,
        pr_number: 7,
        pr_state: 'merged',
        launch_lane: 'implementation',
        warnings: [],
      },
    ]),
  ]);
  await show(client, '3. A backfill run: recorded prompt, skills, base, usage and cost kept; PR fields filled:');
} finally {
  await client.end();
  cluster.stop();
}
