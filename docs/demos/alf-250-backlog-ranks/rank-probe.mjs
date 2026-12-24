// ALF-250 probe: a throwaway Postgres rendering floats the way hosted Supabase does.
// `node rank-probe.mjs before` stops short of migration 0042; `after` applies everything.
import { createRequire } from 'node:module';
import path from 'node:path';

const database = path.resolve(import.meta.dirname, '../../../database');
const { Client } = createRequire(`${database}/package.json`)('pg');
const { startCluster } = await import(`${database}/src/cluster.ts`);
const { applyMigrations, bootstrapSupabase, MIGRATIONS_DIR } = await import(
  `${database}/src/migrate.ts`
);

const cluster = await startCluster();
const client = new Client(cluster);
try {
  await client.connect();
  await bootstrapSupabase(client);
  const include = (file) => process.argv[2] === 'after' || path.basename(file) < '0042';
  await applyMigrations(client, MIGRATIONS_DIR, include);
  await client.query('set extra_float_digits = 0');

  const one = async (sql, values) => (await client.query(sql, values)).rows[0];
  const stories = {};
  for (const key of ['ALF', 'OTH']) {
    const project = await one(
      `insert into projects (key, name, repo_owner, repo_name) values ($1,$1,'o',$1) returning id`,
      [key],
    );
    const epic = await one(
      `insert into epics (project_id, name, ref_number, ref) values ($1,'e',1000,$2) returning id`,
      [project.id, `${key}-E`],
    );
    stories[key] = async () =>
      (await one(`select ref from create_code_story($1,$2,'s')`, [project.id, epic.id])).ref;
  }
  // Another project's story sits above ALF, so every ALF dispatch lands at a midpoint under it.
  await stories.ALF();
  const above = await stories.OTH();
  await client.query(`select move_code_priority($1, true)`, [above]);

  let tied;
  for (let n = 1; n <= 60 && tied === undefined; n += 1) {
    await stories.ALF();
    const { rows } = await client.query(
      `select a.ref as a, b.ref as b from code_items a join code_items b
         on a.priority < b.priority and a.priority::text = b.priority::text limit 1`,
    );
    if (rows[0]) tied = { ...rows[0], n };
  }
  if (tied) {
    console.log(`after ${tied.n} dispatches, two stories read as the same rank`);
    const swap = await client.query(
      `select priority::text as p from swap_code_priority($1, $2)`,
      [tied.a, tied.b],
    );
    console.log(`swapping them returns ${swap.rows.map((r) => r.p).join(' and ')}`);
  } else {
    console.log('60 dispatches, every rank still reads differently');
  }

  await client.query(`
    create table versions (ref text);
    create function log_version() returns trigger language plpgsql as
      $$ begin insert into versions values (new.ref); return new; end $$;
    create trigger log_versions after update on code_items
      for each row execute function log_version();`);
  await client.query(`select swap_code_priority('ALF-1', 'ALF-2')`);
  const { count } = await one('select count(*) from versions');
  console.log(`one swap broadcasts ${count} row versions over realtime`);
} finally {
  await client.end();
  cluster.stop();
}
