// The whole chain on a throwaway Postgres, with no network: the hook's dry-run row is recorded,
// the Worker's real price refresh reads a committed copy of the pricing page, and a backfill
// lands on top. The only stand-in is `fetch`, which answers the page from a fixture and turns the
// Worker's two REST calls into SQL.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { priceRefreshLine, runPriceRefresh } from '../../../workers/src/pricing/refresh.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const fixture = (name) =>
  readFileSync(path.join(root, 'workers/src/pricing/__fixtures__', name), 'utf8');

// The hook's own row for the fixture transcript, with real model ids in place of invented ones.
const scratch = mkdtempSync(path.join(os.tmpdir(), 'alf-310-demo-'));
const row = JSON.parse(
  execFileSync('node', ['tools/session-ledger/src/hook/cli.ts', 'stop', '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify({
      transcript_path: 'tools/session-ledger/src/hook/__fixtures__/session.jsonl',
    }),
    env: {
      PATH: process.env.PATH,
      TMPDIR: scratch,
      CLAUDE_PROJECT_DIR: root,
      CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Demo',
      ALFRED_BASE_URL: 'alfred.invalid',
    },
  })
    .replaceAll('claude-opus-9', 'claude-opus-5-5')
    .replaceAll('claude-haiku-9', 'claude-haiku-4-5'),
);
rmSync(scratch, { recursive: true, force: true });

const cluster = await startCluster();
const db = new pg.Client(cluster);
try {
  await db.connect();
  await bootstrapSupabase(db);
  await applyMigrations(db);

  const show = async (title) => {
    const { rows } = await db.query(
      `select cost_usd, output_tokens, subagent_count, served_model, model, prompt_source,
              pr_number, pr_state, warnings, split_part(prompt, E'\\n', 1) as prompt
         from code_sessions where session_id = 'session_01Demo'`,
    );
    console.log(`\n== ${title}\n${JSON.stringify(rows[0])}`);
  };

  let page = 'pricing-2026-09-24.md';
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('pricing.md')) {
      return new Response(page === undefined ? '# Pricing' : fixture(page));
    }
    if (String(url).includes('/rpc/append_model_prices')) {
      const { p_rates, p_source, p_tiered } = JSON.parse(init.body);
      const { rows } = await db.query('select * from append_model_prices($1, $2, $3)', [
        p_rates,
        p_source,
        p_tiered,
      ]);
      return Response.json(rows);
    }
    const { rows } = await db.query(
      'select effective_from, rates from model_price_history order by effective_from desc limit 1',
    );
    return Response.json(
      rows.map((r) => ({ ...r, effective_from: '2026-10-02T09:17:00+00:00' })),
    );
  };
  const env = { SUPABASE_URL: 'http://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'demo' };
  const refresh = async () => console.log(priceRefreshLine(await runPriceRefresh(env, new Date())));

  await db.query('select * from record_code_session($1)', [row]);
  await show('the hook records a turn before any price is known');

  console.log('\n== the daily tick, four times');
  await refresh();
  await refresh();
  page = undefined;
  await refresh();
  page = 'pricing-tiered.md';
  await refresh();
  await show('the same row, priced');

  await db.query('select * from upsert_code_sessions($1)', [
    JSON.stringify([
      {
        session_id: 'session_01Demo',
        repo: 'ac3charland/alfred',
        model: 'claude-opus-5-5',
        served_model: 'from-the-backfill',
        cost_usd: 999,
        output_tokens: 1,
        prompt: 'a rebuilt guess',
        prompt_source: 'reconstructed',
        pr_number: 7,
        pr_state: 'merged',
        warnings: [],
      },
    ]),
  ]);
  await show('after a backfill: recorded usage and prompt kept, PR fields filled');
} finally {
  await db.end();
  cluster.stop();
}
