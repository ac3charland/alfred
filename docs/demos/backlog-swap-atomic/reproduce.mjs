// Reproduce the Backlog nudge defects (ALF-250), and show 0042 clearing them.
//
// Stands up the same throwaway Postgres the integration suite uses, TWICE: once without 0042,
// once with it. Each run seeds four stories, records every row version the swap RPC writes (what
// Supabase realtime broadcasts to every open tab), then fires two overlapping nudges on one story
// — the second sent while the first is still uncommitted, as a second click burst does.
//
//   node docs/demos/backlog-swap-atomic/reproduce.mjs
//
// No credentials, no network: the cluster is created and torn down here.
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const EPIC = '22222222-2222-4222-8222-222222222222';

const backlog = async (client) => {
  const { rows } = await client.query(`select ref, priority from code_items order by priority`);
  return rows.map((r) => `${r.ref}=${String(r.priority)}`).join('  ');
};

async function run(label, include) {
  const cluster = await startCluster();
  const config = {
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  };
  const client = new pg.Client(config);
  console.log(`\n── ${label} ──`);
  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client, undefined, include);
    await client.query(
      `insert into projects (id, key, name, repo_owner, repo_name)
         values ($1, 'ALF', 'Alfred', 'ac3charland', 'alfred')`,
      [PROJECT],
    );
    await client.query(
      `insert into epics (id, project_id, name, ref_number, ref)
         values ($1, $2, 'Epic', 1, 'ALF-1')`,
      [EPIC, PROJECT],
    );
    for (const title of ['one', 'two', 'three', 'four'])
      await client.query(`select create_code_story($1, $2, $3)`, [PROJECT, EPIC, title]);
    await client.query(`create table writes (n serial, ref text, priority float8)`);
    await client.query(`create function log_write() returns trigger language plpgsql as $$
      begin insert into writes (ref, priority) values (new.ref, new.priority); return new; end $$`);
    await client.query(`create trigger log_write after update on code_items
      for each row execute function log_write()`);
    console.log(`  Backlog:               ${await backlog(client)}`);

    // One nudge: ALF-4 down past ALF-3.
    await client.query(`select swap_code_priority('ALF-4', 'ALF-3')`);
    const { rows } = await client.query(`select ref, priority from writes order by n`);
    console.log(
      `  one swap broadcasts:   ${rows.map((r) => `${r.ref}→${String(r.priority)}`).join(', ')}`,
    );
    console.log(`  Backlog:               ${await backlog(client)}`);

    // Two overlapping nudges on ALF-4: down past ALF-2 (left uncommitted), then on past ALF-1 —
    // the second sent before the first commits.
    const first = new pg.Client(config);
    const second = new pg.Client(config);
    await first.connect();
    await second.connect();
    await first.query('begin');
    await first.query(`select swap_code_priority('ALF-4', 'ALF-2')`);
    const overlapping = second.query(`select swap_code_priority('ALF-4', 'ALF-1')`).then(
      () => 'OK',
      (error) => `${error.code} ${error.message}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    await first.query('commit');
    console.log(`  overlapping 2nd swap:  ${await overlapping}`);
    console.log(`  Backlog:               ${await backlog(client)}`);
    await first.end();
    await second.end();
  } finally {
    await client.end();
    cluster.stop();
  }
}

await run('migrations before this branch (through 0041)', (file) => !file.includes('0042_'));
await run('every migration, 0042 included', () => true);
