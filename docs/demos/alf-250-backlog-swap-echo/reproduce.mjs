// Show what one Backlog chevron swap broadcasts to the open browser, before and after 0042.
//
// Every code_items UPDATE streams to the Backlog over Supabase realtime (0003), and the store
// applies each one's priority. This stands up the integration suite's throwaway Postgres twice
// (migrations up to 0041, then with 0042), seeds three ranked stories, records every row write
// a swap makes with an AFTER UPDATE trigger, and prints them — i.e. what realtime would deliver.
//
//   node docs/demos/alf-250-backlog-swap-echo/reproduce.mjs
//
// No credentials, no network: the cluster is created and torn down here.
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const EPIC = '22222222-2222-4222-8222-222222222222';

async function run(label, include) {
  const cluster = await startCluster();
  const client = new pg.Client({
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  });
  console.log(`\n── ${label} ──`);
  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client, undefined, include);
    await client.query(
      `insert into projects (id, key, name, repo_owner, repo_name)
         values ($1, 'ALF', 'Alfred', 'owner', 'alfred')`,
      [PROJECT],
    );
    await client.query(
      `insert into epics (id, project_id, name, ref_number, ref) values ($1, $2, 'Epic', 1, 'ALF-1')`,
      [EPIC, PROJECT],
    );
    for (const title of ['fourth', 'third', 'second', 'first']) {
      await client.query(`select create_code_story($1, $2, $3)`, [PROJECT, EPIC, title]);
    }
    const order = async () =>
      (await client.query(`select ref, priority from code_items order by priority`)).rows
        .map((r) => `${r.ref}@${String(r.priority)}`)
        .join('  ');
    console.log(`Backlog before:  ${await order()}`);

    await client.query(`create temp table writes (n serial, ref text, priority double precision)`);
    await client.query(
      `create function pg_temp.log_write() returns trigger language plpgsql as $$
       begin insert into writes (ref, priority) values (new.ref, new.priority); return new; end; $$`,
    );
    await client.query(
      `create trigger log_write after update of priority on code_items
       for each row execute function pg_temp.log_write()`,
    );
    const [top, next] = (await client.query(`select ref from code_items order by priority limit 2 offset 1`))
      .rows;
    console.log(`Click Down on ${top.ref} → swap_code_priority('${top.ref}', '${next.ref}')`);
    await client.query(`select swap_code_priority($1, $2)`, [top.ref, next.ref]);

    const finals = new Map(
      (await client.query(`select ref, priority from code_items`)).rows.map((r) => [
        r.ref,
        r.priority,
      ]),
    );
    const { rows } = await client.query(`select ref, priority from writes order by n`);
    console.log('Realtime UPDATEs the browser receives, in order:');
    for (const row of rows) {
      const note = finals.get(row.ref) === row.priority ? 'final rank' : 'TRANSIENT — not its final rank';
      console.log(`  ${row.ref} → ${String(row.priority)}   (${note})`);
    }
    console.log(`Backlog after:   ${await order()}`);
  } finally {
    await client.end().catch(() => {});
    cluster.stop();
  }
}

await run('BEFORE (migrations through 0041)', (file) => !file.includes('0042_'));
await run('AFTER (with 0042_swap_priority_single_write)', () => true);
