/**
 * What a realtime subscriber sees when the Backlog commits a chevron burst, against a REAL
 * Postgres.
 *
 * Boots the database package's throwaway cluster, applies every migration, seeds four stories
 * ranked 1..4, and logs every write to `code_items.priority` with a trigger — exactly the stream
 * logical replication hands the Backlog's realtime channel. Then commits the same burst (story 1
 * clicked Down three times) both ways: the old replay, one `swap_code_priority` per click, and
 * the new single `reorder_code_priorities` call. Each write prints with the slot it puts story 1
 * in, so a jump back up the list reads off the output. Finally, a replay of a burst against ranks
 * that have since moved, which the new RPC refuses.
 *
 * Output is ranks and slots only (no ids or timestamps), so `demo -- verify` stays byte-stable.
 *
 * Run from the repo root: `node docs/demos/backlog-reorder-burst/burst-writes.mjs`
 */
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const EPIC = '22222222-2222-2222-2222-222222222222';
const REFS = ['ALF-11', 'ALF-12', 'ALF-13', 'ALF-14'];

async function seed(client) {
  await client.query(`delete from code_items`);
  for (const [index, ref] of REFS.entries()) {
    const { rows } = await client.query(
      `insert into items (title, item_type) values ($1, 'code') returning id`,
      [`story ${ref}`],
    );
    await client.query(
      `insert into code_items (item_id, project_id, epic_id, ref_number, ref, priority)
         values ($1, $2, $3, $4, $5, $6)`,
      [rows[0].id, PROJECT, EPIC, 11 + index, ref, index + 1],
    );
  }
  await client.query(`truncate priority_writes`);
}

/** Print every logged write, with the slot (0 = top) it leaves ALF-11 in on a live subscriber. */
async function printWrites(client) {
  const { rows } = await client.query(`select ref, priority from priority_writes order by n`);
  // Replay the stream onto the starting ranks, the way the store patches each echo in.
  const ranks = new Map(REFS.map((ref, index) => [ref, index + 1]));
  for (const row of rows) {
    ranks.set(row.ref, row.priority);
    const slot = [...ranks.entries()]
      .sort((a, b) => a[1] - b[1])
      .findIndex(([ref]) => ref === 'ALF-11');
    console.log(`  ${row.ref} := ${String(row.priority).padStart(3)}   → ALF-11 shows in slot ${slot}`);
  }
}

async function main() {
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
    await client.query(
      `insert into projects (id, key, name, repo_owner, repo_name)
         values ($1, 'ALF', 'Alfred', 'ac3charland', 'alfred')`,
      [PROJECT],
    );
    await client.query(
      `insert into epics (id, project_id, name, ref_number, ref) values ($1, $2, 'Epic', 1, 'ALF-1')`,
      [EPIC, PROJECT],
    );
    await client.query(
      `create table priority_writes (n serial, ref text, priority double precision)`,
    );
    await client.query(`create function log_priority_write() returns trigger language plpgsql
      as $$ begin insert into priority_writes (ref, priority) values (new.ref, new.priority);
      return new; end; $$`);
    await client.query(`create trigger log_priority_write after update of priority on code_items
      for each row execute function log_priority_write()`);

    console.log('Start: ALF-11..ALF-14 ranked 1..4. The burst clicks ALF-11 Down three times.');
    console.log('Local (optimistic) order after the clicks: ALF-11 in slot 3.\n');

    await seed(client);
    console.log('BEFORE — one swap_code_priority per click, the stream realtime delivers:');
    for (const neighbour of ['ALF-12', 'ALF-13', 'ALF-14']) {
      await client.query(`select swap_code_priority('ALF-11', $1)`, [neighbour]);
    }
    await printWrites(client);

    await seed(client);
    console.log('\nAFTER — one reorder_code_priorities call with the burst’s final ranks:');
    await client.query(`select reorder_code_priorities($1, $2)`, [REFS, [4, 1, 2, 3]]);
    await printWrites(client);

    console.log('\nA burst computed against ranks that have since moved is refused, not applied:');
    const stale = await client
      .query(`select reorder_code_priorities($1, $2)`, [['ALF-11', 'ALF-12'], [2, 1]])
      .then(
        () => 'applied',
        (error) => `refused — ${error.message}`,
      );
    console.log(`  ${stale}`);
  } finally {
    await client.end();
    cluster.stop();
  }
}

await main();
