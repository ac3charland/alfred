// Stand up a throwaway Postgres with every migration applied, then record each row write one
// `swap_code_priority` call makes — the stream Realtime forwards to every open Backlog.
//
//   node --no-warnings docs/demos/alf-250-backlog-swap-holds/swap-row-stream.ts [migrations-dir]
import { createRequire } from 'node:module';
import process from 'node:process';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const require = createRequire(new URL('../../../database/package.json', import.meta.url));
const pg = require('pg');
const P = '11111111-1111-1111-1111-111111111111';
const E = '22222222-2222-2222-2222-222222222222';

const cluster = await startCluster();
const c = new pg.Client({ host: cluster.host, port: cluster.port, user: cluster.user });
try {
  await c.connect();
  await bootstrapSupabase(c);
  await applyMigrations(c, process.argv[2]);
  await c.query(`insert into projects (id, key, name, repo_owner, repo_name)
                 values ($1, 'ALF', 'Alfred', 'o', 'r')`, [P]);
  await c.query(`insert into epics (id, project_id, name, ref_number, ref)
                 values ($1, $2, 'E', 9, 'ALF-9')`, [E, P]);
  for (const title of ['one', 'two', 'three']) {
    await c.query(`select create_code_story($1, $2, $3)`, [P, E, title]);
  }
  await c.query(`create table row_writes (n serial, ref text, priority float8)`);
  await c.query(`create function log_write() returns trigger language plpgsql security definer as
                 $$ begin insert into row_writes (ref, priority) values (new.ref, new.priority);
                 return new; end $$`);
  await c.query(`create trigger log_write after update on code_items
                 for each row execute function log_write()`);
  const before = await c.query(`select ref, priority from code_items order by priority`);
  console.log('ranks before:', before.rows.map((r) => `${r.ref}=${r.priority}`).join(' '));
  const [a, b] = before.rows;
  console.log(`select swap_code_priority('${a.ref}', '${b.ref}')  -- as authenticated`);
  await c.query('set role authenticated');
  await c.query(`select swap_code_priority($1, $2)`, [a.ref, b.ref]);
  await c.query('reset role');
  const { rows } = await c.query(`select ref, priority from row_writes order by n`);
  rows.forEach((r, i) => console.log(`  row write ${i + 1}: ${r.ref} → ${r.priority}`));
} finally {
  await c.end();
  cluster.stop();
}
