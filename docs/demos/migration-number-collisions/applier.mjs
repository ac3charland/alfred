// Apply the real migrations directory, LATEST included, to a fresh local PostgreSQL cluster with the
// same function the deploy on merge uses.
import { readdirSync } from 'node:fs';
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { deployMigrations } from '../../../database/src/deploy.ts';
import { MIGRATIONS_DIR, bootstrapSupabase } from '../../../database/src/migrate.ts';

const cluster = await startCluster();
const { host, port, user, database } = cluster;
const client = new pg.Client({ host, port, user, database });
try {
  await client.connect();
  await bootstrapSupabase(client);
  const onDisk = readdirSync(MIGRATIONS_DIR);
  console.log(`LATEST is in the directory: ${onDisk.includes('LATEST')}`);
  const plan = await deployMigrations(client);
  const sql = onDisk.filter((name) => name.endsWith('.sql')).length;
  const ledger = await client.query('select count(*)::int as n from public.schema_migrations');
  console.log(`every *.sql file applied, and nothing else: ${plan.apply.length === sql}`);
  console.log(`one ledger row for each: ${ledger.rows[0].n === sql}`);
} finally {
  await client.end();
  cluster.stop();
}
