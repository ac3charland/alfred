/**
 * Boots a throwaway Postgres twice — the migrations before 0042, then all of them — and shows what
 * the browser would be sent (Supabase's `extra_float_digits = 0`) around one chevron swap.
 */
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const MIGRATIONS = path.resolve('database/migrations');
const ALF = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

async function show(label: string, include: (file: string) => boolean): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), 'alf250-'));
  for (const file of readdirSync(MIGRATIONS).filter((name) => include(name))) {
    cpSync(path.join(MIGRATIONS, file), path.join(dir, file));
  }
  const cluster = await startCluster();
  const client = new pg.Client(cluster);
  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client, dir);
    await client.query(
      `insert into projects (id, key, name, repo_owner, repo_name)
         values ('${ALF}', 'ALF', 'Alfred', 'o', 'a'), ('${OTHER}', 'OTH', 'Other', 'o', 'b');
       insert into epics (id, project_id, name, ref_number, ref)
         values ('${ALF}', '${ALF}', 'E', 1, 'ALF-1'), ('${OTHER}', '${OTHER}', 'E', 1, 'OTH-1');`,
    );
    const create = async (project: string): Promise<string> => {
      const { rows } = await client.query<{ ref: string }>(
        `select ref from create_code_story($1, $1, 'story')`,
        [project],
      );
      return rows[0]?.ref ?? '';
    };
    // Another project takes the top; 49 more ALF stories then squeeze into the gap beneath it.
    await create(ALF);
    await create(OTHER);
    const refs: string[] = [];
    for (let count = 0; count < 49; count += 1) refs.push(await create(ALF));
    const pair = refs.slice(-2);

    await client.query(`set extra_float_digits = 0`);
    const read = async (): Promise<string> => {
      const { rows } = await client.query<{ line: string }>(
        `select ref || ' = ' || priority::text as line from code_items
           where ref = any($1) order by ref`,
        [pair],
      );
      return rows.map((row) => row.line).join(', ');
    };

    await client.query(
      `create table writes (seq serial, line text);
       create function log_write() returns trigger language plpgsql as
         $$ begin insert into writes (line) values (new.ref || ' -> ' || new.priority::text);
                  return new; end $$;
       create trigger log_write after update on code_items
         for each row execute function log_write();`,
    );
    process.stdout.write(`${label}\n  browser reads   ${await read()}\n`);
    await client.query(`select swap_code_priority($1, $2)`, pair);
    process.stdout.write(`  after a swap    ${await read()}\n`);
    const { rows } = await client.query<{ line: string }>(`select line from writes order by seq`);
    process.stdout.write(`  Realtime sees   ${rows.map((row) => row.line).join('; ')}\n`);
  } finally {
    await client.end();
    cluster.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

await show('BEFORE (migrations up to 0041)', (file) => file < '0042');
await show('AFTER (with 0042)', () => true);
