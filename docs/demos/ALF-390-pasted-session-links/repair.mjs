/**
 * The one-time repair, against a REAL Postgres: the rows sessions recorded before the record route
 * read through a paste wrapper, before and after `0065_repair_pasted_session_refs.sql`.
 *
 * Boots the database package's throwaway cluster, applies every migration exactly as production
 * does (0065 among them, on an empty table), seeds the rows, then runs 0065's SQL over them twice.
 *
 * Run from the repo root: `node docs/demos/ALF-390-pasted-session-links/repair.mjs`
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const pasted = (prompt) =>
  `\n\n<pasted_content id="5088">\n${prompt}\n</pasted_content id="5088">\n`;
const REFINEMENT = 'ALF-390: Session links\n\nYou are refining the ticket ALF-390. Produce a SPEC ONLY.';
const SPIKE = 'ALF-391: Spike\n\nYou are running a SPIKE for the ticket ALF-391.';

const ROWS = [
  ['1 pasted refinement', pasted(REFINEMENT), null, null],
  ['2 pasted spike', pasted(SPIKE), null, null],
  ['3 pasted by hand', pasted('ALF-12: have a look at this'), null, null],
  ['4 values already set', pasted(REFINEMENT), 'ALF-7', 'bug'],
  ['5 typed, then pasted', `do this:${pasted(REFINEMENT)}`, null, null],
  ['6 never pasted', REFINEMENT, null, null],
];

async function main() {
  const cluster = await startCluster();
  const client = new pg.Client({
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  });

  async function show(title) {
    const { rows } = await client.query(
      'select session_id, ref, launch_lane, prompt from code_sessions order by session_id',
    );
    console.log(title);
    for (const [index, row] of rows.entries()) {
      const unchanged = row.prompt === ROWS[index][1] ? 'prompt as seeded' : 'PROMPT CHANGED';
      console.log(
        `  ${row.session_id.padEnd(22)} ref ${String(row.ref).padEnd(8)} lane ${String(row.launch_lane).padEnd(11)} ${unchanged}`,
      );
    }
  }

  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client);
    for (const [id, prompt, ref, lane] of ROWS) {
      await client.query(
        `insert into code_sessions (session_id, repo, prompt, prompt_source, ref, launch_lane)
           values ($1, 'ac3charland/alfred', $2, 'recorded', $3, $4)`,
        [id, prompt, ref, lane],
      );
    }
    const repair = readFileSync(
      path.join(MIGRATIONS_DIR, '0065_repair_pasted_session_refs.sql'),
      'utf8',
    );
    await show('Before:');
    const first = await client.query(repair);
    await show(`\nAfter the migration (${String(first.rowCount)} rows updated):`);
    const second = await client.query(repair);
    console.log(`\nRun again: ${String(second.rowCount)} rows updated`);
  } finally {
    await client.end();
    cluster.stop();
  }
}

await main();
