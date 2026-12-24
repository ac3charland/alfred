// Demo: every row write one chevron swap makes — what realtime streams to an open Backlog —
// before (the 0014 sentinel swap) and after (0042), against a throwaway Postgres built from the
// repo's migrations.
import { readFileSync } from 'node:fs';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const EPIC = '33333333-3333-3333-3333-333333333333';

// The swap as 0014 defined it, lifted verbatim from that migration.
const migration0014 = readFileSync(`${MIGRATIONS_DIR}/0014_project_scoped_priority.sql`, 'utf8');
const sentinelSwap = migration0014.slice(
  migration0014.indexOf('create or replace function swap_code_priority'),
  migration0014.indexOf('grant execute on function swap_code_priority'),
);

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
  await applyMigrations(client, MIGRATIONS_DIR);
  await client.query(
    `insert into projects (id, key, name, repo_owner, repo_name)
       values ($1, 'ALF', 'Alfred', 'ac3charland', 'alfred')`,
    [PROJECT],
  );
  await client.query(
    `insert into epics (id, project_id, name, ref_number, ref) values ($1, $2, 'Bugs', 1, 'ALF-1')`,
    [EPIC, PROJECT],
  );
  for (const title of ['first story', 'second story', 'third story']) {
    await client.query(`select create_code_story($1, $2, $3)`, [PROJECT, EPIC, title]);
  }
  await client.query(`select respace_code_priorities()`);
  await client.query(`create table swap_writes (n serial, ref text, priority double precision)`);
  await client.query(`
    create function log_swap_write() returns trigger language plpgsql as $$
    begin insert into swap_writes (ref, priority) values (new.ref, new.priority); return new; end; $$`);
  await client.query(`
    create trigger log_swap_write after update on code_items
    for each row execute function log_swap_write()`);

  const ranks = async () =>
    (await client.query(`select ref, priority from code_items order by priority`)).rows
      .map((r) => `${r.ref}=${String(r.priority)}`)
      .join('  ');

  const swapAndLog = async (label) => {
    await client.query(`truncate swap_writes`);
    await client.query(`select swap_code_priority('ALF-2', 'ALF-3')`);
    const writes = (await client.query(`select ref, priority from swap_writes order by n`)).rows;
    console.log(`${label}: ${String(writes.length)} row writes`);
    for (const w of writes) console.log(`  ${w.ref} -> ${String(w.priority)}`);
  };

  console.log(`ranks: ${await ranks()}`);
  await client.query('begin');
  await client.query(sentinelSwap);
  await swapAndLog('before (0014 sentinel swap)');
  await client.query('rollback');
  await swapAndLog('after (0042 single-statement swap)');
  console.log(`ranks: ${await ranks()}`);
} finally {
  await client.end();
  cluster.stop();
}
