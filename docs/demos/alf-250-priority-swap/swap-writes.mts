/**
 * Print every row write one `swap_code_priority` makes (what realtime publishes to open tabs),
 * and what happens to a second swap sent while the first is uncommitted.
 *
 * `node swap-writes.mts <last-migration-number>` applies migrations up to that number.
 */
import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const last = Number(process.argv[2]);
const directory = mkdtempSync(path.join(tmpdir(), 'migrations-'));
for (const file of readdirSync(MIGRATIONS_DIR)) {
  if (Number.parseInt(file, 10) <= last) cpSync(path.join(MIGRATIONS_DIR, file), path.join(directory, file));
}

const cluster = await startCluster();
const config = { host: cluster.host, port: cluster.port, user: cluster.user, database: cluster.database };
const one = new pg.Client(config);
const two = new pg.Client(config);
try {
  await one.connect();
  await two.connect();
  await bootstrapSupabase(one);
  await applyMigrations(one, directory);
  await one.query(`
    insert into projects (id, key, name, repo_owner, repo_name)
      values ('11111111-1111-1111-1111-111111111111', 'ALF', 'Alfred', 'o', 'r');
    insert into epics (id, project_id, name, ref_number, ref)
      values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'E', 90, 'ALF-90');`);
  for (const title of ['a', 'b', 'c']) {
    await one.query(
      `select create_code_story('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', $1)`,
      [title],
    );
  }
  await one.query(`
    create table writes (n serial, ref text, priority double precision);
    create function log_write() returns trigger language plpgsql as
      $$ begin insert into writes (ref, priority) values (new.ref, new.priority); return new; end $$;
    create trigger log_write after update on code_items for each row execute function log_write();`);
  const ranks = async () => {
    const { rows } = await one.query<{ ref: string; priority: number }>(
      `select ref, priority from code_items order by priority`,
    );
    return rows.map((row) => `${row.ref}=${String(row.priority)}`).join(' ');
  };

  console.log(`ranks before: ${await ranks()}`);
  await one.query(`select swap_code_priority('ALF-1', 'ALF-2')`);
  const { rows } = await one.query<{ ref: string; priority: number }>(
    `select ref, priority from writes order by n`,
  );
  console.log('row writes published by swap(ALF-1, ALF-2):');
  for (const row of rows) console.log(`  ${row.ref} -> ${String(row.priority)}`);

  await one.query('begin');
  await one.query(`select swap_code_priority('ALF-1', 'ALF-2')`);
  const second = two.query(`select swap_code_priority('ALF-1', 'ALF-3')`).then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  await one.query('commit');
  console.log(`overlapping swap(ALF-1, ALF-3): ${await second}`);
} finally {
  await one.end();
  await two.end();
  cluster.stop();
}
