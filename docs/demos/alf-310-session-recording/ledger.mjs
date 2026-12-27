// The server half, end to end, on a throwaway Postgres with every migration applied: a session
// records itself, the Worker's real daily tick reads a pricing page and prices it, and a backfill
// arrives afterwards. Only the network is stubbed: the pricing page is the committed fixture, and
// the Worker's two price calls go to the throwaway database.
//
//   node --no-warnings --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-310-session-recording/ledger.mjs
import { readFileSync } from 'node:fs';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import worker, { RETENTION_CRON } from '../../../workers/src/index.ts';
import { PRICING_URL } from '../../../workers/src/pricing/refresh.ts';

const read = (file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const contract = JSON.parse(read('tools/session-ledger/src/hook/__fixtures__/recorded-row.json'));
const fixturePage = read('workers/src/pricing/__fixtures__/pricing-2026-09-24.md');
const sonnetRow =
  '| Claude Sonnet 5.5 | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.10 / MTok | $10 / MTok |';
const laterPage = fixturePage.replace(/\| Claude Haiku 3\.5 .*\n/, (row) => `${row}${sonnetRow}\n`);

const cluster = await startCluster();
const db = new pg.Client(cluster);
const say = (text) => process.stdout.write(`${text}\n`);

async function asService(sql, values) {
  await db.query('set role service_role');
  try {
    return (await db.query(sql, values)).rows;
  } finally {
    await db.query('reset role');
  }
}

async function row(columns) {
  const [found] = await asService(`select ${columns} from code_sessions where session_id = $1`, [
    contract.session_id,
  ]);
  for (const [column, value] of Object.entries(found)) {
    say(`  ${column.padEnd(14)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
}

let page = fixturePage;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === PRICING_URL) return new Response(page);
  if (url.includes('/model_price_history')) {
    return Response.json(
      await asService(
        'select effective_from, rates from model_price_history order by effective_from desc limit 1',
      ),
    );
  }
  if (url.includes('/rpc/append_model_prices')) {
    const { p_rates, p_source } = JSON.parse(init.body);
    return Response.json(
      await asService('select * from append_model_prices($1::jsonb, $2)', [
        JSON.stringify(p_rates),
        p_source,
      ]),
    );
  }
  return Response.json(0); // the tick's other units, not shown here
};

const env = { SUPABASE_URL: 'http://db.demo', SUPABASE_SERVICE_ROLE_KEY: 'demo' };
const real = { log: console.log, error: console.error };
async function dailyTick() {
  const keep = (text) => {
    if (String(text).startsWith('model prices:')) {
      say(String(text).replace(/kept \d{4}-\d{2}-\d{2}/, 'kept <date of the last append>'));
    }
  };
  console.log = keep;
  console.error = keep;
  await worker.scheduled({ cron: RETENTION_CRON }, env, {});
  Object.assign(console, real);
}

try {
  await db.connect();
  await bootstrapSupabase(db);
  await applyMigrations(db);

  say('# 1. the hook writes, before alfred has any prices');
  await asService('select * from record_code_session($1::jsonb)', [JSON.stringify(contract)]);
  await row('prompt_source, ref, output_tokens, subagent_count, cost_usd, warnings');

  say('\n# 2. first daily tick: the 2026-09-24 page lacks claude-sonnet-5-5, one of the subagents');
  await dailyTick();
  await row('cost_usd, warnings');

  say('\n# 3. next day the page lists it: its launch price reaches back to this session');
  page = laterPage;
  await dailyTick();
  await row('cost_usd, warnings');

  say('\n# 4. nothing changed');
  await dailyTick();

  say('\n# 5. a page with a cache read priced above input is refused');
  page = laterPage.replace(/(\| Claude Opus 5 .*)\$0\.50 \/ MTok/, (_, start) => `${start}$6 / MTok`);
  await dailyTick();
  await row('cost_usd');

  say('\n# 6. the backfill arrives with its own guesses, and the PR outcome only it knows');
  await asService('select * from upsert_code_sessions($1::jsonb)', [
    JSON.stringify([
      {
        session_id: contract.session_id,
        repo: contract.repo,
        model: 'claude-opus-5-5',
        cost_usd: 99,
        output_tokens: 1,
        prompt: 'a prompt rebuilt from history',
        prompt_source: 'reconstructed',
        launch_lane: 'implementation',
        pr_number: 7,
        pr_state: 'merged',
        warnings: ['builder_changed_near_start'],
      },
    ]),
  ]);
  await row("split_part(prompt, E'\\n', 1) as prompt, output_tokens, cost_usd");
  await row('launch_lane, pr_number, pr_state, warnings');
} finally {
  await db.end();
  cluster.stop();
}
