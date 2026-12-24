// Prints every row version one swap writes (what Realtime broadcasts), before and after 0042,
// on a throwaway Postgres.
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const migrations = path.resolve('database/migrations');
const fix = '0042_swap_priority_single_update.sql';
const earlier = mkdtempSync(path.join(tmpdir(), 'swap-writes-'));
cpSync(migrations, earlier, { recursive: true });
rmSync(path.join(earlier, fix));

const cluster = await startCluster();
const client = new pg.Client({ ...cluster });
try {
  await client.connect();
  await bootstrapSupabase(client);
  await applyMigrations(client, earlier);
  await client.query(`
    insert into projects (id, key, name, repo_owner, repo_name)
      values ('aaaaaaaa-0000-4000-8000-000000000001', 'ALF', 'Alfred', 'o', 'alfred');
    insert into epics (id, project_id, name, ref_number, ref)
      values ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'E', 90, 'ALF-90');
    create table writes (n serial, ref text, priority double precision);
    create function record_write() returns trigger language plpgsql as $$
      begin insert into writes (ref, priority) values (new.ref, new.priority); return null; end $$;
  `);
  for (const title of ['one', 'two', 'three']) {
    await client.query(
      `select create_code_story('aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', $1)`,
      [title],
    );
  }
  await client.query(
    `create trigger record_write after update on code_items for each row execute function record_write()`,
  );

  const swap = async (label) => {
    const ranks = await client.query(`select ref, priority from code_items order by priority`);
    await client.query('truncate writes');
    await client.query(`select swap_code_priority('ALF-1', 'ALF-2')`);
    const { rows } = await client.query(`select ref, priority from writes order by n`);
    const show = (list) => list.map((r) => `${r.ref}=${r.priority}`).join('  ');
    console.log(`${label}\n  ranks before: ${show(ranks.rows)}\n  rows written: ${show(rows)}`);
  };
  await swap('BEFORE 0042');
  await client.query(readFileSync(path.join(migrations, fix), 'utf8'));
  await swap('AFTER 0042');
} finally {
  await client.end();
  await cluster.stop();
  rmSync(earlier, { recursive: true, force: true });
}
