/**
 * The auto-pick migration over rows that were there before it, on a throwaway local Postgres: the
 * schema is built up to the migration before it, seeded, read, migrated, and read again.
 *
 * Run from the repo root: `node docs/demos/reader-auto-pick/migration.mjs`
 */
import { createRequire } from 'node:module';
import path from 'node:path';

import { startCluster } from '../../../database/src/cluster.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const pg = createRequire(path.resolve('database/package.json'))('pg');
const MIGRATION = /_reader_auto_pick\.sql$/;

const log = console.log;
const cluster = await startCluster();
const { host, port, user, database } = cluster;
const client = new pg.Client({ host, port, user, database });
/** The migration runner narrates every file; only this script's lines belong in the demo. */
const quietly = async (work) => {
  console.log = () => {};
  await work().finally(() => (console.log = log));
};
const show = async (label) => {
  log(label);
  const publications = await client.query('select name, summary_kind from reader_publications order by name');
  for (const row of publications.rows) log(`  publication ${row.name}: summary_kind=${row.summary_kind}`);
  const { rows } = await client.query('select * from reader_posts');
  const { title, summary_kind, summary_kind_pick = '(no column)', updated_at } = rows[0];
  log(`  post ${title}: summary_kind=${summary_kind}, summary_kind_pick=${summary_kind_pick}`);
  return String(updated_at?.getTime());
};
try {
  await client.connect();
  let reached = false;
  const before = (file) => (reached ||= MIGRATION.test(file), !reached);
  await quietly(async () => {
    await bootstrapSupabase(client);
    await applyMigrations(client, MIGRATIONS_DIR, before);
  });
  await client.query(`insert into reader_publications (handle, name, source, summary_kind) values
    ('a@example.com', 'Dealroom', 'owner', 'alerts'), ('e@example.com', 'Harborline', 'owner', 'essay'),
    ('r@example.com', 'Gridwork', 'owner', 'roundup')`);
  await client.query(`insert into reader_posts (source, instapaper_bookmark_id, title, received_at, summary_kind)
    values ('instapaper', 1, 'An old post', now(), 'essay')`);
  const stamp = await show('before');
  await quietly(() => applyMigrations(client, MIGRATIONS_DIR, (file) => MIGRATION.test(file)));
  const after = await show('after');
  log(`  post row's updated_at unchanged: ${stamp === after}`);
  await client.query(`insert into reader_publications (handle, name, source) values ('n@example.com', 'Newly discovered', 'auto')`);
  await show('a publication inserted without a kind, as discovery does');
} finally {
  await client.end();
  await cluster.stop?.();
}
