// The two database halves of ALF-250, run against a throwaway Postgres: once with the migrations
// as they stood (everything before 0042) and once with all of them.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import {
  MIGRATIONS_DIR,
  applyMigrations,
  bootstrapSupabase,
  migrationFiles,
} from '../../../database/src/migrate.ts';

const FIX = '0042_client_distinct_ranks.sql';

async function observe(label, keep) {
  const dir = mkdtempSync(path.join(tmpdir(), 'alf-250-'));
  for (const file of migrationFiles(MIGRATIONS_DIR)) {
    if (keep(path.basename(file))) cpSync(file, path.join(dir, path.basename(file)));
  }
  const cluster = await startCluster();
  const client = new pg.Client({ ...cluster, stop: undefined });
  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client, dir);

    const project = async (key) => {
      const { rows } = await client.query(
        `insert into projects (key, name, repo_owner, repo_name) values ($1, $1, 'o', $1) returning id`,
        [key],
      );
      const epic = await client.query(
        `insert into epics (project_id, name, ref_number, ref) values ($1, 'Epic', 1, $2) returning id`,
        [rows[0].id, `${key}-0`],
      );
      return [rows[0].id, epic.rows[0].id];
    };
    const near = await project('ALF');
    const far = await project('RLY');
    const story = async ([projectId, epicId]) => {
      const { rows } = await client.query(`select ref from create_code_story($1, $2, 'story')`, [
        projectId,
        epicId,
      ]);
      return rows[0].ref;
    };
    const rank = (ref, priority) =>
      client.query('update code_items set priority = $2 where ref = $1', [ref, priority]);
    const above = await story(far);
    const top = await story(near);
    await rank(above, 50000);
    await rank(top, 50001);

    console.log(`== ${label} ==`);
    await client.query(`create table writes (n serial, ref text, priority float8)`);
    await client.query(
      `create function log_write() returns trigger language plpgsql as
         $$ begin insert into writes (ref, priority) values (new.ref, new.priority); return new; end $$`,
    );
    await client.query(
      `create trigger log_write after update on code_items for each row execute function log_write()`,
    );
    await client.query('select swap_code_priority($1, $2)', [above, top]);
    const writes = await client.query('select ref, priority from writes order by n');
    console.log(`swapping ${above} (50000) with ${top} (50001) writes, in order:`);
    for (const row of writes.rows) console.log(`  ${row.ref} = ${row.priority}`);
    await client.query('drop trigger log_write on code_items');
    await client.query('select swap_code_priority($1, $2)', [above, top]);

    // What the browser is told: Supabase prints float8 with extra_float_digits = 0.
    await client.query('set extra_float_digits = 0');
    let verdict = 'every rank reads as distinct after all 40';
    for (let n = 1; n <= 40; n += 1) {
      await story(near);
      const tie = await client.query(
        `select string_agg(ref, ' and ' order by ref_number) as refs, priority::text as shown
           from code_items group by priority::text having count(*) > 1`,
      );
      if (tie.rows[0]) {
        verdict = `after ${n}, ${tie.rows[0].refs} both read as ${tie.rows[0].shown}`;
        break;
      }
    }
    console.log(`40 new stories into the same gap: ${verdict}`);
  } finally {
    await client.end();
    cluster.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

await observe('before 0042', (file) => file !== FIX);
await observe('with 0042', () => true);
