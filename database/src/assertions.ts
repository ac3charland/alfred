import path from 'node:path';

import pg, { type Client } from 'pg';

import {
  buildVerifySchema,
  copiedTables,
  reconcileDriftStatements,
  schemaDrift,
} from './backup.ts';
import { deployMigrations } from './deploy.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from './migrate.ts';

/** One integration check's outcome. `detail` is evidence on success, the failure reason otherwise. */
export interface AssertionResult {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

// Fixed seed identities (the ALF-4 "Bug Fixes" epic the screenshot created a bug under).
const PROJECT = '11111111-1111-1111-1111-111111111111';
const EPIC = '22222222-2222-2222-2222-222222222222';

// A second project (ALF-110), so the project-scoped assertions have another project's stories
// that must NOT move when this one is re-ranked.
const PROJECT_2 = '55555555-5555-5555-5555-555555555555';
const EPIC_2 = '66666666-6666-6666-6666-666666666666';

// The one gmail-personal comm_accounts row the Reader views key their join on — both the
// worklist and the discovery view hardcode `a.key = 'gmail-personal'`, so every Reader assertion
// shares this one account rather than each minting its own.
const READER_ACCOUNT = 'facade00-0000-4000-8000-000000000001';

// A second mailbox for the candidates view's account-scoping check — fixed, like READER_ACCOUNT,
// so re-seeding is idempotent regardless of which assertion runs first.
const READER_CANDIDATES_OTHER_ACCOUNT = 'facade00-0000-4000-8000-000000000002';

/**
 * Run `fn` with the connection's role temporarily switched, then restore it. RLS and table
 * GRANTs apply as `role` (not the superuser session), so this is what exercises the real
 * authorization a browser hits. The role names are code literals, never user input.
 */
async function asRole<T>(client: Client, role: string, fn: () => Promise<T>): Promise<T> {
  await client.query(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await client.query('reset role');
  }
}

/** The highest `priority_rev` in a ref → revision map. */
function newestRev(revs: Map<string, number>): number {
  return Math.max(...revs.values());
}

/** One story's `priority_rev` from a ref → revision map, or -1 when it's missing. */
function revOf(revs: Map<string, number>, ref: string): number {
  return revs.get(ref) ?? -1;
}

/** Wrap an assertion so a thrown error (or a rejected query) becomes a failed result, not a crash. */
export async function attempt(name: string, fn: () => Promise<string>): Promise<AssertionResult> {
  try {
    return { name, ok: true, detail: await fn() };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Insert the shared `gmail-personal` comm_accounts row the Reader views join on, if it isn't
 * there yet — idempotent, so the worklist and discovery checks can each call it regardless of
 * which runs first. Returns its id.
 */
async function ensureReaderAccount(client: Client): Promise<string> {
  await client.query(
    `insert into comm_accounts (id, key, kind, label, home)
       values ($1, 'gmail-personal', 'gmail', 'Personal', 'worker')
       on conflict (id) do nothing`,
    [READER_ACCOUNT],
  );
  return READER_ACCOUNT;
}

/** Seed the one project + epic the code-story assertions create stories under. */
async function seed(client: Client): Promise<void> {
  await client.query(
    `insert into projects (id, key, name, repo_owner, repo_name)
       values ($1, 'ALF', 'Alfred', 'ac3charland', 'alfred')`,
    [PROJECT],
  );
  await client.query(
    `insert into epics (id, project_id, name, ref_number, ref)
       values ($1, $2, 'Bug Fixes', 4, 'ALF-4')`,
    [EPIC, PROJECT],
  );
}

/** Create a code story as `authenticated` and return its ref + priority (the modal's path). */
async function createStory(
  client: Client,
  title: string,
  project: string = PROJECT,
  epic: string = EPIC,
): Promise<{ ref: string; priority: string }> {
  const { rows } = await asRole(client, 'authenticated', () =>
    client.query<{ ref: string; priority: string }>(
      `select ref, priority from create_code_story($1, $2, $3)`,
      [project, epic, title],
    ),
  );
  const row = rows[0];
  if (!row) throw new Error('create_code_story returned no row');
  return row;
}

/** Read one story's current priority by ref, as a number (the fractional ALF-110 rank). */
async function priorityOf(client: Client, ref: string): Promise<number> {
  const { rows } = await client.query<{ priority: number }>(
    `select priority from code_items where ref = $1`,
    [ref],
  );
  const priority = rows[0]?.priority;
  if (priority === undefined) throw new Error(`no such story: ${ref}`);
  return priority;
}

/**
 * Replay the migration history around `migration` on a throwaway database: everything BEFORE it,
 * then `seed` builds the world as it stood, then the migration itself, then `read` inspects the
 * result. A backfill only ever touches rows that already existed, so it can't be judged on the
 * main connection, where every migration has already run against an empty schema.
 */
async function replayMigration<T>(
  client: Client,
  migration: string,
  seed: (probe: Client) => Promise<void>,
  read: (probe: Client) => Promise<T>,
): Promise<T> {
  // A code literal (the migration's own name), never user input — same footing as the
  // `set role` interpolation above.
  const database = `alfred_replay_${migration.slice(0, 4)}`;
  await client.query(`drop database if exists ${database}`);
  await client.query(`create database ${database}`);
  const probe = new pg.Client({
    host: client.host,
    port: client.port,
    user: client.user,
    database,
  });
  await probe.connect();
  try {
    await bootstrapSupabase(probe);
    await applyMigrations(probe, MIGRATIONS_DIR, (file) => path.basename(file) < migration);
    await seed(probe);
    await applyMigrations(probe, MIGRATIONS_DIR, (file) => path.basename(file) === migration);
    return await read(probe);
  } finally {
    await probe.end();
  }
}

/** The migration that introduced `items.dispatched_at` — the split point of the backfill replay. */
const DISPATCH_MIGRATION = '0026_inbox_dispatch.sql';

/**
 * Replay the dispatch migration over a seeded pre-residency world. Returns one row per seeded
 * item: its title and whether the backfill dispatched it.
 */
async function replayDispatchBackfill(
  client: Client,
): Promise<{ title: string; dispatched: boolean }[]> {
  return replayMigration(
    client,
    DISPATCH_MIGRATION,
    async (probe) => {
      // The world as it stood when "in the Inbox" still meant "has no folder": a filed task with
      // a subtask beneath it, and a loose capture.
      const { rows: folderRows } = await probe.query<{ id: string }>(
        `insert into folders (name) values ('Health') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');
      const { rows: parentRows } = await probe.query<{ id: string }>(
        `insert into items (title, item_type, folder_id) values ('filed task', 'task', $1)
           returning id`,
        [folder],
      );
      const parent = parentRows[0]?.id;
      if (parent === undefined) throw new Error('could not seed a filed task');
      await probe.query(
        `insert into items (title, item_type, folder_id, parent_id)
           values ('filed subtask', 'task', $1, $2)`,
        [folder, parent],
      );
      await probe.query(`insert into items (title, item_type) values ('inbox capture', 'task')`);
    },
    async (probe) => {
      const { rows } = await probe.query<{ title: string; dispatched: boolean }>(
        `select title, dispatched_at is not null as dispatched from items order by title`,
      );
      return rows;
    },
  );
}

/** The migration that added `projects.exclude_from_pr_ratio` and pre-ticked the knowledge repo. */
const PR_RATIO_EXCLUSION_MIGRATION = '0042_project_pr_ratio_exclusion.sql';

/**
 * Replay the PR-ratio exclusion migration over projects that already existed — the knowledge repo
 * among them, plus one of the same name under another owner. Returns each project's repo and flag.
 */
async function replayPrRatioExclusion(
  client: Client,
): Promise<{ repo: string; excluded: boolean }[]> {
  return replayMigration(
    client,
    PR_RATIO_EXCLUSION_MIGRATION,
    async (probe) => {
      await probe.query(
        `insert into projects (key, name, repo_owner, repo_name) values
           ('ALF', 'Alfred', 'ac3charland', 'alfred'),
           ('KNO', 'Knowledge', 'ac3charland', 'knowledge'),
           ('OKN', 'Other knowledge', 'someone-else', 'knowledge')`,
      );
    },
    async (probe) => {
      const { rows } = await probe.query<{ repo: string; excluded: boolean }>(
        `select repo_owner || '/' || repo_name as repo, exclude_from_pr_ratio as excluded
           from projects order by repo`,
      );
      return rows;
    },
  );
}

/** The migration that turned a publication's kind into a pin, with null for Auto-pick. */
const AUTO_PICK_MIGRATION = '0060_reader_auto_pick.sql';

/**
 * Replay the auto-pick migration over a roster with one publication of each kind and a post
 * already summarised as an essay. Returns each row's kind afterwards, the post's last.
 */
async function replayAutoPick(client: Client): Promise<{ name: string; kind: string | null }[]> {
  return replayMigration(
    client,
    AUTO_PICK_MIGRATION,
    async (probe) => {
      await probe.query(
        `insert into reader_publications (handle, name, source, summary_kind) values
           ('a@example.com', 'alerts', 'owner', 'alerts'),
           ('e@example.com', 'essay', 'owner', 'essay'),
           ('r@example.com', 'roundup', 'owner', 'roundup')`,
      );
      await probe.query(
        `insert into reader_posts (source, instapaper_bookmark_id, title, received_at, summary_kind)
           values ('instapaper', 1, 'post', now(), 'essay')`,
      );
    },
    async (probe) => {
      const { rows } = await probe.query<{ name: string; kind: string | null }>(
        `(select name, summary_kind as kind from reader_publications order by name)
         union all
         select title, summary_kind from reader_posts where summary_kind_pick is null`,
      );
      return rows;
    },
  );
}

/**
 * Create an empty database on this cluster and return a live client on it, seeded with the objects
 * a hosted Supabase project ships with and nothing else. Returned rather than scoped to a callback
 * so a caller can hold two of them open side by side; the caller ends the client, and the cluster
 * is thrown away wholesale rather than the database dropped.
 */
async function throwawayDatabase(client: Client, database: string): Promise<Client> {
  // The name is a code literal, never user input — same footing as the `set role` interpolation above.
  await client.query(`drop database if exists ${database}`);
  await client.query(`create database ${database}`);
  const probe = new pg.Client({
    host: client.host,
    port: client.port,
    user: client.user,
    database,
  });
  await probe.connect();
  await bootstrapSupabase(probe);
  return probe;
}

/**
 * Stand the nightly backup's verify database up as it stood the day it broke: every migration
 * BEFORE the dispatch one, i.e. a repo that has not yet caught up with a production database that
 * already has `items.dispatched_at`. Returns a live client on it; the caller ends it.
 */
async function staleVerifyDatabase(client: Client): Promise<Client> {
  const probe = await throwawayDatabase(client, 'alfred_backup_drift');
  await applyMigrations(probe, MIGRATIONS_DIR, (file) => path.basename(file) < DISPATCH_MIGRATION);
  return probe;
}

/** The public schema's base-table columns of a database, keyed by table (what the verifier sees). */
async function publicColumns(client: Client): Promise<Map<string, string[]>> {
  const { rows } = await client.query<{ table_name: string; column_name: string }>(
    `select c.table_name, c.column_name from information_schema.columns c
       join information_schema.tables t
         on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`,
  );
  const columns = new Map<string, string[]>();
  for (const row of rows) {
    const existing = columns.get(row.table_name);
    if (existing === undefined) columns.set(row.table_name, [row.column_name]);
    else existing.push(row.column_name);
  }
  return columns;
}

/** Seed the second project (ALF-110) used to prove project-scoped moves leave it undisturbed. */
async function seedSecondProject(client: Client): Promise<void> {
  await client.query(
    `insert into projects (id, key, name, repo_owner, repo_name)
       values ($1, 'OTH', 'Other', 'ac3charland', 'other')`,
    [PROJECT_2],
  );
  await client.query(
    `insert into epics (id, project_id, name, ref_number, ref)
       values ($1, $2, 'Other Epic', 1, 'OTH-1')`,
    [EPIC_2, PROJECT_2],
  );
}

/**
 * The integration suite: a small, high-value set that exercises real-Postgres semantics the
 * JS mock can't — the two grant/constraint bugs (0008, 0007) plus RLS read/write enforcement.
 * Runs sequentially on one connection; each check is independent of the others' assertions.
 */
export async function runAssertions(client: Client): Promise<AssertionResult[]> {
  await seed(client);

  // Sequential by design: each check builds on the DB state the previous ones left (the
  // RLS-read check needs the rows the create checks inserted). Bind each result and return
  // them as one literal rather than mutating an array in place.
  const createStoryResult = await attempt(
    'create_code_story lands a new story at top priority (ALF-71)',
    async () => {
      // A fresh story must outrank every story already in the Backlog (lower = higher rank),
      // not append to the bottom. Seed a baseline first, then prove the next one beats it.
      const baseline = await createStory(client, 'older story');
      const { ref, priority } = await createStory(client, 'Bug created from epic');
      if (!priority) throw new Error('no priority allocated');
      if (!(Number(priority) < Number(baseline.priority)))
        throw new Error(`new story priority ${priority} not above baseline ${baseline.priority}`);
      return `baseline=${baseline.priority}, new=${priority} (ref=${ref})`;
    },
  );

  const enterModuleResult = await attempt(
    'enter_code_module lands a gated story at top priority (ALF-71)',
    async () => {
      const inserted = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type) values ('inbox item', 'unclassified') returning id`,
        ),
      );
      const itemId = inserted.rows[0]?.id;
      if (!itemId) throw new Error('item insert returned no id');
      const before = await client.query<{ min: string }>(
        `select min(priority) as min from code_items`,
      );
      const minBefore = Number(before.rows[0]?.min);
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{ ref: string; priority: string }>(
          `select ref, priority from enter_code_module($1, $2, $3)`,
          [itemId, PROJECT, EPIC],
        ),
      );
      const row = rows[0];
      if (!row?.priority) throw new Error('no priority allocated');
      if (!(Number(row.priority) < minBefore))
        throw new Error(`gated priority ${row.priority} not above min ${String(minBefore)}`);
      return `min before=${String(minBefore)}, gated=${row.priority} (ref=${row.ref})`;
    },
  );

  const swapResult = await attempt(
    'swap_code_priority swaps adjacent ranks without a 409 (0007)',
    async () => {
      const a = await createStory(client, 'story A');
      const b = await createStory(client, 'story B');
      const beforeA = a.priority;
      const beforeB = b.priority;
      await asRole(client, 'authenticated', () =>
        client.query(`select swap_code_priority($1, $2)`, [a.ref, b.ref]),
      );
      const after = await client.query<{ ref: string; priority: string }>(
        `select ref, priority from code_items where ref = any($1)`,
        [[a.ref, b.ref]],
      );
      const afterMap = new Map(after.rows.map((r): [string, string] => [r.ref, r.priority]));
      if (afterMap.get(a.ref) !== beforeB || afterMap.get(b.ref) !== beforeA) {
        throw new Error(
          `priorities not swapped (before ${beforeA}/${beforeB}, after ${String(afterMap.get(a.ref))}/${String(afterMap.get(b.ref))})`,
        );
      }
      return `${a.ref}:${beforeA}→${beforeB}, ${b.ref}:${beforeB}→${beforeA}`;
    },
  );

  const swapWritesResult = await attempt(
    'swap_code_priority writes each story once, straight to its final rank (ALF-250)',
    async () => {
      // Realtime streams every row change a swap makes, so a story parked on a sentinel rank on
      // the way to its final one is broadcast to every open Backlog at that rank — above
      // everything — before it lands. Log the swap's writes and hold it to the two final values.
      const a = await createStory(client, 'story written once A');
      const b = await createStory(client, 'story written once B');
      try {
        await client.query(
          `create table swap_writes (n serial, ref text, priority double precision)`,
        );
        await client.query(
          `create function log_swap_write() returns trigger language plpgsql security definer as $$
           begin
             insert into swap_writes (ref, priority) values (new.ref, new.priority);
             return new;
           end; $$`,
        );
        await client.query(
          `create trigger log_swap_write after update of priority on code_items
             for each row execute function log_swap_write()`,
        );
        await asRole(client, 'authenticated', () =>
          client.query(`select swap_code_priority($1, $2)`, [a.ref, b.ref]),
        );
        const { rows } = await client.query<{ ref: string; priority: string }>(
          `select ref, priority from swap_writes order by n`,
        );
        const writes = rows.map((row) => `${row.ref}=${row.priority}`);
        const expected = [`${a.ref}=${b.priority}`, `${b.ref}=${a.priority}`];
        if (writes.length !== 2 || !expected.every((write) => writes.includes(write))) {
          throw new Error(
            `expected only ${expected.join(', ')}, the swap wrote ${writes.join(', ')}`,
          );
        }
        return `one write each: ${writes.join(', ')}`;
      } finally {
        await client.query(`drop trigger if exists log_swap_write on code_items`);
        await client.query(`drop function if exists log_swap_write()`);
        await client.query(`drop table if exists swap_writes`);
      }
    },
  );

  const swapLockResult = await attempt(
    'swap_code_priority swaps the ranks the stories hold once a concurrent write commits (ALF-250)',
    async () => {
      // A swap is relative: it must trade the ranks the two stories hold when it RUNS. Reading them
      // before taking the rows' locks let a concurrent write (a respace, another tab's jump) commit
      // in between, and the swap then wrote the stale ranks over it.
      const a = await createStory(client, 'swapped under a lock A');
      const b = await createStory(client, 'swapped under a lock B');
      const connectionConfig = {
        host: client.host,
        port: client.port,
        user: client.user,
        database: client.database,
      };
      const other = new pg.Client(connectionConfig);
      await other.connect();
      try {
        await other.query('begin');
        const { rows: moved } = await other.query<{ priority: number }>(
          `update code_items set priority = priority - 1000 where ref = $1 returning priority`,
          [a.ref],
        );
        const movedA = moved[0]?.priority;
        if (movedA === undefined) throw new Error('could not move story A');

        const swap = asRole(client, 'authenticated', () =>
          client.query(`select swap_code_priority($1, $2)`, [a.ref, b.ref]),
        );
        const blocked = Symbol('blocked');
        const raced = await Promise.race([
          swap,
          new Promise((resolve) =>
            setTimeout(() => {
              resolve(blocked);
            }, 300),
          ),
        ]);
        if (raced !== blocked) throw new Error('the swap did not wait for the uncommitted write');

        await other.query('commit');
        await swap;
        const { rows } = await client.query<{ ref: string; priority: number }>(
          `select ref, priority from code_items where ref = any($1)`,
          [[a.ref, b.ref]],
        );
        const after = new Map(rows.map((row): [string, number] => [row.ref, row.priority]));
        if (after.get(b.ref) !== movedA || after.get(a.ref) !== Number(b.priority)) {
          throw new Error(
            `expected ${b.ref}=${String(movedA)} and ${a.ref}=${b.priority}, got ${b.ref}=${String(after.get(b.ref))} and ${a.ref}=${String(after.get(a.ref))}`,
          );
        }
        return `${b.ref} took ${a.ref}'s committed rank ${String(movedA)}`;
      } finally {
        await other.query('rollback');
        await other.end();
      }
    },
  );

  const priorityRevResult = await attempt(
    'every priority write stamps the story a newer priority_rev; other writes leave it (ALF-250)',
    async () => {
      // The Backlog tells a stale server rank from a fresh one by this revision, so it must rise on
      // every write that changes a rank — whichever RPC made it — and on nothing else.
      const a = await createStory(client, 'revised A');
      const b = await createStory(client, 'revised B');
      const revs = async () => {
        const { rows } = await client.query<{ ref: string; priority_rev: string }>(
          `select ref, priority_rev from code_items where ref = any($1)`,
          [[a.ref, b.ref]],
        );
        return new Map(rows.map((row): [string, number] => [row.ref, Number(row.priority_rev)]));
      };
      const created = await revs();
      await asRole(client, 'authenticated', () =>
        client.query(`select swap_code_priority($1, $2)`, [a.ref, b.ref]),
      );
      const swapped = await revs();
      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority($1, $2)`, [a.ref, true]),
      );
      const jumped = await revs();
      await asRole(client, 'authenticated', () =>
        client.query(`update code_items set factory_state = 'ready_for_dev' where ref = $1`, [
          a.ref,
        ]),
      );
      const restated = await revs();
      if (
        revOf(swapped, a.ref) <= newestRev(created) ||
        revOf(swapped, b.ref) <= newestRev(created)
      ) {
        throw new Error('the swap did not stamp both stories past every earlier revision');
      }
      if (
        revOf(jumped, a.ref) <= newestRev(swapped) ||
        revOf(jumped, b.ref) !== revOf(swapped, b.ref)
      ) {
        throw new Error('the jump did not stamp only the moved story, past every earlier revision');
      }
      if (revOf(restated, a.ref) !== revOf(jumped, a.ref)) {
        throw new Error('a status change moved the priority revision');
      }
      return `created ${String(newestRev(created))} → swapped ${String(newestRev(swapped))} → jumped ${String(revOf(jumped, a.ref))}, unchanged by a status write`;
    },
  );

  const moveResult = await attempt(
    'move_code_priority jumps a story past both extremes (0009)',
    async () => {
      await createStory(client, 'story X');
      await createStory(client, 'story Y');
      const z = await createStory(client, 'story Z');
      // The min over every OTHER live story (what the RPC's to-top reads). Querying it rather
      // than assuming z starts lowest keeps this independent of the new-story default direction.
      const minOthers = await client.query<{ min: string }>(
        `select min(priority) as min from code_items where ref <> $1`,
        [z.ref],
      );
      const minBefore = Number(minOthers.rows[0]?.min);
      // Jump z to the top → strictly below every other live priority.
      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority($1, $2)`, [z.ref, true]),
      );
      const top = await client.query<{ priority: string }>(
        `select priority from code_items where ref = $1`,
        [z.ref],
      );
      const zTop = Number(top.rows[0]?.priority);
      if (!(zTop < minBefore))
        throw new Error(`to-top priority ${String(zTop)} not below min ${String(minBefore)}`);
      // Now jump it to the bottom → strictly above every other live priority.
      const maxOthers = await client.query<{ max: string }>(
        `select max(priority) as max from code_items where ref <> $1`,
        [z.ref],
      );
      const maxBefore = Number(maxOthers.rows[0]?.max);
      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority($1, $2)`, [z.ref, false]),
      );
      const bottom = await client.query<{ priority: string }>(
        `select priority from code_items where ref = $1`,
        [z.ref],
      );
      const zBottom = Number(bottom.rows[0]?.priority);
      if (!(zBottom > maxBefore))
        throw new Error(`to-bottom priority ${String(zBottom)} not above max ${String(maxBefore)}`);
      return `${z.ref}: top=${String(zTop)} → bottom=${String(zBottom)}`;
    },
  );

  await seedSecondProject(client);

  const projectScopedMoveResult = await attempt(
    'move_code_priority_in_project reorders within a project without crossing a ' +
      'better-ranked story from another project (ALF-110)',
    async () => {
      // A story in the OTHER project, ranked better than anything created below (the very first
      // story in a fresh project lands at the global top — ALF-110's no-anchor fallback).
      const other = await createStory(client, 'other project story', PROJECT_2, EPIC_2);
      // Two stories in the seeded project; p2 is created after p1 so p1 starts as the project's
      // current top.
      const p1 = await createStory(client, 'own project story one');
      const p2 = await createStory(client, 'own project story two');
      const otherBefore = await priorityOf(client, other.ref);
      const p1Before = await priorityOf(client, p1.ref);

      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority_in_project($1, $2)`, [p2.ref, true]),
      );

      const otherAfter = await priorityOf(client, other.ref);
      const p1After = await priorityOf(client, p1.ref);
      const p2After = await priorityOf(client, p2.ref);

      if (otherAfter !== otherBefore)
        throw new Error(
          `other project's story moved (before ${String(otherBefore)}, after ${String(otherAfter)})`,
        );
      if (p1After !== p1Before)
        throw new Error(
          `p1 moved when only p2 should (before ${String(p1Before)}, after ${String(p1After)})`,
        );
      if (!(p2After < p1After))
        throw new Error(
          `p2 (${String(p2After)}) not above p1 (${String(p1After)}) — not top of project`,
        );
      if (!(p2After > otherBefore))
        throw new Error(
          `p2 (${String(p2After)}) crossed the other project's better-ranked story (${String(otherBefore)})`,
        );

      return `other=${String(otherBefore)} (unmoved), p1=${String(p1After)}, p2=${String(p2After)} (now top of project, still behind other)`;
    },
  );

  const projectDefaultResult = await attempt(
    'create_code_story lands a new story at the top of its PROJECT, not the whole ' +
      'Backlog (ALF-110)',
    async () => {
      // The other project's best story from the previous check outranks everything in the
      // seeded project — prove a fresh story here lands ahead of its own project's stories but
      // does NOT leapfrog the other project's better rank.
      const otherBest = await client.query<{ min: string }>(
        `select min(priority) as min from code_items where project_id = $1`,
        [PROJECT_2],
      );
      const otherBestBefore = Number(otherBest.rows[0]?.min);
      const projectBefore = await client.query<{ min: string }>(
        `select min(priority) as min from code_items where project_id = $1`,
        [PROJECT],
      );
      const projectMinBefore = Number(projectBefore.rows[0]?.min);

      const fresh = await createStory(client, 'freshly captured story');
      const freshPriority = await priorityOf(client, fresh.ref);

      if (!(freshPriority < projectMinBefore))
        throw new Error(
          `new story (${String(freshPriority)}) not above its project's prior top (${String(projectMinBefore)})`,
        );
      if (!(freshPriority > otherBestBefore))
        throw new Error(
          `new story (${String(freshPriority)}) leapfrogged the other project's best rank (${String(otherBestBefore)})`,
        );

      return `other project best=${String(otherBestBefore)}, project top before=${String(projectMinBefore)}, new=${String(freshPriority)}`;
    },
  );

  const inProjectRpcContractResult = await attempt(
    'move_code_priority_in_project is exposed to the PostgREST RPC contract — present, security ' +
      'invoker, granted to the API roles, with the (p_ref, p_to_top) args the double-chevron ' +
      'move resolves it by (ALF-119)',
    async () => {
      // The prod 500 — "Could not find the function public.move_code_priority_in_project(p_ref,
      // p_to_top) in the schema cache" — was PostgREST failing to resolve this RPC because migration
      // 0014 never reached the database. PostgREST matches an rpc() call by the function NAME and its
      // argument NAMES, and needs EXECUTE granted to the calling API role, so pin exactly that
      // contract. The ALF-119 comment also proves the 0015 remediation migration is in the chain
      // (its schema-cache reload leaves no other queryable trace).
      const { rows } = await client.query<{
        args: string;
        secdef: boolean;
        anon_exec: boolean;
        auth_exec: boolean;
        sr_exec: boolean;
        description: string | null;
      }>(
        `select pg_get_function_identity_arguments(p.oid) as args,
                p.prosecdef as secdef,
                has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec,
                obj_description(p.oid, 'pg_proc') as description
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'move_code_priority_in_project'`,
      );
      if (rows.length !== 1)
        throw new Error(
          `expected exactly one move_code_priority_in_project, found ${String(rows.length)}`,
        );
      const fn = rows[0];
      if (!fn) throw new Error('no function row returned');
      if (fn.args !== 'p_ref text, p_to_top boolean')
        throw new Error(`args are "${fn.args}", not the (p_ref, p_to_top) PostgREST resolves by`);
      if (fn.secdef)
        throw new Error('function is security definer; must be security invoker so RLS applies');
      if (!fn.anon_exec || !fn.auth_exec || !fn.sr_exec)
        throw new Error(
          `EXECUTE not granted to all API roles (anon=${String(fn.anon_exec)}, authenticated=${String(fn.auth_exec)}, service_role=${String(fn.sr_exec)})`,
        );
      if (!fn.description?.includes('ALF-119'))
        throw new Error(
          'move_code_priority_in_project lacks the ALF-119 schema-cache remediation comment (migration 0015 not applied)',
        );
      return `args=(${fn.args}), security invoker, granted to anon/authenticated/service_role`;
    },
  );

  const outstandingProjectDefaultResult = await attempt(
    'create_code_story lands above the project’s top OUTSTANDING story, ignoring a ' +
      'completed story ranked better (ALF-120)',
    async () => {
      // Two throwaway projects with hand-set priorities so the math is deterministic regardless of
      // the state prior checks left. DUN holds a DONE story ranked BEST in its project (1000) plus
      // an outstanding story at 3000; LEF (another project) has an outstanding story at 2000,
      // sitting BETWEEN them. A fresh DUN story must land above DUN's top OUTSTANDING (3000) but
      // must NOT be dragged past LEF's 2000 by the hidden completed story — the ALF-120 bug counted
      // the done story as the project top and inserted near the global top instead.
      const projectDun = '77777777-7777-7777-7777-777777777777';
      const epicDun = '88888888-8888-8888-8888-888888888888';
      const projectLef = '99999999-9999-9999-9999-999999999999';
      const epicLef = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'DUN', 'Dunder', 'ac3charland', 'dunder'),
                  ($2, 'LEF', 'Leftpad', 'ac3charland', 'leftpad')`,
        [projectDun, projectLef],
      );
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Dun Epic', 1, 'DUN-1'), ($3, $4, 'Lef Epic', 1, 'LEF-1')`,
        [epicDun, projectDun, epicLef, projectLef],
      );

      const doneStory = await createStory(client, 'completed dun story', projectDun, epicDun);
      const openStory = await createStory(client, 'outstanding dun story', projectDun, epicDun);
      const otherStory = await createStory(client, 'leftpad story', projectLef, epicLef);
      // Pin exact ranks (unique index holds): done=1000, other=2000, open=3000.
      await client.query(
        `update code_items set priority = 1000, factory_state = 'done' where ref = $1`,
        [doneStory.ref],
      );
      await client.query(`update code_items set priority = 2000 where ref = $1`, [otherStory.ref]);
      await client.query(`update code_items set priority = 3000 where ref = $1`, [openStory.ref]);

      const fresh = await createStory(client, 'fresh dun story', projectDun, epicDun);
      const freshPriority = await priorityOf(client, fresh.ref);

      if (!(freshPriority < 3000))
        throw new Error(
          `new story (${String(freshPriority)}) not above its project's top OUTSTANDING story (3000)`,
        );
      if (!(freshPriority > 2000))
        throw new Error(
          `new story (${String(freshPriority)}) leapfrogged the other project (2000) — the ` +
            `completed story at 1000 was wrongly treated as the project top`,
        );

      return `done=1000 (ignored), other project=2000, project top outstanding=3000, new=${String(freshPriority)}`;
    },
  );

  const outstandingProjectMoveResult = await attempt(
    'move_code_priority_in_project bumps above the project’s top OUTSTANDING story, ignoring a ' +
      'completed story ranked better (ALF-120)',
    async () => {
      // Same shape as the creation check, for the double-chevron "bump to top of project". BOR
      // holds a DONE story ranked best (11000) plus two outstanding stories (13000, 14000); QUX
      // (another project) has an outstanding story at 12000, between the done story and BOR's
      // outstanding top. Bumping BOR's 14000 story to the top of its project must land it above
      // BOR's top OUTSTANDING peer (13000) yet stay behind QUX's 12000 and the hidden done story —
      // the ALF-120 bug counted the done story as the project top and sent it near the global top.
      // (High, distinct ranks so they never collide with the rows the creation check left behind —
      // the integration suite shares one connection's DB state across checks.)
      const projectBor = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
      const epicBor = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
      const projectQux = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
      const epicQux = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'BOR', 'Borges', 'ac3charland', 'borges'),
                  ($2, 'QUX', 'Quux', 'ac3charland', 'quux')`,
        [projectBor, projectQux],
      );
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Bor Epic', 1, 'BOR-1'), ($3, $4, 'Qux Epic', 1, 'QUX-1')`,
        [epicBor, projectBor, epicQux, projectQux],
      );

      const doneStory = await createStory(client, 'completed bor story', projectBor, epicBor);
      const openTop = await createStory(client, 'outstanding bor top', projectBor, epicBor);
      const openLow = await createStory(client, 'outstanding bor low', projectBor, epicBor);
      const otherStory = await createStory(client, 'quux story', projectQux, epicQux);
      await client.query(
        `update code_items set priority = 11000, factory_state = 'done' where ref = $1`,
        [doneStory.ref],
      );
      await client.query(`update code_items set priority = 12000 where ref = $1`, [otherStory.ref]);
      await client.query(`update code_items set priority = 13000 where ref = $1`, [openTop.ref]);
      await client.query(`update code_items set priority = 14000 where ref = $1`, [openLow.ref]);

      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority_in_project($1, $2)`, [openLow.ref, true]),
      );
      const moved = await priorityOf(client, openLow.ref);

      if (!(moved < 13_000))
        throw new Error(
          `bumped story (${String(moved)}) not above its project's top OUTSTANDING peer (13000)`,
        );
      if (!(moved > 12_000))
        throw new Error(
          `bumped story (${String(moved)}) crossed the other project (12000) — the completed ` +
            `story at 11000 was wrongly treated as the project top`,
        );

      return `done=11000 (ignored), other project=12000, top outstanding peer=13000, was 14000 → now ${String(moved)}`;
    },
  );

  const respaceOnCreateResult = await attempt(
    'a creation respaces the Backlog when the float gap between two ranks has closed (the dispatch 409 outage)',
    async () => {
      // The production failure: every code dispatch lands at the MIDPOINT of two ranks, so each
      // one halves the gap. After ~50 dispatches into the same project the two bounding ranks are
      // ADJACENT doubles, their midpoint rounds onto one of them, and the unique index rejects it
      // — `duplicate key value violates unique constraint "code_items_priority_key"`, a permanent
      // 409 on every subsequent dispatch (the transaction rolls back, so the next attempt
      // recomputes the same collision).
      const projectGap = 'f1111111-1111-4111-8111-111111111111';
      const epicGap = 'f2222222-2222-4222-8222-222222222222';
      const projectRan = 'f3333333-3333-4333-8333-333333333333';
      const epicRan = 'f4444444-4444-4444-8444-444444444444';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'GAP', 'Gapless', 'ac3charland', 'gapless'),
                  ($2, 'RAN', 'Ranked', 'ac3charland', 'ranked')`,
        [projectGap, projectRan],
      );
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Gap Epic', 1, 'GAP-1'), ($3, $4, 'Ran Epic', 1, 'RAN-1')`,
        [epicGap, projectGap, epicRan, projectRan],
      );

      // 20000 sits in [2^14, 2^15), so its ULP is 2^-38: `20000 + 2^-38` is the very next double,
      // and there is no representable rank between them. Assert that degeneracy from Postgres
      // rather than trusting the arithmetic — if a future column type made the midpoint land
      // cleanly, this check would be proving nothing and should say so.
      const { rows: mathRows } = await client.query<{ degenerate: boolean }>(
        `select (a + b) / 2.0 = a as degenerate
           from (values (20000::float8, 20000::float8 + power(2::float8, -38))) as t(a, b)`,
      );
      if (mathRows[0]?.degenerate !== true)
        throw new Error(
          'the two seeded ranks are not adjacent doubles — the fixture proves nothing',
        );

      const above = await createStory(client, 'the rank above', projectGap, epicGap);
      const top = await createStory(client, 'the project top', projectRan, epicRan);
      await client.query(`update code_items set priority = 20000 where ref = $1`, [above.ref]);
      await client.query(
        `update code_items set priority = 20000 + power(2::float8, -38) where ref = $1`,
        [top.ref],
      );

      // The whole Backlog order, so the respace can be held to preserving it.
      const orderOf = async (): Promise<string[]> => {
        const { rows } = await client.query<{ ref: string }>(
          `select ref from code_items order by priority`,
        );
        return rows.map((row) => row.ref);
      };
      const before = await orderOf();

      // The dispatch a browser makes: gate an inbox item into RAN, whose top rank has no room
      // above it. Before the respacing guard this raised 23505 and PostgREST answered 409.
      const { rows: itemRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('a story with nowhere to land', 'task')
           returning id`,
      );
      const itemId = itemRows[0]?.id;
      if (itemId === undefined) throw new Error('could not seed an inbox item');
      const { rows: gated } = await asRole(client, 'authenticated', () =>
        client.query<{ ref: string }>(`select ref from enter_code_module($1, $2, $3)`, [
          itemId,
          projectRan,
          epicRan,
        ]),
      );
      const freshRef = gated[0]?.ref;
      if (freshRef === undefined) throw new Error('enter_code_module returned no row');

      // Respacing is a renumbering, never a reordering: the same refs in the same sequence, with
      // the new story slotted between the two ranks that had no room between them.
      const after = await orderOf();
      const withoutFresh = after.filter((ref) => ref !== freshRef);
      if (withoutFresh.join(',') !== before.join(','))
        throw new Error(
          `respacing reordered the Backlog: ${before.join(',')} → ${withoutFresh.join(',')}`,
        );
      const freshAt = after.indexOf(freshRef);
      if (after[freshAt - 1] !== above.ref || after[freshAt + 1] !== top.ref)
        throw new Error(
          `new story landed at ${String(freshAt)} (between ${String(after[freshAt - 1])} and ` +
            `${String(after[freshAt + 1])}), not between ${above.ref} and ${top.ref}`,
        );

      const freshPriority = await priorityOf(client, freshRef);
      return `two adjacent doubles respaced to whole ranks; the gated story landed at ${String(freshPriority)} between ${above.ref} and ${top.ref}`;
    },
  );

  const respaceOnMoveResult = await attempt(
    'a project-scoped bump respaces the Backlog when the float gap has closed (the dispatch 409 outage)',
    async () => {
      // The reorder twin of the creation check: move_code_priority_in_project midpoints against
      // the same two bounds, so the chevron hits the same wall the dispatch did.
      const projectTig = 'f5555555-5555-4555-8555-555555555555';
      const epicTig = 'f6666666-6666-4666-8666-666666666666';
      const projectVEL = 'f7777777-7777-4777-8777-777777777777';
      const epicVel = 'f8888888-8888-4888-8888-888888888888';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'TIG', 'Tight', 'ac3charland', 'tight'),
                  ($2, 'VEL', 'Velum', 'ac3charland', 'velum')`,
        [projectTig, projectVEL],
      );
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Tig Epic', 1, 'TIG-1'), ($3, $4, 'Vel Epic', 1, 'VEL-1')`,
        [epicTig, projectTig, epicVel, projectVEL],
      );

      // 40000 is in [2^15, 2^16), so its ULP is 2^-37 — the same adjacency one binade up, kept
      // clear of the ranks the creation check left behind.
      const above = await createStory(client, 'the tight rank above', projectVEL, epicVel);
      const top = await createStory(client, 'the tight project top', projectTig, epicTig);
      const low = await createStory(client, 'the story being bumped', projectTig, epicTig);
      await client.query(`update code_items set priority = 40000 where ref = $1`, [above.ref]);
      await client.query(
        `update code_items set priority = 40000 + power(2::float8, -37) where ref = $1`,
        [top.ref],
      );
      await client.query(`update code_items set priority = 41000 where ref = $1`, [low.ref]);

      await asRole(client, 'authenticated', () =>
        client.query(`select move_code_priority_in_project($1, $2)`, [low.ref, true]),
      );

      const { rows } = await client.query<{ ref: string }>(
        `select ref from code_items where ref = any($1) order by priority`,
        [[above.ref, top.ref, low.ref]],
      );
      const order = rows.map((row) => row.ref);
      if (order.join(',') !== [above.ref, low.ref, top.ref].join(','))
        throw new Error(
          `bumped story landed in order ${order.join(',')}, expected ` +
            [above.ref, low.ref, top.ref].join(','),
        );

      return `bumped above ${top.ref} without crossing ${above.ref}, through a respace`;
    },
  );

  const jumpRepliesWithRespaceResult = await attempt(
    'a respacing project-scoped bump replies with EVERY row it renumbered; a plain one replies with just the moved row (ALF-250)',
    async () => {
      // The reply is the only ordered channel an open tab has: Realtime echoes trail it, so a
      // reply carrying just the moved story leaves the tab showing that story on the new rank
      // scale and every other one on the old scale until the echoes arrive. A respace must
      // therefore answer with every row it rewrote, current rank and revision included.
      const projectA = 'f9999999-9999-4999-8999-999999999999';
      const epicA = 'fa999999-9999-4999-8999-999999999999';
      const projectB = 'fb999999-9999-4999-8999-999999999999';
      const epicB = 'fc999999-9999-4999-8999-999999999999';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'JMA', 'Jump A', 'ac3charland', 'jump-a'),
                  ($2, 'JMB', 'Jump B', 'ac3charland', 'jump-b')`,
        [projectA, projectB],
      );
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Jump A Epic', 1, 'JMA-1'), ($3, $4, 'Jump B Epic', 1, 'JMB-1')`,
        [epicA, projectA, epicB, projectB],
      );

      // 60000 is in [2^15, 2^16), so its ULP is 2^-37 — the adjacency the sibling check builds,
      // repeated well above every rank the earlier checks (or their respaces) left behind.
      const above = await createStory(client, 'the jump rank above', projectB, epicB);
      const top = await createStory(client, 'the jump project top', projectA, epicA);
      const low = await createStory(client, 'the jumped story', projectA, epicA);
      await client.query(`update code_items set priority = 60000 where ref = $1`, [above.ref]);
      await client.query(
        `update code_items set priority = 60000 + power(2::float8, -37) where ref = $1`,
        [top.ref],
      );
      await client.query(`update code_items set priority = 61000 where ref = $1`, [low.ref]);

      interface RankRow {
        readonly item_id: string;
        readonly ref: string;
        readonly priority: number;
        readonly priority_rev: string;
      }
      const ranks = async (): Promise<Map<string, RankRow>> => {
        const { rows } = await client.query<RankRow>(
          `select item_id, ref, priority, priority_rev from code_items`,
        );
        return new Map(rows.map((row): [string, RankRow] => [row.item_id, row]));
      };
      const jump = async (ref: string, toTop: boolean): Promise<readonly RankRow[]> => {
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<RankRow>(`select * from move_code_priority_in_project($1, $2)`, [
            ref,
            toTop,
          ]),
        );
        return rows;
      };

      // A jump above `top` midpoints 60000 against 60000 + 2^-37: no rank between them, so the
      // RPC respaces every story in the Backlog before it can place the jumped one.
      const respaced = await jump(low.ref, true);
      const current = await ranks();
      const stale = [...current.values()].filter((row) => {
        const replied = respaced.find((reply) => reply.item_id === row.item_id);
        return replied?.priority !== row.priority || replied.priority_rev !== row.priority_rev;
      });
      if (respaced.length !== current.size || stale.length > 0)
        throw new Error(
          `a respacing jump replied with ${String(respaced.length)} of the ${String(current.size)} ` +
            `code_items rows; ${String(stale.length)} missing or stale ` +
            `(e.g. ${stale
              .slice(0, 3)
              .map((row) => row.ref)
              .join(', ')})`,
        );
      const seededAbove = [...current.values()].find((row) => row.ref === above.ref);
      if (seededAbove?.priority === 60_000)
        throw new Error('the seeded ranks were not respaced — the fixture proves nothing');

      // The ranks are consecutive integers again, so a second jump takes a clean midpoint and
      // must reply with exactly the moved row, leaving every other story's revision alone.
      const before = await ranks();
      const plain = await jump(low.ref, false);
      const after = await ranks();
      const untouched = [...after.values()].filter(
        (row) => row.ref !== low.ref && row.priority_rev !== before.get(row.item_id)?.priority_rev,
      );
      const moved = after.get(plain[0]?.item_id ?? '');
      if (
        plain.length !== 1 ||
        moved?.ref !== low.ref ||
        plain[0]?.priority !== moved.priority ||
        plain[0].priority_rev !== moved.priority_rev
      )
        throw new Error(
          `a plain jump replied with ${String(plain.length)} row(s) (${plain.map((row) => row.ref).join(', ')}), ` +
            `expected exactly ${low.ref} at its stored rank`,
        );
      if (untouched.length > 0)
        throw new Error(
          `a plain jump re-stamped ${untouched.map((row) => row.ref).join(', ')}, not just ${low.ref}`,
        );

      return `a respacing jump replied with all ${String(respaced.length)} rows; a plain jump replied with only ${low.ref}`;
    },
  );

  const taskItemsColumnsResult = await attempt(
    'task_items view surfaces late-added items columns (priority, recurrence) (0011)',
    async () => {
      // A `select *` view freezes its column list at CREATE time, so columns added to `items`
      // after the view (recurrence in 0006, priority in 0010) stay invisible until it's recreated.
      // getAllItems() reads this view, so a dropped `priority` becomes `undefined` on every task and
      // crashes the By-Priority/folder/inbox lists. Round-trip a set value to prove the view carries it.
      const inserted = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, priority, recurrence)
             values ('prioritised task', 'task', 'high', '{"freq":"daily"}'::jsonb)
           returning id`,
        ),
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('item insert returned no id');
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{ priority: string | null; recurrence: unknown }>(
          `select priority, recurrence from task_items where id = $1`,
          [id],
        ),
      );
      const row = rows[0];
      if (!row) throw new Error('task_items did not return the inserted row');
      if (row.priority !== 'high')
        throw new Error(`priority not surfaced by the view (got ${String(row.priority)})`);
      if (row.recurrence === null || row.recurrence === undefined)
        throw new Error('recurrence not surfaced by the view');
      return `priority=${row.priority}, recurrence carried`;
    },
  );

  const intendedProjectResult = await attempt(
    'items.intended_project_id: code-only CHECK, task_items surfacing, on-delete-set-null (ALF-62)',
    async () => {
      // The CHECK (intended_project_id is null or item_type = 'code') must reject a non-code item.
      let rejected = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(
            `insert into items (title, item_type, intended_project_id) values ('bad', 'task', $1)`,
            [PROJECT],
          ),
        );
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('a non-code item was allowed to carry an intended project');

      // A code inbox item may carry it, and the task_items view (select i.*) must surface the
      // column — recreated in the migration so the late-added column isn't frozen out (see 0011).
      const inserted = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, intended_project_id)
             values ('project hint', 'code', $1) returning id`,
          [PROJECT],
        ),
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('code item insert returned no id');
      const surfaced = await asRole(client, 'authenticated', () =>
        client.query<{ intended_project_id: string | null }>(
          `select intended_project_id from task_items where id = $1`,
          [id],
        ),
      );
      if (surfaced.rows[0]?.intended_project_id !== PROJECT)
        throw new Error(
          `task_items did not surface intended_project_id (got ${String(surfaced.rows[0]?.intended_project_id)})`,
        );

      // on delete set null: deleting the assigned project clears the hint but keeps the row. Use a
      // throwaway project so the shared seed PROJECT (its code stories) is untouched.
      const tempProject = '33333333-3333-3333-3333-333333333333';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'TMP', 'Temp', 'ac3charland', 'temp')`,
        [tempProject],
      );
      const tempItem = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, intended_project_id)
             values ('temp hint', 'code', $1) returning id`,
          [tempProject],
        ),
      );
      const tempItemId = tempItem.rows[0]?.id;
      if (!tempItemId) throw new Error('temp code item insert returned no id');
      await client.query(`delete from projects where id = $1`, [tempProject]);
      const afterDelete = await asRole(client, 'authenticated', () =>
        client.query<{ intended_project_id: string | null }>(
          `select intended_project_id from items where id = $1`,
          [tempItemId],
        ),
      );
      if (afterDelete.rows.length !== 1)
        throw new Error('deleting the project deleted the inbox row (should only null the hint)');
      if (afterDelete.rows[0]?.intended_project_id !== null)
        throw new Error('intended_project_id was not nulled when the project was deleted');

      return 'CHECK enforced, view surfaces the column, on-delete nulls the hint';
    },
  );

  const intendedEpicResult = await attempt(
    'items.intended_epic_id: code-only CHECK, project-coherence trigger, delete cascades (ALF-170)',
    async () => {
      // The CHECK (intended_epic_id is null or item_type = 'code') must reject a non-code item —
      // a task and an unclassified row alike.
      for (const itemType of ['task', 'unclassified'] as const) {
        let rejected = false;
        try {
          await asRole(client, 'authenticated', () =>
            client.query(
              `insert into items (title, item_type, intended_epic_id) values ('bad', $1, $2)`,
              [itemType, EPIC],
            ),
          );
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`a ${itemType} item was allowed to carry an intended epic`);
      }

      // The coherence trigger: an epic hint with NO project hint is rejected on insert…
      let rejected = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(
            `insert into items (title, item_type, intended_epic_id) values ('bad', 'code', $1)`,
            [EPIC],
          ),
        );
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('an epic hint with no project hint was allowed');

      // …an epic from ANOTHER project is rejected on insert…
      rejected = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(
            `insert into items (title, item_type, intended_project_id, intended_epic_id)
               values ('bad', 'code', $1, $2)`,
            [PROJECT, EPIC_2],
          ),
        );
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('an epic from another project was allowed on insert');

      // …and a matching pair is permitted, with the view (recreated in 0027) surfacing it.
      const inserted = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, intended_project_id, intended_epic_id)
             values ('epic hint', 'code', $1, $2) returning id`,
          [PROJECT, EPIC],
        ),
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('a coherent project+epic pair was rejected');
      const surfaced = await asRole(client, 'authenticated', () =>
        client.query<{ intended_epic_id: string | null }>(
          `select intended_epic_id from task_items where id = $1`,
          [id],
        ),
      );
      if (surfaced.rows[0]?.intended_epic_id !== EPIC)
        throw new Error(
          `task_items did not surface intended_epic_id (got ${String(surfaced.rows[0]?.intended_epic_id)})`,
        );

      // The trigger also fires on UPDATE — moving the project out from under the epic raises.
      rejected = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(`update items set intended_project_id = $1 where id = $2`, [PROJECT_2, id]),
        );
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('an update breaking project/epic coherence was allowed');

      // on delete set null: deleting the epic clears the epic hint, keeps the project hint and
      // the row. A throwaway epic so the shared seed EPIC's stories are untouched.
      const temporaryEpic = '77777777-7777-7777-7777-777777777777';
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Temp Epic', 999, 'ALF-999')`,
        [temporaryEpic, PROJECT],
      );
      const tempItem = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, intended_project_id, intended_epic_id)
             values ('temp epic hint', 'code', $1, $2) returning id`,
          [PROJECT, temporaryEpic],
        ),
      );
      const tempItemId = tempItem.rows[0]?.id;
      if (!tempItemId) throw new Error('temp code item insert returned no id');
      await client.query(`delete from epics where id = $1`, [temporaryEpic]);
      const afterEpicDelete = await asRole(client, 'authenticated', () =>
        client.query<{ intended_project_id: string | null; intended_epic_id: string | null }>(
          `select intended_project_id, intended_epic_id from items where id = $1`,
          [tempItemId],
        ),
      );
      const epicDeleteRow = afterEpicDelete.rows[0];
      if (epicDeleteRow?.intended_epic_id !== null)
        throw new Error('intended_epic_id was not nulled when the epic was deleted');
      if (epicDeleteRow.intended_project_id !== PROJECT)
        throw new Error('deleting the epic should leave the project hint intact');

      // Deleting the PROJECT nulls both hints: the epics cascade away (nulling the epic hint via
      // this FK) and the project FK nulls its own. A throwaway project + epic + item.
      const temporaryProject = '88888888-8888-8888-8888-888888888888';
      await client.query(
        `insert into projects (id, key, name, repo_owner, repo_name)
           values ($1, 'TPE', 'Temp For Epic', 'ac3charland', 'temp-epic')`,
        [temporaryProject],
      );
      const temporaryProjectEpic = '99999999-9999-9999-9999-999999999999';
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref)
           values ($1, $2, 'Temp Project Epic', 1, 'TPE-1')`,
        [temporaryProjectEpic, temporaryProject],
      );
      const pairItem = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, intended_project_id, intended_epic_id)
             values ('both hints', 'code', $1, $2) returning id`,
          [temporaryProject, temporaryProjectEpic],
        ),
      );
      const pairItemId = pairItem.rows[0]?.id;
      if (!pairItemId) throw new Error('paired code item insert returned no id');
      await client.query(`delete from projects where id = $1`, [temporaryProject]);
      const afterProjectDelete = await asRole(client, 'authenticated', () =>
        client.query<{ intended_project_id: string | null; intended_epic_id: string | null }>(
          `select intended_project_id, intended_epic_id from items where id = $1`,
          [pairItemId],
        ),
      );
      const projectDeleteRow = afterProjectDelete.rows[0];
      if (
        projectDeleteRow?.intended_project_id !== null ||
        projectDeleteRow.intended_epic_id !== null
      )
        throw new Error('deleting the project did not null both hints');

      return 'CHECK + trigger enforced on insert and update, view surfaces the column, deletes null the hints';
    },
  );

  const subtaskShapeResult = await attempt(
    'enforce_subtask_shape: 1-deep code children, no family mixing (ALF-129)',
    async () => {
      // A code root with one code child — the legal epic-under-construction shape.
      const codeParent = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type) values ('shape parent', 'code') returning id`,
        ),
      );
      const codeParentId = codeParent.rows[0]?.id;
      if (!codeParentId) throw new Error('code parent insert returned no id');
      const codeChild = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, parent_id)
             values ('shape child', 'code', $1) returning id`,
          [codeParentId],
        ),
      );
      const codeChildId = codeChild.rows[0]?.id;
      if (!codeChildId) throw new Error('legal code child was rejected');

      const taskParent = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type) values ('shape task', 'task') returning id`,
        ),
      );
      const taskParentId = taskParent.rows[0]?.id;
      if (!taskParentId) throw new Error('task insert returned no id');

      const mustReject = async (label: string, sql: string, params: unknown[]) => {
        let rejected = false;
        try {
          await asRole(client, 'authenticated', () => client.query(sql, params));
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`${label} was NOT rejected`);
      };
      await mustReject(
        'a code child under a task parent',
        `insert into items (title, item_type, parent_id) values ('bad', 'code', $1)`,
        [taskParentId],
      );
      await mustReject(
        'a task child under a code parent',
        `insert into items (title, item_type, parent_id) values ('bad', 'task', $1)`,
        [codeParentId],
      );
      await mustReject(
        'a code child two levels deep',
        `insert into items (title, item_type, parent_id) values ('bad', 'code', $1)`,
        [codeChildId],
      );
      await mustReject(
        'nesting a code parent that has children',
        `update items set parent_id = $1 where id = $2`,
        [codeChildId, codeParentId],
      );
      // Clean up so later conversions aren't entangled with this fixture.
      await client.query(`delete from items where id = any($1)`, [[codeParentId, taskParentId]]);
      return 'legal 1-deep code child allowed; all four illegal shapes rejected';
    },
  );

  const convertToEpicResult = await attempt(
    'convert_to_code_epic: parent becomes the epic, children become top-of-project stories in display order (ALF-129)',
    async () => {
      // A code parent with three children in manual order, plus the project's current top
      // outstanding story (from earlier checks) that the group must land above.
      const topBefore = await client.query<{ priority: string }>(
        `select min(priority) as priority from code_items
          where project_id = $1 and factory_state not in ('done', 'abandoned')`,
        [PROJECT],
      );
      const projectTopBefore = Number(topBefore.rows[0]?.priority);
      const parent = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, notes, item_type)
             values ('Construction inbox', 'epic notes', 'code') returning id`,
        ),
      );
      const parentId = parent.rows[0]?.id;
      if (!parentId) throw new Error('parent insert returned no id');
      for (const [index, title] of ['S1', 'S2', 'S3'].entries()) {
        await asRole(client, 'authenticated', () =>
          client.query(
            `insert into items (title, item_type, parent_id, sort_order)
               values ($1, 'code', $2, $3)`,
            [title, parentId, index + 1],
          ),
        );
      }
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{ result: { epic: { name: string; notes: string }; stories: unknown[] } }>(
          `select convert_to_code_epic($1, $2) as result`,
          [parentId, PROJECT],
        ),
      );
      const result = rows[0]?.result;
      if (!result) throw new Error('convert_to_code_epic returned no result');
      if (result.epic.name !== 'Construction inbox' || result.epic.notes !== 'epic notes')
        throw new Error(
          `epic did not take the parent's title+notes (${JSON.stringify(result.epic)})`,
        );
      if (result.stories.length !== 3)
        throw new Error(`expected 3 stories, got ${String(result.stories.length)}`);

      // Display order === priority order, all above the project's previous top story.
      const ordered = await client.query<{ title: string; priority: string }>(
        `select i.title, c.priority from code_items c join items i on i.id = c.item_id
          where i.title = any($1) order by c.priority`,
        [['S1', 'S2', 'S3']],
      );
      const titles = ordered.rows.map((r) => r.title);
      if (JSON.stringify(titles) !== JSON.stringify(['S1', 'S2', 'S3']))
        throw new Error(`priority order is ${titles.join(',')}, expected S1,S2,S3`);
      const worstNew = Math.max(...ordered.rows.map((r) => Number(r.priority)));
      if (!(worstNew < projectTopBefore))
        throw new Error(
          `group did not land above the project's top (worst=${String(worstNew)}, top before=${String(projectTopBefore)})`,
        );

      // The code parent is deleted; the children have left task_items (they carry sidecars).
      const parentRows = await client.query(`select 1 from items where id = $1`, [parentId]);
      if (parentRows.rows.length > 0) throw new Error('code parent row was not deleted');
      const inTaskItems = await asRole(client, 'authenticated', () =>
        client.query(`select 1 from task_items where title = any($1)`, [['S1', 'S2', 'S3']]),
      );
      if (inTaskItems.rows.length > 0) throw new Error('children still visible in task_items');
      return `epic carries title+notes; priorities S1<S2<S3, all above ${String(projectTopBefore)}; parent deleted`;
    },
  );

  const convertTaskParentResult = await attempt(
    'convert_to_code_epic: a task parent completes, keeping its completed children (ALF-129)',
    async () => {
      const parent = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type) values ('Decomposed task', 'task') returning id`,
        ),
      );
      const parentId = parent.rows[0]?.id;
      if (!parentId) throw new Error('parent insert returned no id');
      await asRole(client, 'authenticated', () =>
        client.query(
          `insert into items (title, item_type, parent_id, sort_order) values ('T1', 'task', $1, 1)`,
          [parentId],
        ),
      );
      await asRole(client, 'authenticated', () =>
        client.query(
          `insert into items (title, item_type, parent_id, sort_order, status, completed_at)
             values ('Done sub', 'task', $1, 2, 'completed', now())`,
          [parentId],
        ),
      );
      await asRole(client, 'authenticated', () =>
        client.query(`select convert_to_code_epic($1, $2)`, [parentId, PROJECT]),
      );
      const after = await client.query<{ title: string; status: string; parent_id: string | null }>(
        `select title, status, parent_id from items where id = $1 or parent_id = $1`,
        [parentId],
      );
      const parentRow = after.rows.find((r) => r.title === 'Decomposed task');
      const doneChild = after.rows.find((r) => r.title === 'Done sub');
      if (parentRow?.status !== 'completed') throw new Error('task parent was not completed');
      if (doneChild?.parent_id !== parentId)
        throw new Error('completed child did not stay beneath the completed parent');
      const t1 = await client.query<{ count: string }>(
        `select count(*)::text as count from code_items c join items i on i.id = c.item_id
          where i.title = 'T1'`,
      );
      if (t1.rows[0]?.count !== '1') throw new Error('active child T1 did not become a story');
      return 'parent completed, completed child kept beneath it, active child converted';
    },
  );

  const codeStoryListReadResult = await attempt(
    'authenticated can select from v_code_stories — the GET /api/code list read (ALF-124)',
    async () => {
      // The exact read the Code view hits: `select * from v_code_stories` as the browser's
      // `authenticated` role. `v_code_stories` is `security_invoker`, so it runs as the caller and
      // needs a table GRANT — but `drop view` (0014, to widen `priority`) also dropped the select
      // grant 0002 gave it, and 0014 recreated the view with `create view` (not `create or replace`,
      // which would preserve grants) without re-granting. The result: `permission denied for view
      // v_code_stories` → PostgrestError 42501 → the route's `mapSupabaseError` returns 500, so the
      // Code view 500'd on every device. Earlier checks already seeded stories, so a working grant
      // must return rows here.
      const total = await client.query<{ count: string }>(
        `select count(*)::text as count from v_code_stories`,
      );
      if ((total.rows[0]?.count ?? '0') === '0')
        throw new Error('precondition failed: no code stories seeded to read');
      const rows = await asRole(client, 'authenticated', () =>
        client.query<{ ref: string }>(`select ref from v_code_stories order by ref_number`),
      );
      if (rows.rows.length === 0)
        throw new Error('authenticated saw zero rows — select grant on v_code_stories is missing');
      return `authenticated read ${String(rows.rows.length)} stories from v_code_stories`;
    },
  );

  const epicSpecColumnsResult = await attempt(
    'epics carries the four nullable epic-spec columns the Worker writes (ALF-130)',
    async () => {
      const { rows } = await client.query<{ column_name: string; is_nullable: string }>(
        `select column_name, is_nullable from information_schema.columns
          where table_name = 'epics'
            and column_name in ('spec_path', 'spec_sha', 'spec_markdown', 'refinement_pr_url')
          order by column_name`,
      );
      const missing = ['refinement_pr_url', 'spec_markdown', 'spec_path', 'spec_sha'].filter(
        (name) => !rows.some((row) => row.column_name === name),
      );
      if (missing.length > 0) throw new Error(`epics is missing ${missing.join(', ')}`);
      // Every existing epic pre-dates the columns, so a NOT NULL one would have failed the
      // migration outright — and the browser never writes them, only the Worker does.
      const required = rows
        .filter((row) => row.is_nullable !== 'YES')
        .map((row) => row.column_name);
      if (required.length > 0)
        throw new Error(`epic-spec columns must be nullable: ${required.join(', ')}`);
      return 'spec_path, spec_sha, spec_markdown, refinement_pr_url all present and nullable';
    },
  );

  const epicSpecViewResult = await attempt(
    'v_code_stories exposes epic_spec_path to authenticated (the 0017 grant regression class)',
    async () => {
      // 0020 re-declared the view to append `epic_spec_path`. `create or replace` preserves the
      // SELECT grant; a drop/create would silently drop it and 500 the whole Code view (ALF-124).
      // Assert BOTH: the column is there AND authenticated can still read the view through it.
      const epic = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
      await client.query(
        `insert into epics (id, project_id, name, ref_number, ref, spec_path)
           values ($1, $2, 'Spec-carrying epic', 130, 'ALF-130', 'docs/specs/epics/ALF-130.html')`,
        [epic, PROJECT],
      );
      const { ref } = await createStory(client, 'story under a specced epic', PROJECT, epic);
      const rows = await asRole(client, 'authenticated', () =>
        client.query<{ epic_spec_path: string | null }>(
          `select epic_spec_path from v_code_stories where ref = $1`,
          [ref],
        ),
      );
      const path = rows.rows[0]?.epic_spec_path;
      if (path !== 'docs/specs/epics/ALF-130.html')
        throw new Error(`authenticated read epic_spec_path as ${String(path)}`);
      return `authenticated read epic_spec_path=${path} through v_code_stories`;
    },
  );

  const requiresRefinementResult = await attempt(
    'create_code_story keeps ONE signature after 0025 and honours p_requires_refinement (ALF-137)',
    async () => {
      // 0025 had to DROP the 4-arg signature before creating the 5-arg one. Adding a defaulted
      // parameter instead would leave TWO candidate functions, and PostgREST's existing
      // 4-named-arg call would match both — `function ... is not unique`, story creation 500s.
      const { rows: signatures } = await client.query<{ count: string }>(
        `select count(*)::text as count from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'create_code_story'`,
      );
      const count = signatures[0]?.count ?? '0';
      if (count !== '1') throw new Error(`expected exactly 1 create_code_story, found ${count}`);

      // The 4-named-arg call PostgREST already makes still resolves…
      const legacy = await asRole(client, 'authenticated', () =>
        client.query<{ factory_state: string; requires_refinement: boolean }>(
          `select factory_state::text, requires_refinement
             from create_code_story(p_project := $1, p_epic := $2, p_title := $3, p_notes := null)`,
          [PROJECT, EPIC, 'four-named-args still resolves'],
        ),
      );
      const legacyRow = legacy.rows[0];
      if (legacyRow?.factory_state !== 'needs_refinement' || !legacyRow.requires_refinement)
        throw new Error(`4-arg call landed at ${String(legacyRow?.factory_state)}`);

      // …and clearing the flag lands the story straight in ready_for_dev.
      const marked = await asRole(client, 'authenticated', () =>
        client.query<{ factory_state: string; requires_refinement: boolean }>(
          `select factory_state::text, requires_refinement
             from create_code_story(p_project := $1, p_epic := $2, p_title := $3,
                                    p_requires_refinement := false)`,
          [PROJECT, EPIC, 'no spec needed'],
        ),
      );
      const markedRow = marked.rows[0];
      if (markedRow?.factory_state !== 'ready_for_dev' || markedRow.requires_refinement)
        throw new Error(
          `p_requires_refinement := false landed at ${String(markedRow?.factory_state)}`,
        );
      return `1 signature; 4-arg → needs_refinement, flag cleared → ready_for_dev`;
    },
  );

  const gateRequiresRefinementResult = await attempt(
    'enter_code_module keeps ONE signature after 0033 and honours p_requires_refinement (ALF-215)',
    async () => {
      // Same trap 0025 documented for create_code_story: 0033 had to DROP the 3-arg signature
      // before creating the 4-arg one, or PostgREST's existing 3-named-arg call would match both
      // candidates and every gate would 500 with `function ... is not unique`.
      const { rows: signatures } = await client.query<{ count: string }>(
        `select count(*)::text as count from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'enter_code_module'`,
      );
      const count = signatures[0]?.count ?? '0';
      if (count !== '1') throw new Error(`expected exactly 1 enter_code_module, found ${count}`);

      const gate = async (title: string, named: string) => {
        const inserted = await asRole(client, 'authenticated', () =>
          client.query<{ id: string }>(
            `insert into items (title, item_type) values ($1, 'unclassified') returning id`,
            [title],
          ),
        );
        const itemId = inserted.rows[0]?.id;
        if (!itemId) throw new Error('item insert returned no id');
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<{ factory_state: string; requires_refinement: boolean }>(
            `select factory_state::text, requires_refinement
               from enter_code_module(p_item := $1, p_project := $2, p_epic := $3${named})`,
            [itemId, PROJECT, EPIC],
          ),
        );
        const row = rows[0];
        if (!row) throw new Error('enter_code_module returned no row');
        return row;
      };

      // The 3-named-arg call PostgREST already makes still resolves, at the old landing…
      const legacy = await gate('three-named-args still resolves', '');
      if (legacy.factory_state !== 'needs_refinement' || !legacy.requires_refinement)
        throw new Error(`3-arg gate landed at ${legacy.factory_state}`);

      // …and clearing the flag admits the item straight into ready_for_dev.
      const marked = await gate('Bug: skips refinement', ', p_requires_refinement := false');
      if (marked.factory_state !== 'ready_for_dev' || marked.requires_refinement)
        throw new Error(`p_requires_refinement := false gated to ${marked.factory_state}`);
      return '1 signature; 3-arg → needs_refinement, flag cleared → ready_for_dev';
    },
  );

  const epicRealtimeResult = await attempt(
    'epics is in the supabase_realtime publication so a snapshot reaches an open board',
    async () => {
      const { rows } = await client.query<{ tablename: string }>(
        `select tablename from pg_publication_tables
          where pubname = 'supabase_realtime' and tablename = 'epics'`,
      );
      if (rows.length === 0) throw new Error('epics is not published to supabase_realtime');
      return 'epics published to supabase_realtime';
    },
  );

  const habitSchemaResult = await attempt(
    'habits: the check constraints reject an empty criteria list, a bad weekday, and an over-large allowance (ALF-147)',
    async () => {
      const rejected: string[] = [];
      const cases: [string, string][] = [
        ['habits_criteria_non_empty', `'[]'::jsonb, '{1,2,3,4,5,6,7}', 0`],
        ['habits_criteria_non_empty', `'{"key":"k"}'::jsonb, '{1,2,3,4,5,6,7}', 0`],
        ['habits_active_days_valid', `'[{"key":"k"}]'::jsonb, '{0,1}', 0`],
        ['habits_active_days_valid', `'[{"key":"k"}]'::jsonb, '{}', 0`],
        ['habits_allowance_range', `'[{"key":"k"}]'::jsonb, '{1,2,3}', 8`],
      ];
      for (const [name, values] of cases) {
        try {
          await client.query(
            `insert into habits (name, criteria, active_days, allowance) values ('bad', ${values})`,
          );
        } catch {
          rejected.push(name);
          continue;
        }
        throw new Error(`${name} accepted a row it should reject (${values})`);
      }
      return `rejected: ${rejected.join(', ')}`;
    },
  );

  const habitEntryUniqueResult = await attempt(
    'habit_entries: one row per (habit_id, entry_date), which is what makes logging an upsert (ALF-147)',
    async () => {
      const habit = 'aaaaaaaa-0000-4000-8000-000000000001';
      await client.query(
        `insert into habits (id, name, criteria) values ($1, 'Morning routine', '[{"key":"light"}]'::jsonb)`,
        [habit],
      );
      await client.query(
        `insert into habit_entries (habit_id, entry_date, status) values ($1, '2026-07-27', 'met')`,
        [habit],
      );
      let denied = false;
      try {
        await client.query(
          `insert into habit_entries (habit_id, entry_date, status) values ($1, '2026-07-27', 'missed')`,
          [habit],
        );
      } catch {
        denied = true;
      }
      if (!denied) throw new Error('a duplicate (habit_id, entry_date) was accepted');
      // The same write as an upsert is the correction path, and it must land on the one row.
      await client.query(
        `insert into habit_entries (habit_id, entry_date, status) values ($1, '2026-07-27', 'missed')
           on conflict (habit_id, entry_date) do update set status = excluded.status`,
        [habit],
      );
      const { rows } = await client.query<{ count: string; status: string }>(
        `select count(*)::text as count, max(status::text) as status
           from habit_entries where habit_id = $1`,
        [habit],
      );
      const settled = rows[0];
      if (settled?.count !== '1') {
        throw new Error(`upsert left ${settled?.count ?? 'no'} rows`);
      }
      return `duplicate rejected; upsert left 1 row at status=${settled.status}`;
    },
  );

  const habitCascadeResult = await attempt(
    'habit_entries: deleting a habit takes its logged days with it (ALF-147)',
    async () => {
      const habit = 'aaaaaaaa-0000-4000-8000-000000000002';
      await client.query(
        `insert into habits (id, name, criteria) values ($1, 'Doomed', '[{"key":"light"}]'::jsonb)`,
        [habit],
      );
      await client.query(
        `insert into habit_entries (habit_id, entry_date, status) values ($1, '2026-07-27', 'met')`,
        [habit],
      );
      await client.query(`delete from habits where id = $1`, [habit]);
      const { rows } = await client.query<{ count: string }>(
        `select count(*)::text as count from habit_entries where habit_id = $1`,
        [habit],
      );
      if (rows[0]?.count !== '0') throw new Error(`${rows[0]?.count ?? '?'} orphaned entries left`);
      return 'entries cascaded with the habit';
    },
  );

  const habitGrantsResult = await attempt(
    'habits + habit_entries: the authenticated role can read and write both tables (the 0008/0017 grant class)',
    async () => {
      const habit = 'aaaaaaaa-0000-4000-8000-000000000003';
      return asRole(client, 'authenticated', async () => {
        await client.query(
          `insert into habits (id, name, criteria) values ($1, 'As authenticated', '[{"key":"light"}]'::jsonb)`,
          [habit],
        );
        await client.query(
          `insert into habit_entries (habit_id, entry_date, status, results)
             values ($1, '2026-07-27', 'met', '{"light":true}'::jsonb)`,
          [habit],
        );
        const { rows } = await client.query<{ status: string }>(
          `select status::text as status from habit_entries where habit_id = $1`,
          [habit],
        );
        if (rows[0]?.status !== 'met')
          throw new Error('authenticated could not read its own write');
        return 'authenticated inserted and read back both tables';
      });
    },
  );

  const folderSortOrderResult = await attempt(
    'folders: authenticated can create one (the sequence-default grant class of 0008) and reorder it to a midpoint rank (ALF-153)',
    async () => {
      return asRole(client, 'authenticated', async () => {
        // No explicit sort_order: the column default calls nextval(), which needs USAGE on the
        // sequence as `authenticated` — the exact grant 0008 was written to fix.
        const inserted = await client.query<{ id: string; sort_order: string }>(
          `insert into folders (name) values ('Work'), ('Home')
             returning id, sort_order::text as sort_order`,
        );
        const [first, second] = inserted.rows;
        if (first === undefined || second === undefined)
          throw new Error('expected two folders back');
        if (Number(first.sort_order) >= Number(second.sort_order))
          throw new Error('a fresh folder must append below the previous one');

        // A reorder is one UPDATE to a fractional rank — no neighbour is renumbered.
        const midpoint = (Number(first.sort_order) + Number(second.sort_order)) / 2;
        await client.query(`update folders set sort_order = $1 where id = $2`, [
          midpoint,
          second.id,
        ]);
        const { rows } = await client.query<{ name: string }>(
          `select name from folders order by sort_order asc`,
        );
        const order = rows.map((row) => row.name).join(' → ');
        if (order !== 'Work → Home')
          throw new Error(`expected the midpoint rank to leave Home below Work, got ${order}`);
        return `authenticated inserted ranks ${first.sort_order}, ${second.sort_order}; midpoint ${String(midpoint)} keeps ${order}`;
      });
    },
  );

  const entityDescriptionResult = await attempt(
    'folders and projects carry a nullable description capped at 500 chars (ALF-179)',
    async () => {
      const { rows } = await client.query<{ table_name: string; is_nullable: string }>(
        `select table_name, is_nullable from information_schema.columns
          where table_name in ('folders', 'projects') and column_name = 'description'
          order by table_name`,
      );
      const missing = ['folders', 'projects'].filter(
        (name) => !rows.some((row) => row.table_name === name),
      );
      if (missing.length > 0)
        throw new Error(`missing description column on ${missing.join(', ')}`);
      // Every row pre-dates the column, so NOT NULL would have failed the migration outright —
      // and "undescribed" stays a legal state forever, not just until the first save.
      const required = rows.filter((row) => row.is_nullable !== 'YES').map((row) => row.table_name);
      if (required.length > 0)
        throw new Error(`description must be nullable on ${required.join(', ')}`);

      // The cap is the backstop under the zod `.max(500)`: the DB refuses an essay even if a
      // caller reaches the table without passing through the route.
      const tooLong = 'x'.repeat(501);
      const rejected: string[] = [];
      for (const [table, insert] of [
        ['folders', `insert into folders (name, description) values ('Capped', $1)`],
        [
          'projects',
          `insert into projects (key, name, repo_owner, repo_name, description)
             values ('CAP', 'Capped', 'ac3charland', 'alfred', $1)`,
        ],
      ] as const) {
        try {
          await client.query(insert, [tooLong]);
        } catch {
          rejected.push(table);
        }
      }
      const accepted = ['folders', 'projects'].filter((table) => !rejected.includes(table));
      if (accepted.length > 0)
        throw new Error(`${accepted.join(', ')} accepted a 501-character description`);
      return 'both columns nullable; both CHECKs rejected 501 characters';
    },
  );

  const habitAnonResult = await attempt(
    'anon sees zero habits despite rows existing (RLS read)',
    async () => {
      const total = await client.query<{ count: string }>(
        `select count(*)::text as count from habits`,
      );
      const visible = await asRole(client, 'anon', () =>
        client.query<{ count: string }>(`select count(*)::text as count from habits`),
      );
      if (total.rows[0]?.count === '0')
        throw new Error('precondition failed: no habits to test RLS against');
      if (visible.rows[0]?.count !== '0')
        throw new Error(`anon saw ${visible.rows[0]?.count ?? '?'} habits; RLS should hide all`);
      return `admin sees ${total.rows[0]?.count ?? '?'}, anon sees 0`;
    },
  );

  const anonInsertResult = await attempt('anon cannot insert (RLS write denial)', async () => {
    let denied = false;
    try {
      await asRole(client, 'anon', () => client.query(`insert into items (title) values ('nope')`));
    } catch {
      denied = true;
    }
    if (!denied) throw new Error('anon insert was NOT denied');
    return 'anon insert rejected by RLS';
  });

  const anonReadResult = await attempt(
    'anon sees zero code_items rows despite rows existing (RLS read)',
    async () => {
      const total = await client.query<{ count: string }>(
        `select count(*)::text as count from code_items`,
      );
      const visible = await asRole(client, 'anon', () =>
        client.query<{ count: string }>(`select count(*)::text as count from code_items`),
      );
      const totalCount = total.rows[0]?.count ?? '0';
      const anonCount = visible.rows[0]?.count ?? '0';
      if (totalCount === '0')
        throw new Error('precondition failed: no code_items to test RLS against');
      if (anonCount !== '0') throw new Error(`anon saw ${anonCount} rows; RLS should hide all`);
      return `admin sees ${totalCount}, anon sees ${anonCount}`;
    },
  );

  const dispatchBackfillResult = await attempt(
    'the dispatch backfill leaves every foldered item dispatched and every other item in the Inbox (ALF-168)',
    async () => {
      const rows = await replayDispatchBackfill(client);
      const expected = [
        { title: 'filed subtask', dispatched: true },
        { title: 'filed task', dispatched: true },
        { title: 'inbox capture', dispatched: false },
      ];
      const actual = rows.map((row) => `${row.title}=${String(row.dispatched)}`).join(', ');
      const wanted = expected.map((row) => `${row.title}=${String(row.dispatched)}`).join(', ');
      if (actual !== wanted) throw new Error(`expected ${wanted}, got ${actual}`);
      return `pre-existing rows after the migration: ${actual}`;
    },
  );

  const prRatioExclusionBackfillResult = await attempt(
    'the PR-ratio exclusion migration ticks only ac3charland/knowledge among existing projects (ALF-276)',
    async () => {
      const rows = await replayPrRatioExclusion(client);
      const actual = rows.map((row) => `${row.repo}=${String(row.excluded)}`).join(', ');
      const wanted =
        'ac3charland/alfred=false, ac3charland/knowledge=true, someone-else/knowledge=false';
      if (actual !== wanted) throw new Error(`expected ${wanted}, got ${actual}`);
      return `pre-existing rows after the migration: ${actual}`;
    },
  );

  const prRatioExclusionDefaultResult = await attempt(
    'a project counts on the PR ratio unless flagged — exclude_from_pr_ratio is not null default false (ALF-276)',
    async () => {
      // The main connection ran the migration over no projects at all — its update a no-op — so
      // the seeded project, inserted without the column, carries the default.
      const { rows } = await client.query<{ excluded: boolean | null }>(
        `select exclude_from_pr_ratio as excluded from projects where id = $1`,
        [PROJECT],
      );
      if (rows[0]?.excluded !== false)
        throw new Error(`expected false, got ${String(rows[0]?.excluded)}`);
      const refused = await client
        .query(`update projects set exclude_from_pr_ratio = null where id = $1`, [PROJECT])
        .then(
          () => false,
          () => true,
        );
      if (!refused) throw new Error('a null exclude_from_pr_ratio was accepted');
      return 'default false; null refused';
    },
  );

  const dispatchInheritanceResult = await attempt(
    'a new item inherits residency from its parent, else from its folder (ALF-168)',
    async () => {
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Inheritance') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');

      const insert = async (
        columns: string,
        values: readonly unknown[],
      ): Promise<{ id: string; dispatched_at: string | null }> => {
        const placeholders = values.map((_, index) => `$${String(index + 1)}`).join(', ');
        // `::text`, so two rows' residency compares by VALUE — `pg` parses timestamptz into a
        // Date, and two equal instants are two different objects under `!==`.
        const { rows } = await client.query<{ id: string; dispatched_at: string | null }>(
          `insert into items (${columns}) values (${placeholders})
             returning id, dispatched_at::text as dispatched_at`,
          [...values],
        );
        const row = rows[0];
        if (row === undefined) throw new Error('insert returned no row');
        return row;
      };

      const filed = await insert('title, item_type, folder_id', ['filed', 'task', folder]);
      if (filed.dispatched_at === null)
        throw new Error('an item created with a folder must be dispatched on insert');

      const captured = await insert('title, item_type', ['captured', 'task']);
      if (captured.dispatched_at !== null)
        throw new Error('a plain capture must stay in the Inbox');

      const filedChild = await insert('title, item_type, folder_id, parent_id', [
        'filed child',
        'task',
        folder,
        filed.id,
      ]);
      if (filedChild.dispatched_at !== filed.dispatched_at)
        throw new Error('a child must adopt its parent’s residency exactly, not its own now()');

      const inboxChild = await insert('title, item_type, parent_id', [
        'inbox child',
        'task',
        captured.id,
      ]);
      if (inboxChild.dispatched_at !== null)
        throw new Error('a child of an undispatched parent must stay in the Inbox');

      return 'folder → dispatched; no folder → Inbox; child adopts its parent’s residency either way';
    },
  );

  const dispatchFolderDeleteResult = await attempt(
    'deleting a folder returns its items to the Inbox — both fields (ALF-168)',
    async () => {
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Doomed') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');
      const { rows: itemRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type, folder_id) values ('homeless soon', 'task', $1)
           returning id`,
        [folder],
      );
      const item = itemRows[0]?.id;
      if (item === undefined) throw new Error('could not seed an item');

      await client.query(`delete from folders where id = $1`, [folder]);

      const { rows } = await client.query<{
        folder_id: string | null;
        dispatched_at: string | null;
      }>(`select folder_id, dispatched_at from items where id = $1`, [item]);
      const row = rows[0];
      if (row === undefined) throw new Error('the item was deleted along with its folder');
      if (row.folder_id !== null || row.dispatched_at !== null)
        throw new Error(
          `expected both fields null, got folder_id=${String(row.folder_id)} dispatched_at=${String(row.dispatched_at)}`,
        );
      return 'folder_id and dispatched_at both cleared — the item is back in the Inbox';
    },
  );

  const dispatchCheckResult = await attempt(
    'the database refuses a dispatched task with no folder, and accepts a dispatched code item (ALF-168)',
    async () => {
      let rejected = '';
      try {
        await client.query(
          `insert into items (title, item_type, dispatched_at) values ('nowhere', 'task', now())`,
        );
      } catch (error) {
        rejected = error instanceof Error ? error.message : String(error);
      }
      if (rejected === '')
        throw new Error('a dispatched folderless TASK was accepted — it would render nowhere');
      if (!rejected.includes('items_dispatched_needs_folder'))
        throw new Error(`rejected by the wrong constraint: ${rejected}`);

      // A code item is the deliberate exception: it leaves for the factory, which has no folders.
      const { rows } = await client.query<{ dispatched_at: string | null }>(
        `insert into items (title, item_type, dispatched_at) values ('gated', 'code', now())
           returning dispatched_at`,
      );
      if (rows[0]?.dispatched_at == undefined)
        throw new Error('a dispatched folderless CODE item should have been accepted');

      // And the shape the whole column exists for: a folder written onto an Inbox row with no
      // dispatch. The CHECK must permit it — a guess about where an item belongs is not a
      // decision to send it there, so the item stays put.
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Guessed') returning id`,
      );
      const { rows: guessRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('a capture', 'task') returning id`,
      );
      await client.query(`update items set folder_id = $1 where id = $2`, [
        folderRows[0]?.id,
        guessRows[0]?.id,
      ]);
      const { rows: stillInbox } = await client.query<{ in_inbox: boolean }>(
        `select dispatched_at is null as in_inbox from items where id = $1`,
        [guessRows[0]?.id],
      );
      if (stillInbox[0]?.in_inbox !== true)
        throw new Error('writing a folder onto an Inbox row must not move it out of the Inbox');

      return 'task rejected; code item accepted; a folder written onto an Inbox row leaves it there';
    },
  );

  const dispatchOnGateResult = await attempt(
    'enter_code_module and convert_to_code_epic stamp dispatched_at, and task_items surfaces it (ALF-168)',
    async () => {
      const { rows: gateRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('gate me', 'task') returning id`,
      );
      const gated = gateRows[0]?.id;
      if (gated === undefined) throw new Error('could not seed an inbox item');
      // The view-recreation guard: an items column added after `task_items` was created is
      // invisible to `select i.*` until the view is recreated (the 0011/0013 freeze).
      const { rows: viewRows } = await client.query<{ dispatched_at: string | null }>(
        `select dispatched_at from task_items where id = $1`,
        [gated],
      );
      if (viewRows.length !== 1)
        throw new Error('the seeded inbox item is missing from the task_items view');
      if (viewRows[0]?.dispatched_at !== null)
        throw new Error('a plain capture should read back undispatched through the view');

      await asRole(client, 'authenticated', () =>
        client.query(`select enter_code_module($1, $2, $3)`, [gated, PROJECT, EPIC]),
      );
      const { rows: gatedRows } = await client.query<{ dispatched_at: string | null }>(
        `select dispatched_at from items where id = $1`,
        [gated],
      );
      if (gatedRows[0]?.dispatched_at == undefined)
        throw new Error('enter_code_module left the admitted item undispatched');

      const { rows: parentRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('decomposed', 'task') returning id`,
      );
      const parent = parentRows[0]?.id;
      if (parent === undefined) throw new Error('could not seed a parent');
      const { rows: childRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type, parent_id) values ('a child', 'task', $1)
           returning id`,
        [parent],
      );
      const child = childRows[0]?.id;
      if (child === undefined) throw new Error('could not seed a child');
      await asRole(client, 'authenticated', () =>
        client.query(`select convert_to_code_epic($1, $2)`, [parent, PROJECT]),
      );
      const { rows: convertedRows } = await client.query<{ dispatched_at: string | null }>(
        `select dispatched_at from items where id = $1`,
        [child],
      );
      if (convertedRows[0]?.dispatched_at == undefined)
        throw new Error('convert_to_code_epic left the converted child undispatched');

      return 'task_items surfaces dispatched_at; both factory RPCs stamp the rows they consume';
    },
  );

  const classifierColumnsResult = await attempt(
    'items carries the classifier provenance columns and task_items surfaces them (ALF-171)',
    async () => {
      const { rows } = await client.query<{
        column_name: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `select column_name, is_nullable, column_default from information_schema.columns
          where table_name = 'items'
            and column_name in ('classified_at', 'classified_provider', 'classified_model',
                                'classified_prompt_version', 'classified_guess',
                                'classify_attempts')
          order by column_name`,
      );
      if (rows.length !== 6)
        throw new Error(`expected 6 provenance columns, found ${String(rows.length)}`);

      // Every one is nullable except the attempt counter, which must default to 0 — the sweep
      // predicate compares against it, and a null would drop every row out of `lt.5`.
      const required = rows.filter((row) => row.is_nullable !== 'YES').map((r) => r.column_name);
      if (required.join(',') !== 'classify_attempts')
        throw new Error(`unexpected non-nullable columns: ${required.join(', ') || 'none'}`);
      const attempts = rows.find((row) => row.column_name === 'classify_attempts');
      if (attempts?.column_default !== '0')
        throw new Error(`classify_attempts default is ${String(attempts?.column_default)}, not 0`);

      // The view-recreation guard (the 0011/0013/0026 freeze): a column added to items after
      // task_items was created stays invisible to `select i.*` until the view is recreated, and
      // getAllItems() reads the view with the TABLE row type.
      const { rows: viewRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('provenance probe', 'task') returning id`,
      );
      const probe = viewRows[0]?.id;
      if (probe === undefined) throw new Error('could not seed the probe item');
      const surfaced = await asRole(client, 'authenticated', () =>
        client.query<{ classified_at: string | null; classified_guess: unknown }>(
          `select classified_at, classified_guess, classify_attempts from task_items where id = $1`,
          [probe],
        ),
      );
      if (surfaced.rows.length !== 1)
        throw new Error('task_items does not surface the new provenance columns');

      return 'six columns, classify_attempts not null default 0, all readable through task_items';
    },
  );

  const classifierClaimResult = await attempt(
    'a LABEL edit claims an unclassified item; content, type and a cascade do not (ALF-202)',
    async () => {
      const insert = async (columns: string, values: readonly unknown[]): Promise<string> => {
        const placeholders = values.map((_, index) => `$${String(index + 1)}`).join(', ');
        const { rows } = await client.query<{ id: string }>(
          `insert into items (${columns}) values (${placeholders}) returning id`,
          [...values],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('insert returned no id');
        return id;
      };
      // Rendered in UTC: `::text` on a timestamptz uses the session zone, and the date prefix
      // this assertion checks would differ on a machine outside UTC.
      const provenanceOf = async (
        id: string,
      ): Promise<{ classified_at: string | null; classified_provider: string | null }> => {
        const { rows } = await client.query<{
          classified_at: string | null;
          classified_provider: string | null;
        }>(
          `select (classified_at at time zone 'utc')::text as classified_at, classified_provider
             from items where id = $1`,
          [id],
        );
        const row = rows[0];
        if (row === undefined) throw new Error('the item disappeared');
        return row;
      };
      const stillEligible = async (id: string, what: string): Promise<void> => {
        const { classified_at } = await provenanceOf(id);
        if (classified_at !== null) throw new Error(`editing ${what} claimed the item`);
      };

      // 1. Neither the captured TEXT nor the TYPE claims. Title and notes are what the classifier
      //    READS, so improving them must not cancel the reading; the type is locked against the
      //    model in the Worker instead, which is what lets a capture be classified (the only way
      //    to give it children) and still be swept.
      const capture = await insert('title', ['plan mom’s birthday']);
      await client.query(`update items set title = 'plan Mom’s birthday' where id = $1`, [capture]);
      await stillEligible(capture, 'the title');
      await client.query(`update items set notes = 'cake, restaurant, card' where id = $1`, [
        capture,
      ]);
      await stillEligible(capture, 'the notes');
      await client.query(`update items set item_type = 'task' where id = $1`, [capture]);
      await stillEligible(capture, 'item_type');

      // 2. A label does claim — and leaves the provenance null, which is how a human claim stays
      //    distinguishable from a verdict. The same row, one edit later.
      const { rows: familyRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Family') returning id`,
      );
      const family = familyRows[0]?.id;
      if (family === undefined) throw new Error('could not seed a folder');
      await client.query(`update items set folder_id = $2 where id = $1`, [capture, family]);
      const afterLabel = await provenanceOf(capture);
      if (afterLabel.classified_at === null)
        throw new Error('setting a folder did not claim the item');
      if (afterLabel.classified_provider !== null)
        throw new Error('a human claim wrongly stamped a provider');

      // 3. Both directions, for both scalar labels. On an unjudged row the value being cleared can
      //    only have come from the owner or from the capture that created it, so emptying one says
      //    as much about the label as setting one does — and a rule where it did not claim would
      //    let the next tick put a value straight back into a field just emptied.
      const prioritised = await insert('title, item_type', ['set a priority', 'task']);
      await client.query(`update items set priority = 'high' where id = $1`, [prioritised]);
      const afterPriority = await provenanceOf(prioritised);
      if (afterPriority.classified_at === null)
        throw new Error('setting a priority did not claim the item');

      const dated = await insert('title, item_type, due_date', [
        'clear a due date',
        'task',
        '2026-08-07',
      ]);
      await stillEligible(dated, 'nothing yet — the insert itself');
      await client.query(`update items set due_date = null where id = $1`, [dated]);
      const afterClear = await provenanceOf(dated);
      if (afterClear.classified_at === null)
        throw new Error('clearing a due date did not claim the item');

      // 4. The classifier stamping its own verdict is not double-stamped: the value it wrote
      //    survives, even though the same statement changes watched fields.
      const stamped = '2020-01-02 03:04:05+00';
      const judged = await insert('title, item_type', ['judge me', 'task']);
      await client.query(
        `update items set item_type = 'task', priority = 'high', classified_at = $2,
                          classified_provider = 'anthropic'
           where id = $1`,
        [judged, stamped],
      );
      const afterVerdict = await provenanceOf(judged);
      if (!afterVerdict.classified_at?.startsWith('2020-01-02'))
        throw new Error(
          `the classifier's own stamp was overwritten: ${String(afterVerdict.classified_at)}`,
        );

      // 5. A later human edit of an already-claimed row leaves the original marker alone, so
      //    the guess it was judged with stays paired with the timestamp that produced it.
      await client.query(`update items set priority = 'low' where id = $1`, [judged]);
      const afterSecondEdit = await provenanceOf(judged);
      if (afterSecondEdit.classified_at !== afterVerdict.classified_at)
        throw new Error('editing an already-claimed row re-stamped classified_at');

      // 6. An unwatched column is not a claim — the classifier writes this one itself.
      const untouched = await insert('title, item_type', ['leave me eligible', 'task']);
      await client.query(`update items set classify_attempts = 1 where id = $1`, [untouched]);
      await stillEligible(untouched, 'an unwatched column');

      // 7. The cascade case. Deleting a folder returns its undispatched items to the Inbox
      //    (0026's trigger) AND nulls their folder_id (the FK). Neither may claim, or the rows
      //    that most need re-triaging would be permanently hidden from the sweeper.
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Cascade') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');
      const filed = await insert('title, item_type, folder_id', ['guessed home', 'task', folder]);
      await client.query(`update items set dispatched_at = null where id = $1`, [filed]);
      await client.query(`delete from folders where id = $1`, [folder]);
      await stillEligible(filed, 'a folder delete');

      return 'title, notes and item_type all leave the row eligible; every label claims in both directions (provider null); the verdict is not double-stamped; an unwatched column and a folder-delete cascade both leave the row eligible';
    },
  );

  const classifierSubtreeFolderResult = await attempt(
    'a dispatched subtask inherits its ROOT folder and is not claimed by it (ALF-202)',
    async () => {
      const folderNamed = async (name: string): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into folders (name) values ($1) returning id`,
          [name],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error(`could not seed the ${name} folder`);
        return id;
      };
      /** One item, inserted exactly as the app creates it: never with a folder AND a parent. */
      const item = async (
        title: string,
        options: { parent?: string; folder?: string; itemType?: string } = {},
      ): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into items (title, item_type, parent_id, folder_id)
             values ($1, $2, $3, $4) returning id`,
          // `undefined` rather than a null literal: node-postgres sends it as SQL NULL, and the
          // package bans the literal.
          [title, options.itemType ?? 'task', options.parent, options.folder],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error(`could not seed ${title}`);
        return id;
      };
      /** The classifier's own write: a folder guess onto an undispatched row, provenance and all.
       *  It states classified_at itself, so the claim trigger has nothing to claim. */
      const guessFolder = async (id: string, folder: string): Promise<void> => {
        await client.query(
          `update items set folder_id = $2, classified_at = now(),
                            classified_provider = 'anthropic'
             where id = $1`,
          [id, folder],
        );
      };
      const dispatch = (id: string): Promise<unknown> =>
        client.query(`update items set dispatched_at = now() where id = $1`, [id]);
      const stateOf = async (
        id: string,
      ): Promise<{ folder_id: string | null; classified_at: string | null }> => {
        const { rows } = await client.query<{
          folder_id: string | null;
          classified_at: string | null;
        }>(
          `select folder_id::text as folder_id, classified_at::text as classified_at
              from items where id = $1`,
          [id],
        );
        const row = rows[0];
        if (row === undefined) throw new Error('the item disappeared');
        return row;
      };

      const family = await folderNamed('Family (inherit)');
      const health = await folderNamed('Health (inherit)');

      // A depth-3 subtree, decomposed BEFORE the sweep reached the root — which is the likely
      // order, since children are added seconds after the classify. Only the root ends up filed.
      const root = await item('plan the birthday');
      const child = await item('book the restaurant', { parent: root });
      const grandchild = await item('call about the private room', { parent: child });
      await guessFolder(root, family);

      // Child-first, the order the app's parallel PATCHes cannot guarantee: at depth >= 2 the
      // middle row is still folderless when its own child's trigger runs, so only walking to the
      // ROOT is order-independent.
      await dispatch(grandchild);
      await dispatch(child);
      await dispatch(root);

      for (const [id, label] of [
        [child, 'the child'],
        [grandchild, 'the grandchild'],
      ] as const) {
        const state = await stateOf(id);
        if (state.folder_id !== family)
          throw new Error(
            `${label} was filed into ${String(state.folder_id)}, not the root folder`,
          );
        // The trigger NAME is what keeps this true: `before update` row triggers fire in
        // alphabetical order, so items_claim_from_classifier runs before
        // items_inherit_folder_on_dispatch and sees folder_id still null.
        if (state.classified_at !== null)
          throw new Error(`${label} was claimed by the folder it inherited`);
      }

      // A depth-2 subtree where one child was filed by hand: its own folder wins.
      const secondRoot = await item('tidy the garage');
      const ownFolder = await item('sort the paint tins', { parent: secondRoot });
      const noFolder = await item('hire a skip', { parent: secondRoot });
      await client.query(`update items set folder_id = $2 where id = $1`, [ownFolder, health]);
      await guessFolder(secondRoot, family);
      await dispatch(ownFolder);
      await dispatch(noFolder);
      await dispatch(secondRoot);
      const kept = await stateOf(ownFolder);
      if (kept.folder_id !== health)
        throw new Error("a child's own folder was overwritten by its root's");
      const inherited = await stateOf(noFolder);
      if (inherited.folder_id !== family)
        throw new Error('a folderless sibling did not inherit the root folder');

      // A code child is exempt: it left for the factory, which has no folders, and
      // items_dispatched_needs_folder lets it through with none.
      const codeRoot = await item('ALF: the epic', { itemType: 'code' });
      const codeChild = await item('ALF: the story', { parent: codeRoot, itemType: 'code' });
      await dispatch(codeChild);
      const exempt = await stateOf(codeChild);
      if (exempt.folder_id !== null)
        throw new Error('a dispatched code subtask was given a folder it does not want');

      return 'depth-3 subtree files into the root folder in child-first order, unclaimed; a hand-filed child keeps its own folder; a code child stays folderless';
    },
  );

  const classifierCorrectionsResult = await attempt(
    'dispatch diffs the stored guess against the final labels, through every exit (ALF-171)',
    async () => {
      const { rows: folderRows } = await client.query<{ id: string; name: string }>(
        `insert into folders (name) values ('Health'), ('Work') returning id, name`,
      );
      const health = folderRows.find((row) => row.name === 'Health')?.id;
      const work = folderRows.find((row) => row.name === 'Work')?.id;
      if (health === undefined || work === undefined) throw new Error('could not seed folders');

      /** Insert an item and write a classifier verdict onto it, exactly as the Worker does. */
      const classified = async (
        title: string,
        guess: Record<string, unknown>,
        write: Record<string, unknown>,
      ): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into items (title, notes, item_type) values ($1, 'as captured', 'unclassified')
             returning id`,
          [title],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('item insert returned no id');
        const columns = Object.keys(write);
        const assignments = columns
          .map((column, index) => `${column} = $${String(index + 2)}`)
          .join(', ');
        await client.query(
          `update items set ${assignments}, classified_at = now(),
                            classified_provider = 'anthropic', classified_model = 'claude-haiku-4-5',
                            classified_prompt_version = 1, classified_guess = $${String(columns.length + 2)}
             where id = $1`,
          [id, ...columns.map((column) => write[column]), JSON.stringify(guess)],
        );
        return id;
      };
      const correctionsFor = async (
        id: string,
      ): Promise<
        { field: string; direction: string; guessed: string | null; chosen: string | null }[]
      > => {
        const { rows } = await client.query<{
          field: string;
          direction: string;
          guessed: string | null;
          chosen: string | null;
        }>(
          `select field, direction, guessed_value as guessed, chosen_value as chosen
             from classification_corrections where item_id = $1 order by field`,
          [id],
        );
        return rows;
      };

      // All three directions in one dispatch: the owner re-filed it, cleared the priority, and
      // added the due date the model declined to guess. item_type agreed, so it teaches nothing.
      const mixed = await classified(
        'Call the dentist to reschedule',
        {
          item_type: 'task',
          priority: 'high',
          due_date: undefined,
          folder_id: health,
          intended_project_id: undefined,
          intended_epic_id: undefined,
        },
        { item_type: 'task', priority: 'high', folder_id: health },
      );
      await client.query(
        `update items set folder_id = $2, priority = null, due_date = '2026-08-07' where id = $1`,
        [mixed, work],
      );
      await client.query(`update items set dispatched_at = now() where id = $1`, [mixed]);

      const logged = await correctionsFor(mixed);
      const described = logged
        .map((row) => `${row.field}:${row.direction}(${row.guessed ?? '-'}→${row.chosen ?? '-'})`)
        .join(', ');
      if (logged.length !== 3)
        throw new Error(`expected 3 corrections, got ${String(logged.length)}: ${described}`);
      const byField = new Map(logged.map((row) => [row.field, row]));
      if (byField.get('folder_id')?.direction !== 'changed')
        throw new Error(`folder_id should be 'changed': ${described}`);
      if (byField.get('folder_id')?.chosen !== work)
        throw new Error(`folder_id chose the wrong folder: ${described}`);
      if (byField.get('priority')?.direction !== 'blanked')
        throw new Error(`priority should be 'blanked': ${described}`);
      if (byField.get('due_date')?.direction !== 'filled_in')
        throw new Error(`due_date should be 'filled_in': ${described}`);
      // The date is compared as the calendar day it was written as, not as a timestamp string.
      if (byField.get('due_date')?.chosen !== '2026-08-07')
        throw new Error(
          `due_date chose ${String(byField.get('due_date')?.chosen)}, not 2026-08-07`,
        );

      // Dispatching again is not a second lesson — the trigger keys on the transition.
      await client.query(`update items set dispatched_at = now() where id = $1`, [mixed]);
      const afterSecondDispatch = await correctionsFor(mixed);
      if (afterSecondDispatch.length !== 3)
        throw new Error('re-dispatching an already-dispatched item logged the diff twice');

      // Agreement is silent, and so is a row no model judged.
      const agreed = await classified(
        'Book the MOT',
        {
          item_type: 'task',
          priority: undefined,
          due_date: undefined,
          folder_id: work,
          intended_project_id: undefined,
          intended_epic_id: undefined,
        },
        { item_type: 'task', folder_id: work },
      );
      await client.query(`update items set dispatched_at = now() where id = $1`, [agreed]);
      const agreedLog = await correctionsFor(agreed);
      if (agreedLog.length > 0)
        throw new Error('a verdict the owner agreed with was logged as a correction');

      const { rows: claimedRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type, folder_id, classified_at)
           values ('claimed by hand', 'task', $1, now()) returning id`,
        [work],
      );
      const claimed = claimedRows[0]?.id;
      if (claimed === undefined) throw new Error('could not seed a hand-claimed item');
      await client.query(`update items set dispatched_at = now() where id = $1`, [claimed]);
      const claimedLog = await correctionsFor(claimed);
      if (claimedLog.length > 0)
        throw new Error('an item with no stored guess produced corrections');

      // The factory RPC is a dispatch too — and its due_date null-out is the correct lesson,
      // not a special case: the owner decided this was code, so the due date was wrong.
      const gated = await classified(
        'Alfred should let me snooze an item',
        {
          item_type: 'task',
          priority: undefined,
          due_date: '2026-08-10',
          folder_id: undefined,
          intended_project_id: undefined,
          intended_epic_id: undefined,
        },
        { item_type: 'task', due_date: '2026-08-10' },
      );
      await asRole(client, 'authenticated', () =>
        client.query(`select enter_code_module($1, $2, $3)`, [gated, PROJECT, EPIC]),
      );
      const gatedLog = await correctionsFor(gated);
      const gatedDescribed = gatedLog.map((row) => `${row.field}:${row.direction}`).join(', ');
      if (gatedLog.length !== 2)
        throw new Error(`enter_code_module logged ${String(gatedLog.length)}: ${gatedDescribed}`);
      if (gatedDescribed !== 'due_date:blanked, item_type:changed')
        throw new Error(`unexpected RPC-path corrections: ${gatedDescribed}`);

      // A lesson outlives its item: the reference goes, the frozen text stays.
      const { rows: beforeDelete } = await client.query<{ captured_text: string }>(
        `select captured_text from classification_corrections where item_id = $1 limit 1`,
        [mixed],
      );
      const frozen = beforeDelete[0]?.captured_text;
      if (frozen !== 'Call the dentist to reschedule\nas captured')
        throw new Error(`captured_text froze the wrong text: ${String(frozen)}`);
      await client.query(`delete from items where id = $1`, [mixed]);
      const { rows: orphaned } = await client.query<{ count: string }>(
        `select count(*)::text as count from classification_corrections
          where item_id is null and captured_text = $1`,
        [frozen],
      );
      if (orphaned[0]?.count !== '3')
        throw new Error(`deleting the item lost its lessons (${String(orphaned[0]?.count)} left)`);

      return `three directions logged (${described}); re-dispatch, agreement and an unjudged row log nothing; enter_code_module logs ${gatedDescribed}; a deleted item leaves its lessons intact`;
    },
  );

  const correctionsGrantsResult = await attempt(
    'a browser-role dispatch can insert corrections through the trigger, and anon sees none (ALF-171)',
    async () => {
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Browser') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');

      // The trigger is `security invoker`, so the INSERT runs as whoever dispatched. A browser
      // dispatch is the `authenticated` role — miss the grant and every dispatch 500s.
      const guess = {
        item_type: 'task',
        priority: 'low',
        due_date: undefined,
        folder_id: folder,
        intended_project_id: undefined,
        intended_epic_id: undefined,
      };
      // Seeded WITHOUT the folder: 0026's insert trigger reads a folder as "already dispatched",
      // and a row that arrives dispatched never makes the null → non-null transition the diff
      // keys on. The classifier's folder guess is applied below, in the dispatching UPDATE.
      const inserted = await asRole(client, 'authenticated', () =>
        client.query<{ id: string }>(
          `insert into items (title, item_type, priority, classified_at, classified_provider,
                              classified_model, classified_prompt_version, classified_guess)
             values ('as the browser sees it', 'task', 'low',
                     now(), 'anthropic', 'claude-haiku-4-5', 1, $1)
             returning id`,
          [JSON.stringify(guess)],
        ),
      );
      const item = inserted.rows[0]?.id;
      if (item === undefined) throw new Error('authenticated could not seed the item');

      await asRole(client, 'authenticated', () =>
        client.query(
          `update items set folder_id = $2, priority = 'high', dispatched_at = now()
             where id = $1`,
          [item, folder],
        ),
      );
      const visible = await asRole(client, 'authenticated', () =>
        client.query<{ field: string; direction: string }>(
          `select field, direction from classification_corrections where item_id = $1`,
          [item],
        ),
      );
      if (visible.rows.length !== 1 || visible.rows[0]?.direction !== 'changed')
        throw new Error(
          `authenticated dispatch logged ${String(visible.rows.length)} correction(s), expected 1 'changed'`,
        );

      const hidden = await asRole(client, 'anon', () =>
        client.query<{ count: string }>(
          `select count(*)::text as count from classification_corrections`,
        ),
      );
      if (hidden.rows[0]?.count !== '0')
        throw new Error(
          `anon saw ${String(hidden.rows[0]?.count)} corrections; RLS should hide all`,
        );

      return 'authenticated dispatched and the trigger inserted as that role; anon sees zero rows';
    },
  );

  const itemsRealtimeResult = await attempt(
    'items is in the supabase_realtime publication so a verdict reaches an open Inbox (ALF-196)',
    async () => {
      const { rows } = await client.query<{ tablename: string }>(
        `select tablename from pg_publication_tables
          where pubname = 'supabase_realtime' and tablename = 'items'`,
      );
      if (rows.length === 0) throw new Error('items is not published to supabase_realtime');
      return 'items published to supabase_realtime';
    },
  );

  // ── Weekly-plan items (ALF-195) ─────────────────────────────────────────────
  // The two review endpoints stand on a batch RPC, a provenance column that must reach the read
  // path, and a trigger that finally records WHEN a story shipped. Each claim below is one the
  // route layer cannot make on its own.

  /** Archive a week-plan document and return its id — the cohort key the RPC stamps. */
  const seedPlan = async (html: string): Promise<string> => {
    const { rows } = await client.query<{ id: string }>(
      `insert into weekly_plans (html) values ($1) returning id`,
      [html],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('could not archive a weekly plan');
    return id;
  };

  const weeklyPlanBatchResult = await attempt(
    'create_weekly_plan_items writes a whole week of every type, in the Inbox, in order (ALF-195)',
    async () => {
      const plan = await seedPlan('<!doctype html><html><body>week</body></html>');
      const batch = [
        {
          item_type: 'task',
          title: 'Ship the spike',
          notes: 'Timebox to Tuesday',
          due_date: '2026-09-08',
          priority: 'high',
          children: [{ title: 'Re-read the findings' }, { title: 'Write the skeleton' }],
        },
        {
          item_type: 'code',
          title: 'Per-voice mute',
          children: [{ title: 'Mute state' }, { title: 'Mixer strip button' }],
        },
        { title: "Decide Q4's third rock" },
      ];
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{
          id: string;
          title: string;
          item_type: string;
          parent_id: string | null;
          weekly_plan_id: string | null;
          dispatched_at: string | null;
          folder_id: string | null;
          status: string;
          created_at: string;
        }>(`select * from create_weekly_plan_items($1, $2::jsonb)`, [plan, JSON.stringify(batch)]),
      );

      // Seven nodes: three roots and four children, all returned by the one call.
      if (rows.length !== 7) throw new Error(`expected 7 rows, got ${String(rows.length)}`);
      for (const row of rows) {
        if (row.weekly_plan_id !== plan)
          throw new Error(`${row.title} carries weekly_plan_id ${String(row.weekly_plan_id)}`);
        // Untriaged, always: dispatch is a human act, and 0026's inherit trigger must not
        // separate a root from its children across two views.
        if (row.dispatched_at !== null || row.folder_id !== null || row.status !== 'active')
          throw new Error(`${row.title} did not land in the Inbox as an active item`);
      }

      const byTitle = new Map(rows.map((row) => [row.title, row]));
      const codeRoot = byTitle.get('Per-voice mute');
      const codeChild = byTitle.get('Mute state');
      if (codeChild?.item_type !== 'code' || codeChild.parent_id !== codeRoot?.id)
        throw new Error('a code root’s child did not inherit its family');
      if (byTitle.get('Re-read the findings')?.item_type !== 'task')
        throw new Error('a task root’s child did not inherit its family');
      if (byTitle.get("Decide Q4's third rock")?.item_type !== 'unclassified')
        throw new Error('an item_type-less root did not default to unclassified');

      // The client sorts roots by created_at DESCENDING, and one transaction shares a single
      // now() — so without the per-index offset the week's order would be whatever order
      // Postgres happened to return.
      const rootTimes = ['Ship the spike', 'Per-voice mute', "Decide Q4's third rock"].map(
        (title) => new Date(byTitle.get(title)?.created_at ?? 0).getTime(),
      );
      const descends = rootTimes.every(
        (time, index) => index === 0 || time < (rootTimes[index - 1] ?? 0),
      );
      if (!descends)
        throw new Error(
          `root created_at did not descend with array position: ${rootTimes.join(',')}`,
        );

      return '7 rows, all stamped and undispatched; children inherit their root’s type; roots descend in order';
    },
  );

  const weeklyPlanAtomicResult = await attempt(
    'a batch whose second root is illegal writes nothing at all (ALF-195)',
    async () => {
      const plan = await seedPlan('<!doctype html><html><body>doomed</body></html>');
      // The route's schema rejects this shape long before the database sees it; the point is
      // that the database is a real backstop, and that the whole batch is ONE transaction.
      const batch = [
        { item_type: 'task', title: 'the good one' },
        { item_type: 'code', title: 'the bad one', due_date: '2026-09-08' },
      ];
      let raised = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(`select * from create_weekly_plan_items($1, $2::jsonb)`, [
            plan,
            JSON.stringify(batch),
          ]),
        );
      } catch {
        raised = true;
      }
      if (!raised) throw new Error('a due date on a code root was accepted');

      const { rows } = await client.query<{ count: string }>(
        `select count(*)::text as count from items where weekly_plan_id = $1`,
        [plan],
      );
      if (rows[0]?.count !== '0')
        throw new Error(`${String(rows[0]?.count)} row(s) survived a failed batch`);

      // An unknown plan is refused before anything is written, too.
      let unknownRaised = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(`select * from create_weekly_plan_items($1, $2::jsonb)`, [
            '00000000-0000-0000-0000-000000000000',
            JSON.stringify([{ title: 'orphan' }]),
          ]),
        );
      } catch {
        unknownRaised = true;
      }
      if (!unknownRaised) throw new Error('a batch against an unknown plan was accepted');

      return 'the CHECK violation rolled the whole batch back; an unknown plan is refused';
    },
  );

  const weeklyPlanColumnResult = await attempt(
    'weekly_plan_id reaches the read path and survives the factory gate (ALF-195)',
    async () => {
      const plan = await seedPlan('<!doctype html><html><body>provenance</body></html>');
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{ id: string; title: string }>(
          `select id, title from create_weekly_plan_items($1, $2::jsonb)`,
          [
            plan,
            JSON.stringify([
              { item_type: 'task', title: 'planned and filed' },
              { item_type: 'code', title: 'planned and gated' },
            ]),
          ],
        ),
      );
      const filed = rows.find((row) => row.title === 'planned and filed')?.id;
      const gated = rows.find((row) => row.title === 'planned and gated')?.id;
      if (filed === undefined || gated === undefined) throw new Error('the seed batch failed');

      // `select i.*` freezes a view's column list at CREATE time, so a migration that adds a
      // column without recreating task_items leaves it invisible to getAllItems() — and the
      // badge would read `undefined` where the type promises `string | null`.
      const viewed = await asRole(client, 'authenticated', () =>
        client.query<{ weekly_plan_id: string | null }>(
          `select weekly_plan_id from task_items where id = $1`,
          [filed],
        ),
      );
      if (viewed.rows[0]?.weekly_plan_id !== plan)
        throw new Error('task_items does not expose weekly_plan_id');

      // Provenance must outlive a type transition: the column is deliberately absent from
      // items_task_only_fields, so "I planned this and then sent it to the factory" is legal.
      await asRole(client, 'authenticated', () =>
        client.query(`select enter_code_module($1, $2, $3)`, [gated, PROJECT, EPIC]),
      );
      const afterGate = await client.query<{ weekly_plan_id: string | null; item_type: string }>(
        `select weekly_plan_id, item_type from items where id = $1`,
        [gated],
      );
      if (afterGate.rows[0]?.weekly_plan_id !== plan)
        throw new Error('enter_code_module dropped the cohort key');

      // Deleting the archived document must never delete the work it described.
      await client.query(`delete from weekly_plans where id = $1`, [plan]);
      const orphaned = await client.query<{ weekly_plan_id: string | null }>(
        `select weekly_plan_id from items where id = $1`,
        [filed],
      );
      if (orphaned.rowCount !== 1 || orphaned.rows[0]?.weekly_plan_id !== null)
        throw new Error('deleting the plan did not leave the item behind with a null key');

      return 'task_items exposes it, the factory gate keeps it, and deleting the plan nulls it without touching the work';
    },
  );

  const weeklyPlanGrantsResult = await attempt(
    'create_weekly_plan_items is security invoker and executable by all three API roles (ALF-195)',
    async () => {
      const { rows } = await client.query<{
        secdef: boolean;
        anon_exec: boolean;
        auth_exec: boolean;
        sr_exec: boolean;
      }>(
        `select p.prosecdef as secdef,
                has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'create_weekly_plan_items'`,
      );
      const fn = rows[0];
      if (rows.length !== 1 || !fn)
        throw new Error(`expected one create_weekly_plan_items, found ${String(rows.length)}`);
      if (fn.secdef) throw new Error('the function is security definer, not invoker');
      // Security invoker means the inserts AND sort_order's nextval run as the calling role, so
      // a missing grant is a 500 the moment the coach calls it (the 0008 sequence lesson).
      if (!fn.anon_exec || !fn.auth_exec || !fn.sr_exec)
        throw new Error(
          `EXECUTE missing: anon=${String(fn.anon_exec)} authenticated=${String(fn.auth_exec)} service_role=${String(fn.sr_exec)}`,
        );
      return 'security invoker, EXECUTE granted to anon, authenticated and service_role';
    },
  );

  const codeDoneAtResult = await attempt(
    'code_items.done_at is stamped on the done transition and cleared when it leaves (ALF-195)',
    async () => {
      const { ref } = await createStory(client, 'the done-at probe');
      // `undefined` for "not done", so the assertions below read as plain equality checks
      // (`unicorn/no-null` forbids minting a null here; the column's null arrives as one).
      const doneAtOf = async (): Promise<string | undefined> => {
        const { rows } = await client.query<{ done_at: string | null }>(
          `select done_at from code_items where ref = $1`,
          [ref],
        );
        if (rows.length !== 1) throw new Error(`no such story: ${ref}`);
        return rows[0]?.done_at ?? undefined;
      };

      if ((await doneAtOf()) !== undefined)
        throw new Error('a fresh story already claims a done_at');

      // A DIRECT table UPDATE, not the app's route: the Worker patches code_items straight
      // through PostgREST when an implementation PR merges, and that is where most `done`
      // transitions come from.
      await client.query(`update code_items set factory_state = 'done' where ref = $1`, [ref]);
      const stamped = await doneAtOf();
      if (stamped === undefined) throw new Error('reaching done did not stamp done_at');

      // Re-saving the same state (a blocked_reason edit alongside it) must not restamp a
      // completion — the trigger fires on the column being MENTIONED, so the guard is the
      // `is distinct from` inside it.
      await client.query(
        `update code_items set factory_state = 'done', blocked_reason = null where ref = $1`,
        [ref],
      );
      if ((await doneAtOf()) !== stamped) throw new Error('re-setting the same state restamped');

      // An update that never mentions factory_state leaves it alone too.
      await client.query(`update code_items set blocked_reason = 'waiting' where ref = $1`, [ref]);
      if ((await doneAtOf()) !== stamped) throw new Error('an unrelated update restamped');

      await client.query(`update code_items set factory_state = 'in_development' where ref = $1`, [
        ref,
      ]);
      if ((await doneAtOf()) !== undefined)
        throw new Error('leaving done did not clear the completion it no longer asserts');

      return 'stamped on entering done, unchanged on a re-set or an unrelated edit, cleared on leaving';
    },
  );

  const backupDriftResult = await attempt(
    'the nightly backup survives a production database migrated ahead of the repo, and stays quiet ' +
      'when the repo is ahead instead',
    async () => {
      // The 2026-08-07 red run, exactly: the scheduled job checked out a main whose migrations
      // stopped at 0025 while the live `personal` database already had 0026. psql aborted the
      // load — `column "dispatched_at" of relation "items" does not exist` — and a sound 628 KB
      // dump was never uploaded. `migrate.yml` now applies on merge, so the repo is normally at
      // or ahead of production; this stays as the net under the cases that outlive it — a re-run
      // replaying a pinned commit, a merge landing mid-dump, a revert, hand-applied DDL.
      const stale = await staleVerifyDatabase(client);
      try {
        const present = await publicColumns(stale);
        if (present.get('items')?.includes('dispatched_at') === true)
          throw new Error('precondition failed: the stale verify schema already has dispatched_at');

        // Verbatim from the failing run's log.
        const dump =
          `COPY "public"."items" ("id", "title", "notes", "source_url", "item_type", ` +
          `"created_at", "raw_capture", "due_date", "status", "completed_at", "folder_id", ` +
          `"parent_id", "recurrence", "recurrence_series_id", "occurrence_index", "priority", ` +
          `"intended_project_id", "sort_order", "dispatched_at") FROM stdin;\n\\.\n`;
        const drift = schemaDrift(copiedTables(dump), present);
        const described = drift.map((d) => `${d.table}:${d.columns.join('+')}`).join(', ');
        if (described !== 'items:dispatched_at')
          throw new Error(`expected drift on items.dispatched_at, got ${described || 'none'}`);

        for (const statement of reconcileDriftStatements(drift)) {
          await stale.query(statement);
        }
        // The reconciled schema must now hold the shape the COPY was writing — that is the whole
        // point: the payload lands, gets counted, and the dump reaches R2.
        await stale.query(
          `insert into items (title, item_type, dispatched_at) values ('restored', 'task', now())`,
        );
        const { rows } = await stale.query<{ count: string }>(
          `select count(*)::text as count from items where dispatched_at is not null`,
        );
        if (rows[0]?.count !== '1')
          throw new Error(`reconciled schema did not accept the dispatched row (${described})`);

        // And the other direction stays silent: a dump taken between a merge and its migrate job,
        // or against an instance whose migrate job failed, is short a column — normal, not drift.
        const shortDump = `COPY public.items (id, title) FROM stdin;\n\\.\n`;
        const reverse = schemaDrift(copiedTables(shortDump), await publicColumns(stale));
        if (reverse.length > 0)
          throw new Error(
            `a dump short of the repo was reported as drift: ${String(reverse.length)}`,
          );

        return 'stale verifier detected items.dispatched_at, reconciled it, and accepted the row; a short dump reported no drift';
      } finally {
        await stale.end();
      }
    },
  );

  const backupVerifierShapeResult = await attempt(
    'the backup verifier builds every public table a deployed database carries',
    async () => {
      // The nightly went red every single night from 2026-08-08: `public.schema_migrations` is
      // created by the DEPLOYER (it has to exist before the first migration can be judged, so it
      // cannot itself be a migration), while the verify schema is built from `database/migrations`
      // alone — so the ledger was permanently absent from it. The `--schema public` dump always
      // carries the ledger, so every sound backup uploaded and then exited non-zero on a drift no
      // migration could ever close. Whatever the deployer leaves in `public`, the verifier builds.
      const deployed = await throwawayDatabase(client, 'alfred_backup_deployed');
      try {
        await deployMigrations(deployed);
        const verifier = await throwawayDatabase(client, 'alfred_backup_verifier');
        try {
          await buildVerifySchema(verifier);
          // What `supabase db dump --data-only --schema public` emits a COPY for: every public base
          // table, with the columns it holds. Read off a really-deployed database rather than
          // hand-written, so a table the deployer adds later is covered without touching this.
          const dumped = [...(await publicColumns(deployed))].map(([table, columns]) => ({
            table,
            columns,
          }));
          if (!dumped.some(({ table }) => table === 'schema_migrations'))
            throw new Error('precondition failed: the deployed database has no ledger to carry');

          const drift = schemaDrift(dumped, await publicColumns(verifier));
          if (drift.length > 0)
            throw new Error(
              `the verifier cannot build ${drift
                .map(({ table, columns, absent }) =>
                  absent ? `${table} (whole table)` : `${table}.${columns.join('+')}`,
                )
                .join(', ')}`,
            );
          return `${String(dumped.length)} deployed public tables, ledger included, all built by the verifier`;
        } finally {
          await verifier.end();
        }
      } finally {
        await deployed.end();
      }
    },
  );

  const backupVerifierEmptyResult = await attempt(
    'the backup verifier hands the dump an EMPTY database, whatever a migration seeded',
    async () => {
      // The nightly went red from 2026-09-19: 0035 seeds the reader_health singleton
      // (`insert into reader_health (id) values (1)`), so the verify schema already held id 1 and
      // the dump's own copy of that row hit `duplicate key value violates unique constraint
      // "reader_health_pkey"`. The restore loads `--single-transaction`, so that one collision
      // aborted the whole load and a sound 2.4 MB dump never reached R2. The verifier wants the
      // SCHEMA; rows a migration planted are residue in the payload's way.
      const verifier = await throwawayDatabase(client, 'alfred_backup_empty');
      try {
        await buildVerifySchema(verifier);
        const tables = [...(await publicColumns(verifier))].map(([table]) => table);
        if (!tables.includes('reader_health'))
          throw new Error('precondition failed: no seeding migration left a table to empty');

        const populated: string[] = [];
        for (const table of tables) {
          const { rows } = await verifier.query<{ n: number }>(
            `select count(*)::int as n from public."${table}"`,
          );
          const n = rows[0]?.n ?? 0;
          if (n > 0) populated.push(`${table} (${String(n)})`);
        }
        if (populated.length > 0)
          throw new Error(
            `the verify schema carries rows of its own: ${populated.join(', ')} — the dump's copy of them will collide`,
          );

        // The proof that matters: production's own singleton now lands where the seed used to sit.
        await verifier.query(`insert into reader_health (id) values (1)`);
        return `${String(tables.length)} public tables built and left empty; the dump's reader_health row loaded`;
      } finally {
        await verifier.end();
      }
    },
  );

  // ── Comms (ALF-7) ───────────────────────────────────────────────────────────

  const commsGrantsResult = await attempt(
    'comms: the authenticated role can write and read every comm_* table, and anon is denied (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000001';
      await asRole(client, 'authenticated', async () => {
        await client.query(
          `insert into comm_accounts (id, key, kind, label, home)
             values ($1, 'gmail-test', 'gmail', 'Test', 'worker')`,
          [account],
        );
        await client.query(
          `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
             values ($1, 'm1', 't1', 'a@example.com', now())`,
          [account],
        );
        await client.query(`insert into comm_people (name) values ('Dana')`);
        await client.query(
          `insert into comm_handles (person_id, handle, kind)
             select id, 'dana@example.com', 'email' from comm_people where name = 'Dana'`,
        );
        await client.query(
          `insert into comm_rubrics (version, body) values (1, 'Anything from Dana is asap.')`,
        );
        await client.query(`insert into comm_classifier_health (id) values (1)`);
        const { rows } = await client.query<{ n: string }>(
          `select count(*)::text as n from comm_messages where account_id = $1`,
          [account],
        );
        if (rows[0]?.n !== '1') throw new Error('authenticated could not read its own write');
      });
      await asRole(client, 'anon', async () => {
        const { rows } = await client.query<{ n: string }>(
          `select count(*)::text as n from comm_messages`,
        );
        if (rows[0]?.n !== '0') throw new Error('anon can read comm_messages');
      });
      return 'authenticated wrote six tables and read back; anon sees nothing';
    },
  );

  const commsIdentityResult = await attempt(
    'comms: a message is unique on (account, source_id), so a re-seed after a lost cursor is a no-op (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000001';
      const { rows } = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'm1', 't1', 'a@example.com', now())
           on conflict (account_id, source_id) do nothing
           returning id`,
        [account],
      );
      if (rows.length > 0) throw new Error('a duplicate source_id inserted a second row');
      return 'the duplicate was ignored';
    },
  );

  const commsReplyDrainResult = await attempt(
    'comms: an outbound message drains the queued rows of its thread and of the ids it references, and nothing else (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000002';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'imap-test', 'imap', 'Mail', 'daemon')`,
        [account],
      );
      // `undefined` binds as SQL NULL, which is how an unjudged row (no tier) is written.
      const insert = async (source: string, thread: string, tier?: string, rfc?: string) =>
        client.query(
          `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at,
                                      tier, judged_by, rfc822_message_id)
             values ($1, $2, $3, 'x@example.com', now() - interval '1 hour', $4::comm_tier,
                     case when $4 is null then null else 'model' end, $5)`,
          [account, source, thread, tier, rfc],
        );
      await insert('q-thread', 'thread-a', 'today');
      await insert('q-ref', 'thread-b', 'whenever', '<ref@example.com>');
      await insert('shelf', 'thread-a', 'fyi');
      await insert('other', 'thread-c', 'asap');
      // Unjudged, but in a thread the reply below never names — must stay untouched. An unjudged
      // row IN the replied-to thread is covered separately (drains too, by design): see
      // commsReplyDrainUnjudgedResult.
      await insert('unjudged-elsewhere', 'thread-d');
      const { rows } = await client.query<{ n: number }>(
        `select comm_record_reply($1, 'thread-a', array['<ref@example.com>'], now()) as n`,
        [account],
      );
      if (rows[0]?.n !== 2) throw new Error(`drained ${String(rows[0]?.n)} rows, expected 2`);
      const { rows: left } = await client.query<{ source_id: string; cleared_by: string | null }>(
        `select source_id, cleared_by from comm_messages where account_id = $1 order by source_id`,
        [account],
      );
      const cleared = left.filter((r) => r.cleared_by === 'reply').map((r) => r.source_id);
      if (cleared.join(',') !== 'q-ref,q-thread')
        throw new Error(`cleared the wrong rows: ${cleared.join(',')}`);
      return 'thread match and References match drained; fyi, other threads and an unjudged row in an unrelated thread untouched';
    },
  );

  const commsReplyDrainUnjudgedResult = await attempt(
    'comms: a reply also drains a row the classifier has not judged yet, and the classifier' +
      ' later stamping a tier lands on top instead of resurrecting it into the queue (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000005';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-unjudged-drain-test', 'gmail', 'Unjudged Drain Test', 'worker')`,
        [account],
      );
      const { rows: seeded } = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'unjudged-reply', 'thread-unjudged', 'a@example.com', now() - interval '1 hour')
           returning id`,
        [account],
      );
      const messageId = seeded[0]?.id;
      if (messageId === undefined) throw new Error('could not seed a message');

      // The reply arrives while the row is still unjudged (tier is null) — the scenario the
      // classifier sweep hasn't reached yet.
      const { rows: drained } = await client.query<{ n: number }>(
        `select comm_record_reply($1, 'thread-unjudged', array[]::text[], now()) as n`,
        [account],
      );
      if (drained[0]?.n !== 1)
        throw new Error(`an unjudged row drained ${String(drained[0]?.n)} rows, expected 1`);
      const { rows: afterDrain } = await client.query<{
        tier: string | null;
        cleared_at: string | null;
        cleared_by: string | null;
      }>(`select tier, cleared_at, cleared_by from comm_messages where id = $1`, [messageId]);
      if (afterDrain[0]?.cleared_by !== 'reply' || afterDrain[0].cleared_at === null)
        throw new Error('the unjudged row was not cleared by the reply');
      if (afterDrain[0].tier !== null) throw new Error('the drain itself must not stamp a tier');

      // The classifier's write is gated on `tier is null` alone (onlyIfUnjudged), never on
      // `cleared_at` — mirror that exact filter here to prove it still lands after the drain.
      const { rowCount: judged } = await client.query(
        `update comm_messages set tier = 'today', judged_by = 'model', classified_at = now()
           where id = $1 and tier is null`,
        [messageId],
      );
      if (judged !== 1)
        throw new Error('the classifier-shaped write did not land on the already-cleared row');

      const { rows: final } = await client.query<{
        tier: string | null;
        cleared_at: string | null;
        cleared_by: string | null;
      }>(`select tier, cleared_at, cleared_by from comm_messages where id = $1`, [messageId]);
      if (final[0]?.tier !== 'today')
        throw new Error('the row was never tiered after the classifier caught up');
      if (final[0].cleared_at === null || final[0].cleared_by !== 'reply')
        throw new Error(
          'the row lost its cleared state once tiered — isQueued would resurrect it into the queue',
        );
      return 'reply drained the unjudged row; the classifier tiered it afterward without clearing cleared_at — cleared AND tiered, never resurrected';
    },
  );

  const commsThreadContextResult = await attempt(
    'comms: comm_thread_context returns the most recent prior messages of each thread, both' +
      ' directions, never the message itself, never another thread and never past the age bound (ALF-244)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000007';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'imessage-thread-test', 'imessage', 'iMessage', 'daemon')`,
        [account],
      );
      // `minutes` is how long BEFORE now the row arrived, so the target is the newest of its
      // thread and everything else is genuinely prior to it.
      const insert = async (
        source: string,
        thread: string,
        minutes: number,
        direction: string,
        body: string,
      ) => {
        const { rows } = await client.query<{ id: string }>(
          `insert into comm_messages (account_id, source_id, thread_key, direction, sender_handle,
                                      body, received_at)
             values ($1, $2, $3, $4, 'x@example.com', $5,
                     now() - ($6::text || ' minutes')::interval)
             returning id`,
          [account, source, thread, direction, body, String(minutes)],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error(`could not seed ${source}`);
        return id;
      };

      const target = await insert('target', 'thread-x', 1, 'inbound', 'the message being judged');
      await insert('p1', 'thread-x', 10, 'inbound', 'oldest kept');
      await insert('p2', 'thread-x', 8, 'outbound', 'the owner answering');
      await insert('p3', 'thread-x', 5, 'inbound', 'newest prior');
      await insert('after', 'thread-x', 0, 'inbound', 'arrived after the target');
      await insert('ancient', 'thread-x', 60 * 24 * 45, 'inbound', 'past the age bound');
      await insert('elsewhere', 'thread-y', 6, 'inbound', 'a different conversation');

      const { rows } = await client.query<{ body: string; direction: string }>(
        `select body, direction from comm_thread_context(array[$1]::uuid[], 6, '30 days')`,
        [target],
      );
      const bodies = rows.map((row) => row.body);
      // Newest first — the caller reverses each group so the transcript reads oldest-first.
      if (bodies.join(' | ') !== 'newest prior | the owner answering | oldest kept')
        throw new Error(`returned the wrong rows in the wrong order: ${bodies.join(' | ')}`);
      if (!rows.some((row) => row.direction === 'outbound'))
        throw new Error(
          "the owner's own messages were dropped — the position is what carries the etiquette",
        );

      const { rows: capped } = await client.query<{ body: string }>(
        `select body from comm_thread_context(array[$1]::uuid[], 1, '30 days')`,
        [target],
      );
      if (capped.length !== 1 || capped[0]?.body !== 'newest prior')
        throw new Error('p_limit did not take the most recent row');

      const { rows: batched } = await client.query<{ for_message_id: string }>(
        `select for_message_id from comm_thread_context(array[$1, $1]::uuid[], 6, '30 days')`,
        [target],
      );
      if (batched.length !== 3) throw new Error('a repeated id did not collapse to one group');

      return 'three prior rows, newest first, both directions; the target, a later row, another thread and a 45-day-old row all excluded, and p_limit takes the most recent';
    },
  );

  const commsThreadContextTiesResult = await attempt(
    "comms: comm_thread_context keeps the prior messages that share the target's timestamp" +
      ' instead of dropping them, and totally orders a tie the same way on every call (ALF-244)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000008';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'imessage-tie-test', 'imessage', 'iMessage', 'daemon')`,
        [account],
      );
      // Every row on the SAME second, which is what the daemon's pre-nanosecond chat.db branch
      // produces for a rapid exchange. A `received_at < target.received_at` predicate returns
      // NOTHING here — the classifier would be shown no transcript at all for the newest message.
      const at = '2026-09-09T12:00:00Z';
      for (const source of ['t1', 't2', 't3', 't4']) {
        await client.query(
          `insert into comm_messages (account_id, source_id, thread_key, direction, sender_handle,
                                      body, received_at)
             values ($1, $2, 'thread-tie', 'inbound', 'x@example.com', $2, $3::timestamptz)`,
          [account, source, at],
        );
      }
      const { rows: newest } = await client.query<{ id: string }>(
        `select id from comm_messages where account_id = $1
           order by created_at desc, id desc limit 1`,
        [account],
      );
      const target = newest[0]?.id;
      if (target === undefined) throw new Error('could not seed a tied thread');

      const read = async () => {
        const { rows } = await client.query<{ body: string }>(
          `select body from comm_thread_context(array[$1]::uuid[], 6, '30 days')`,
          [target],
        );
        return rows.map((row) => row.body).join(',');
      };
      const once = await read();
      if (once === '') throw new Error('a thread whose rows share one second returned no context');
      if (once.split(',').length !== 3)
        throw new Error(`returned ${String(once.split(',').length)} of the 3 prior rows: ${once}`);
      if (once !== (await read()))
        throw new Error('two identical calls disagreed on the order of a tie');

      return `all 3 same-second priors returned, in a stable order (${once})`;
    },
  );

  const commsHandleCanonicalResult = await attempt(
    'comms: comm_canonicalise_handles rewrites every stored handle into E.164, deleting a row that' +
      ' collapsed onto the same person, leaving one that would have collided with another, and' +
      ' is idempotent on a second call (ALF-244)',
    async () => {
      // The migration applies to a database whose rows already exist; this cluster starts empty,
      // so the rewrite is INVOKED here against seeded rows rather than re-implemented. Deleting
      // the function from the migration fails this assertion, which is the whole point of it
      // being a function.
      const { rows: people } = await client.query<{ id: string; name: string }>(
        `insert into comm_people (name, priority) values ('Mom', 'high'), ('Not Mom', 'normal')
           returning id, name`,
      );
      const mom = people.find((row) => row.name === 'Mom')?.id;
      const other = people.find((row) => row.name === 'Not Mom')?.id;
      if (mom === undefined || other === undefined) throw new Error('could not seed two people');

      await client.query(
        `insert into comm_handles (person_id, handle, kind) values
           ($1, '5125550111', 'phone'),
           ($1, '+15125550111', 'phone'),
           ($1, '442079460000', 'phone'),
           ($1, 'Mom@Example.COM', 'email'),
           ($2, '3125550100', 'phone'),
           ($1, '+13125550100', 'phone')`,
        [mom, other],
      );

      const { rows: first } = await client.query<{ n: number }>(
        `select comm_canonicalise_handles() as n`,
      );
      const { rows: after } = await client.query<{ handle: string; name: string }>(
        `select h.handle, p.name from comm_handles h join comm_people p on p.id = h.person_id
           where h.person_id = any ($1::uuid[]) order by h.handle`,
        [[mom, other]],
      );
      const seen = after.map((row) => `${row.handle}=${row.name}`).join(', ');
      // The redundant duplicate collapsed onto its own person's canonical row and went; the
      // non-NANP number and the address kept their shape; and the row whose canonical form
      // belongs to somebody else stayed exactly as it was rather than being moved between people.
      if (
        seen !==
        '+13125550100=Mom, +15125550111=Mom, 3125550100=Not Mom, 442079460000=Mom, mom@example.com=Mom'
      )
        throw new Error(`the rewrite produced: ${seen}`);

      const { rows: second } = await client.query<{ n: number }>(
        `select comm_canonicalise_handles() as n`,
      );
      if (second[0]?.n !== 0)
        throw new Error(`a second call changed ${String(second[0]?.n)} rows — not idempotent`);

      return `${String(first[0]?.n)} rows moved: the duplicate collapsed, the international number and the address kept their shape, the colliding row kept its own person, and a second call was a no-op`;
    },
  );

  const commsCanonicalHandleRuleResult = await attempt(
    'comms: comm_canonical_handle states the same canonical rule the three TypeScript copies do,' +
      ' inferring +1 only for 10 digits and 11 starting with 1 (ALF-244)',
    async () => {
      // The mirrored test table the spec asks each package to carry, in SQL. When this drifts
      // from daemon/frontend/workers, a roster entry silently stops resolving its sender.
      const table: [string, string][] = [
        ['  Dana@Example.COM ', 'dana@example.com'],
        ['+1 (555) 010-2233', '+15550102233'],
        ['555-010-2233', '+15550102233'],
        ['15550102233', '+15550102233'],
        ['44 20 7946 0000', '442079460000'],
        ['262966', '262966'],
        ['()-', '()-'],
      ];
      for (const [input, expected] of table) {
        const { rows } = await client.query<{ out: string }>(
          `select comm_canonical_handle($1) as out`,
          [input],
        );
        if (rows[0]?.out !== expected)
          throw new Error(`${input} → ${String(rows[0]?.out)}, expected ${expected}`);
      }
      return `all ${String(table.length)} rows of the canonical-form table hold`;
    },
  );

  const commsExampleVersionResult = await attempt(
    'comms: every correction insert and every prune bumps the example-set version, so a stamped verdict is reconstructable (ALF-7)',
    async () => {
      const version = async () => {
        const { rows } = await client.query<{ v: number }>(
          `select comm_example_set_version() as v`,
        );
        return rows[0]?.v;
      };
      if ((await version()) !== 0) throw new Error('the empty set is not version 0');
      const { rows } = await client.query<{ id: string; created_version: number }>(
        `insert into comm_corrections (account_label, sender_handle, body_excerpt, chosen_tier, kind, created_version)
           values ('Test', 'a@example.com', 'hello', 'fyi', 'nothing_to_answer', 0)
           returning id, created_version`,
      );
      const first = rows[0];
      if (first?.created_version !== 1)
        throw new Error('the first insert was not stamped version 1');
      await client.query(
        `insert into comm_corrections (account_label, sender_handle, body_excerpt, chosen_tier, kind, created_version)
           values ('Test', 'b@example.com', 'hi', 'today', 'tier_change', 0)`,
      );
      if ((await version()) !== 2) throw new Error('the second insert did not bump the version');
      await client.query(`update comm_corrections set pruned_at = now() where id = $1`, [first.id]);
      const { rows: pruned } = await client.query<{ pruned_version: number }>(
        `select pruned_version from comm_corrections where id = $1`,
        [first.id],
      );
      if (pruned[0]?.pruned_version !== 3) throw new Error('the prune was not stamped version 3');
      if ((await version()) !== 3) throw new Error('the prune did not bump the version');
      return 'insert → v1, insert → v2, prune → v3';
    },
  );

  const commsRetentionResult = await attempt(
    'comms: the 60-day sweep deletes messages and cascades verdicts but keeps example text; a purge nulls it (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000003';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-old', 'gmail', 'Old', 'worker')`,
        [account],
      );
      const { rows: inserted } = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at, body)
           values ($1, 'old-1', 't', 'a@example.com', now() - interval '61 days', 'old body'),
                  ($1, 'old-2', 't', 'a@example.com', now() - interval '61 days', 'purge me'),
                  ($1, 'new-1', 't', 'a@example.com', now() - interval '1 day', 'fresh')
           returning id`,
        [account],
      );
      const [old1, old2, new1] = inserted.map((r) => r.id);
      for (const id of [old1, old2]) {
        await client.query(
          `insert into comm_verdicts (message_id, tier, owes_reply, ask, reason, provider, model,
                                      prompt_version, rubric_version, example_set_version)
             values ($1, 'today', true, 'ask', 'why', 'anthropic', 'haiku', 1, 1, 0)`,
          [id],
        );
        await client.query(
          `insert into comm_corrections (message_id, account_label, sender_handle, body_excerpt,
                                         chosen_tier, kind, created_version)
             values ($1, 'Old', 'a@example.com', 'kept text', 'fyi', 'nothing_to_answer', 0)`,
          [id],
        );
      }
      const { rows: purged } = await client.query<{ n: number }>(
        `select comm_purge(p_message => $1) as n`,
        [old2],
      );
      if (purged[0]?.n !== 1) throw new Error('the purge did not delete exactly one message');
      // The sweep is table-wide, and earlier assertions seed fixed dates that age past 60 days
      // as the calendar moves, so expect every expired row — this test's old-1 among them.
      const { rows: expired } = await client.query<{ n: number }>(
        `select count(*)::int as n from comm_messages
          where received_at < now() - interval '60 days'`,
      );
      const { rows: swept } = await client.query<{ n: number }>(
        `select comm_sweep_expired(60) as n`,
      );
      if (swept[0]?.n !== expired[0]?.n)
        throw new Error(
          `the sweep deleted ${String(swept[0]?.n)} rows, expected ${String(expired[0]?.n)}`,
        );
      const { rows: verdicts } = await client.query<{ n: string }>(
        `select count(*)::text as n from comm_verdicts`,
      );
      if (verdicts[0]?.n !== '0') throw new Error('verdicts of deleted messages survived');
      const { rows: examples } = await client.query<{
        body_excerpt: string | null;
        purged: boolean;
      }>(
        `select body_excerpt, purged_at is not null as purged from comm_corrections
          where account_label = 'Old' order by purged`,
      );
      if (examples.length !== 2) throw new Error('an example row was lost');
      if (examples[0]?.body_excerpt !== 'kept text' || examples[0].purged)
        throw new Error('the sweep touched the example text');
      if (examples[1]?.body_excerpt !== null || !examples[1].purged)
        throw new Error('the purge did not null the example text');
      const { rows: remaining } = await client.query<{ n: string }>(
        `select count(*)::text as n from comm_messages where account_id = $1`,
        [account],
      );
      if (remaining[0]?.n !== '1') throw new Error('the fresh message did not survive');
      const { rows: left } = await client.query<{ id: string }>(
        `select id from comm_messages where id = any($1::uuid[])`,
        [[old1, new1]],
      );
      if (left.length !== 1 || left[0]?.id !== new1)
        throw new Error('the sweep kept the 61-day-old message or deleted the fresh one');
      return 'sweep: every expired row deleted, the fresh one kept, verdicts cascaded, example kept; purge: example text nulled';
    },
  );

  const commsInboxItemAtomicResult = await attempt(
    'comm_create_inbox_item: the items insert and the comm_messages update commit together — a ' +
      'message vanishing before the update rolls the insert back too, and a retry on an ' +
      'already-linked message reuses the same item instead of minting a second one (ALF-7)',
    async () => {
      // The failure case: no message exists at this id, so the UPDATE inside the function can
      // never match a row. The old two-write route would have left the INSERT committed with
      // nothing pointing back at it — the duplication bug this function exists to close. One
      // statement failing must abort the whole function, so the item must not survive either.
      const missing = 'cccccccc-0000-4000-8000-0000000000ff';
      let raised = false;
      try {
        await asRole(client, 'authenticated', () =>
          client.query(`select comm_create_inbox_item($1, $2, $3, $4)`, [
            missing,
            'orphan check',
            'notes',
            undefined,
          ]),
        );
      } catch {
        raised = true;
      }
      if (!raised) throw new Error('a message that does not exist did not raise');
      const { rows: orphaned } = await client.query<{ n: string }>(
        `select count(*)::text as n from items where title = 'orphan check'`,
      );
      if (orphaned[0]?.n !== '0')
        throw new Error(
          `the insert survived the update's failure: ${String(orphaned[0]?.n)} row(s)`,
        );

      // The success path, for contrast: a real message gets both writes in one call, and a
      // second call on the now-linked message reuses that item rather than duplicating it.
      const account = 'cccccccc-0000-4000-8000-000000000004';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-inbox-item-test', 'gmail', 'Inbox Item Test', 'worker')`,
        [account],
      );
      const { rows: seeded } = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'inbox-item-1', 't', 'a@example.com', now()) returning id`,
        [account],
      );
      const messageId = seeded[0]?.id;
      if (messageId === undefined) throw new Error('could not seed a message');

      const { rows: first } = await asRole(client, 'authenticated', () =>
        client.query<{ result: { item: { id: string }; created: boolean } }>(
          `select comm_create_inbox_item($1, $2, $3, $4) as result`,
          [messageId, 'Approve the invoice', 'notes', undefined],
        ),
      );
      const firstResult = first[0]?.result;
      if (firstResult?.created !== true) throw new Error('the first call did not create an item');

      const { rows: linked } = await client.query<{ inbox_item_id: string | null }>(
        `select inbox_item_id from comm_messages where id = $1`,
        [messageId],
      );
      if (linked[0]?.inbox_item_id !== firstResult.item.id)
        throw new Error('comm_messages was not stamped with the new item in the same call');

      const { rows: second } = await asRole(client, 'authenticated', () =>
        client.query<{ result: { item: { id: string }; created: boolean } }>(
          `select comm_create_inbox_item($1, $2, $3, $4) as result`,
          [messageId, 'Approve the invoice', 'notes', undefined],
        ),
      );
      const secondResult = second[0]?.result;
      if (secondResult?.created !== false)
        throw new Error('a retry on an already-linked message minted a second item');
      if (secondResult.item.id !== firstResult.item.id)
        throw new Error('a retry returned a different item than the first call created');

      const { rows: itemCount } = await client.query<{ n: string }>(
        `select count(*)::text as n from items where title = 'Approve the invoice'`,
      );
      if (itemCount[0]?.n !== '1')
        throw new Error(`expected exactly one item, found ${String(itemCount[0]?.n)}`);

      return 'a vanished message rolls the insert back; a real message writes both rows once and a retry reuses the same item';
    },
  );

  const commsInboxItemConcurrencyResult = await attempt(
    'comm_create_inbox_item: the opening SELECT locks the row, so a second, genuinely ' +
      'concurrent call on the same message blocks and reuses the first item instead of ' +
      'racing it and orphaning one (ALF-7)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000006';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-concurrency-test', 'gmail', 'Concurrency Test', 'worker')`,
        [account],
      );
      const { rows: seeded } = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'concurrency-1', 't', 'a@example.com', now()) returning id`,
        [account],
      );
      const messageId = seeded[0]?.id;
      if (messageId === undefined) throw new Error('could not seed a message');

      // Two real connections, so the two calls can genuinely overlap rather than merely being
      // issued back-to-back on one. `first` holds its transaction open across the whole function
      // call — including the INSERT and UPDATE the function does internally — so the row lock the
      // opening `for update` takes is still held when `second` fires.
      const connectionConfig = {
        host: client.host,
        port: client.port,
        user: client.user,
        database: client.database,
      };
      const first = new pg.Client(connectionConfig);
      const second = new pg.Client(connectionConfig);
      await first.connect();
      await second.connect();
      try {
        await first.query('begin');
        const { rows: firstRows } = await first.query<{
          result: { item: { id: string }; created: boolean };
        }>(`select comm_create_inbox_item($1, $2, $3, $4) as result`, [
          messageId,
          'Concurrent invoice',
          'notes',
          undefined,
        ]);
        const firstResult = firstRows[0]?.result;
        if (firstResult?.created !== true) throw new Error('the first call did not create an item');

        // Fire the second call now, while `first` still holds the row lock uncommitted, and race
        // it against a short timeout to prove it is genuinely blocked rather than just slow —
        // without the fix's `for update` this call returns almost immediately instead.
        const secondPromise = second.query<{
          result: { item: { id: string }; created: boolean };
        }>(`select comm_create_inbox_item($1, $2, $3, $4) as result`, [
          messageId,
          'Concurrent invoice',
          'notes',
          undefined,
        ]);
        const blocked = Symbol('blocked');
        const raced = await Promise.race([
          secondPromise,
          new Promise((resolve) =>
            setTimeout(() => {
              resolve(blocked);
            }, 300),
          ),
        ]);
        if (raced !== blocked) throw new Error('the second call did not block on the row lock');

        await first.query('commit');
        const { rows: secondRows } = await secondPromise;
        const secondResult = secondRows[0]?.result;
        if (secondResult?.created !== false)
          throw new Error(
            'the second, concurrent call minted a second item instead of blocking and reusing',
          );
        if (secondResult.item.id !== firstResult.item.id)
          throw new Error('the second call returned a different item than the first created');

        const { rows: itemCount } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where title = 'Concurrent invoice'`,
        );
        if (itemCount[0]?.n !== '1')
          throw new Error(
            `expected exactly one item from the two concurrent calls, found ${String(itemCount[0]?.n)}`,
          );

        return 'the second concurrent call blocked on the row lock, then reused the item the first created — no orphan';
      } finally {
        await first.end();
        await second.end();
      }
    },
  );

  const commsThreadInboxItemResult = await attempt(
    "comm_create_inbox_item: p_also_clear clears the rest of the lead's thread with the same item " +
      '— skipping rows already drained and ids from another thread — and a retry mints no second ' +
      'item (ALF-373)',
    async () => {
      const account = 'cccccccc-0000-4000-8000-000000000373';
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-thread-inbox-item', 'gmail', 'Thread Item Test', 'worker')`,
        [account],
      );
      const seed = async (source: string, thread: string, cleared = false): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at,
                                      tier, judged_by, cleared_at, cleared_by)
             values ($1, $2, $3, 'a@example.com', now(), 'today', 'model',
                     case when $4 then now() end, case when $4 then 'reply' end)
             returning id`,
          [account, source, thread, cleared],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('could not seed a message');
        return id;
      };
      const lead = await seed('thread-lead', 'thread-373');
      const sibling = await seed('thread-sibling', 'thread-373');
      const drained = await seed('thread-drained', 'thread-373', true);
      const stranger = await seed('thread-stranger', 'another-thread');

      const call = () =>
        asRole(client, 'authenticated', () =>
          client.query<{
            result: { item: { id: string }; created: boolean; cleared: { id: string }[] };
          }>(`select comm_create_inbox_item($1, $2, $3, $4, $5::uuid[]) as result`, [
            lead,
            'Thread invoice',
            'notes',
            undefined,
            [lead, sibling, drained, stranger],
          ]),
        );

      const { rows: first } = await call();
      const result = first[0]?.result;
      if (result?.created !== true) throw new Error('the first call did not create an item');
      const clearedIds = result.cleared.map((row) => row.id);
      if (JSON.stringify(clearedIds) !== JSON.stringify([sibling]))
        throw new Error(`cleared ${JSON.stringify(clearedIds)}, expected only the sibling`);

      const { rows: states } = await client.query<{
        id: string;
        cleared_by: string | null;
        inbox_item_id: string | null;
      }>(`select id, cleared_by, inbox_item_id from comm_messages where id = any($1::uuid[])`, [
        [lead, sibling, drained, stranger],
      ]);
      const state = (id: string) => states.find((row) => row.id === id);
      for (const id of [lead, sibling]) {
        if (state(id)?.cleared_by !== 'inbox_item' || state(id)?.inbox_item_id !== result.item.id)
          throw new Error(`a thread row was not cleared to the item: ${JSON.stringify(state(id))}`);
      }
      if (state(drained)?.cleared_by !== 'reply' || state(drained)?.inbox_item_id !== null)
        throw new Error('a row a reply drained lost its reply exit');
      if (state(stranger)?.cleared_by !== null)
        throw new Error('a row from another thread was cleared');

      const { rows: second } = await call();
      if (second[0]?.result.created !== false || second[0].result.item.id !== result.item.id)
        throw new Error('a retry minted a second item');
      const { rows: itemCount } = await client.query<{ n: string }>(
        `select count(*)::text as n from items where title = 'Thread invoice'`,
      );
      if (itemCount[0]?.n !== '1')
        throw new Error(`expected exactly one item, found ${String(itemCount[0]?.n)}`);

      return 'the lead and its uncleared sibling share one item; the drained row and the stranger are untouched; a retry reuses it';
    },
  );

  const commsRealtimeResult = await attempt(
    'comms: comm_messages, comm_accounts, comm_classifier_health and comm_verdicts are published to supabase_realtime (ALF-7)',
    async () => {
      const { rows } = await client.query<{ tablename: string }>(
        `select tablename from pg_publication_tables
          where pubname = 'supabase_realtime'
            and tablename in
              ('comm_messages', 'comm_accounts', 'comm_classifier_health', 'comm_verdicts')`,
      );
      if (rows.length !== 4)
        throw new Error(`only ${String(rows.length)} of 4 comms tables are published`);
      return 'all four published';
    },
  );

  // ── Reader (ALF-233) ────────────────────────────────────────────────────────

  const readerGrantsResult = await attempt(
    'reader: authenticated can insert/select/update reader_publications, reader_posts and ' +
      'reader_health, and anon is denied on all three (ALF-233)',
    async () => {
      let publicationId = '';
      let postId = '';
      await asRole(client, 'authenticated', async () => {
        const inserted = await client.query<{ id: string }>(
          `insert into reader_publications (handle, name, source)
             values ('grant-test@example.com', 'Grant Test', 'owner') returning id`,
        );
        publicationId = inserted.rows[0]?.id ?? '';
        if (!publicationId) throw new Error('authenticated could not insert a publication');
        await client.query(`update reader_publications set name = 'Renamed' where id = $1`, [
          publicationId,
        ]);
        const { rows: pubRows } = await client.query<{ name: string }>(
          `select name from reader_publications where id = $1`,
          [publicationId],
        );
        if (pubRows[0]?.name !== 'Renamed')
          throw new Error('authenticated could not read back its own publication update');

        const insertedPost = await client.query<{ id: string }>(
          `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
             values ($1, 'gmail-personal', 'grant-test-msg', 'Grant Test Post', now()) returning id`,
          [publicationId],
        );
        postId = insertedPost.rows[0]?.id ?? '';
        if (!postId) throw new Error('authenticated could not insert a post');
        await client.query(`update reader_posts set title = 'Renamed Post' where id = $1`, [
          postId,
        ]);
        const { rows: postRows } = await client.query<{ title: string }>(
          `select title from reader_posts where id = $1`,
          [postId],
        );
        if (postRows[0]?.title !== 'Renamed Post')
          throw new Error('authenticated could not read back its own post update');

        await client.query(`update reader_health set last_run_at = now() where id = 1`);
        const { rows: healthRows } = await client.query<{ last_run_at: string | null }>(
          `select last_run_at from reader_health where id = 1`,
        );
        if (healthRows[0]?.last_run_at === null)
          throw new Error('authenticated could not write reader_health');
      });
      await asRole(client, 'anon', async () => {
        const { rows: pubRows } = await client.query<{ n: string }>(
          `select count(*)::text as n from reader_publications`,
        );
        if (pubRows[0]?.n !== '0') throw new Error('anon can read reader_publications');
        const { rows: postRows } = await client.query<{ n: string }>(
          `select count(*)::text as n from reader_posts`,
        );
        if (postRows[0]?.n !== '0') throw new Error('anon can read reader_posts');
        const { rows: healthRows } = await client.query<{ n: string }>(
          `select count(*)::text as n from reader_health`,
        );
        if (healthRows[0]?.n !== '0') throw new Error('anon can read reader_health');
      });
      return 'authenticated wrote and read back all three tables; anon sees none of them';
    },
  );

  const readerHealthSeededResult = await attempt(
    'reader: reader_health has a seeded row 1, so the tick only ever patches it (ALF-233)',
    async () => {
      const { rows } = await client.query<{ id: number }>(
        `select id from reader_health where id = 1`,
      );
      if (rows.length !== 1) throw new Error('reader_health has no row 1');
      return 'row 1 present';
    },
  );

  const readerWorklistResult = await attempt(
    'v_reader_worklist: matches an enabled publication’s inbound mail exactly once, and stops ' +
      'once a post exists, once the message is claimed, when the publication is disabled, or when ' +
      'the mail is older than 7 days (ALF-233)',
    async () => {
      const account = await ensureReaderAccount(client);
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('worklist-test@example.com', 'Worklist Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      const message = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'reader-msg-fresh', 'reader-thread-fresh', 'worklist-test@example.com',
                   now() - interval '1 day')
           returning id`,
        [account],
      );
      const messageId = message.rows[0]?.id;
      if (!messageId) throw new Error('could not seed the message');

      const matchedOnce = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where comm_message_id = $1`,
        [messageId],
      );
      if (matchedOnce.rows[0]?.n !== '1')
        throw new Error(`matched ${String(matchedOnce.rows[0]?.n)} times, expected exactly 1`);

      // A disabled publication's mail never appears.
      const disabledPublication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source, enabled)
           values ('worklist-disabled@example.com', 'Disabled Test', 'owner', false) returning id`,
      );
      if (!disabledPublication.rows[0]?.id)
        throw new Error('could not seed the disabled publication');
      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'reader-msg-disabled', 'reader-thread-disabled', 'worklist-disabled@example.com',
                   now() - interval '1 day')`,
        [account],
      );
      const disabledMatch = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where gmail_message_id = 'reader-msg-disabled'`,
      );
      if (disabledMatch.rows[0]?.n !== '0')
        throw new Error("a disabled publication's mail was returned by the worklist");

      // Mail older than 7 days never appears.
      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'reader-msg-old', 'reader-thread-old', 'worklist-test@example.com',
                   now() - interval '8 days')`,
        [account],
      );
      const oldMatch = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where gmail_message_id = 'reader-msg-old'`,
      );
      if (oldMatch.rows[0]?.n !== '0')
        throw new Error('mail older than 7 days was returned by the worklist');

      // Once a reader_posts row exists on the same (account_key, gmail_message_id), the anti-join
      // excludes it.
      await client.query(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'reader-msg-fresh', 'Worklist Test Post', now())`,
        [publicationId],
      );
      const postedMatch = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where comm_message_id = $1`,
        [messageId],
      );
      if (postedMatch.rows[0]?.n !== '0')
        throw new Error('a message with an existing post was still returned by the worklist');

      // A second, otherwise-eligible message that gets claimed instead of posted also drops out.
      const claimed = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
           values ($1, 'reader-msg-claim', 'reader-thread-claim', 'worklist-test@example.com',
                   now() - interval '1 day')
           returning id`,
        [account],
      );
      const claimedId = claimed.rows[0]?.id;
      if (!claimedId) throw new Error('could not seed the claim-test message');
      const beforeClaim = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where comm_message_id = $1`,
        [claimedId],
      );
      if (beforeClaim.rows[0]?.n !== '1')
        throw new Error('the claim-test message did not initially appear in the worklist');
      await client.query(`update comm_messages set reader_claimed_at = now() where id = $1`, [
        claimedId,
      ]);
      const afterClaim = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_worklist where comm_message_id = $1`,
        [claimedId],
      );
      if (afterClaim.rows[0]?.n !== '0')
        throw new Error('a claimed message was still returned by the worklist');

      return 'matched once; excluded once posted, once claimed, when disabled, and when older than 7 days';
    },
  );

  const commsRerunAbandonResult = await attempt(
    'comms: abandoning a re-run clears the request and stamps the failure, only if the request is ' +
      'still the one that was read — a newer request survives (ALF-221)',
    async () => {
      const account = await ensureReaderAccount(client);
      const inserted = await client.query<{ id: string; failed: string | null }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at,
                                    tier, judged_by, ask, classify_attempts, reclassify_requested_at)
           values ($1, 'rerun-abandon', 'rerun-abandon-thread', 'rerun@example.com', now(),
                   'today', 'model', 'Approve the invoice.', 5, '2026-09-09T14:50:00.123456+00:00')
           returning id, reclassify_failed_at::text as failed`,
        [account],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('could not seed the message');
      // Nullable with no default: a row that has never had a failed re-run reads NULL.
      if (inserted.rows[0]?.failed !== null)
        throw new Error('reclassify_failed_at should start empty');

      // The request exactly as PostgREST hands it to the Worker — JSON text, with an offset and
      // microseconds — because that text is what the abandoning write sends back to match on.
      // In a transaction of its own, so the zone is set for this read only and not left behind on
      // the connection every later assertion shares.
      await client.query('begin');
      await client.query(`set local timezone = 'UTC'`);
      const read = await client.query<{ requested: string }>(
        `select to_json(reclassify_requested_at) #>> '{}' as requested
           from comm_messages where id = $1`,
        [id],
      );
      await client.query('commit');
      const requested = read.rows[0]?.requested;
      if (requested !== '2026-09-09T14:50:00.123456+00:00')
        throw new Error(`the request read back as ${String(requested)}`);

      const abandon = `update comm_messages
           set reclassify_requested_at = null, reclassify_failed_at = $3
         where id = $1 and reclassify_requested_at = $2`;

      // The owner asks again after the Worker read the row: the old stamp no longer matches.
      await client.query(
        `update comm_messages set reclassify_requested_at = '2026-09-09T15:00:00+00:00' where id = $1`,
        [id],
      );
      const stale = await client.query(abandon, [id, requested, '2026-09-09T15:01:00.000Z']);
      if (stale.rowCount !== 0) throw new Error('an abandon wiped out a newer request');
      const survived = await client.query<{ pending: boolean }>(
        `select reclassify_requested_at is not null as pending from comm_messages where id = $1`,
        [id],
      );
      if (survived.rows[0]?.pending !== true) throw new Error('the newer request did not survive');

      // Back to the request that was read: now the write matches, and touches nothing else.
      await client.query(
        `update comm_messages set reclassify_requested_at = $2::timestamptz where id = $1`,
        [id, requested],
      );
      const matched = await client.query(abandon, [id, requested, '2026-09-09T15:01:00.000Z']);
      if (matched.rowCount !== 1) throw new Error('the abandon did not match the request it read');
      const after = await client.query<{
        requested: string | null;
        failed: string | null;
        tier: string;
        judged_by: string;
        ask: string;
        attempts: number;
      }>(
        // Read back in UTC: a bare `::text` renders in the session's time zone, which is the
        // machine's own for a local cluster.
        `select reclassify_requested_at::text as requested,
                (reclassify_failed_at at time zone 'utc')::text as failed,
                tier, judged_by, ask, classify_attempts as attempts
           from comm_messages where id = $1`,
        [id],
      );
      const row = after.rows[0];
      if (row?.requested !== null) throw new Error('the request was not cleared');
      if (!row.failed?.startsWith('2026-09-09 15:01:00'))
        throw new Error(`the failure was stamped as ${String(row.failed)}`);
      if (row.tier !== 'today' || row.judged_by !== 'model' || row.ask !== 'Approve the invoice.')
        throw new Error('the abandon disturbed the verdict the row already had');

      return 'matched the request it read, cleared it, stamped the failure and left the verdict; a newer request was untouched';
    },
  );

  const readerDiscoveryResult = await attempt(
    'v_reader_discovery: lists an off-roster Substack list-header sender, never substack’s own ' +
      'no-reply senders, and drops a sender once it joins the roster (ALF-233)',
    async () => {
      const account = await ensureReaderAccount(client);

      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, sender_name,
                                     has_list_header, received_at)
           values ($1, 'discovery-msg-1', 'discovery-thread-1', 'discovery-test@substack.com',
                   'Discovery Test', true, now() - interval '1 day')`,
        [account],
      );
      const discovered = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_discovery where handle = 'discovery-test@substack.com'`,
      );
      if (discovered.rows[0]?.n !== '1')
        throw new Error('an off-roster substack sender with a list header was not discovered');

      // Substack's own platform senders never appear, regardless of the list header.
      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, has_list_header, received_at)
           values ($1, 'discovery-msg-noreply-1', 'discovery-thread-noreply-1', 'no-reply@substack.com',
                   true, now() - interval '1 day'),
                  ($1, 'discovery-msg-noreply-2', 'discovery-thread-noreply-2', 'noreply@substack.com',
                   true, now() - interval '1 day')`,
        [account],
      );
      const platformSenders = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_discovery
          where handle in ('no-reply@substack.com', 'noreply@substack.com')`,
      );
      if (platformSenders.rows[0]?.n !== '0')
        throw new Error("substack's own platform senders were discovered");

      // Once the sender joins the roster, discovery drops it.
      await client.query(
        `insert into reader_publications (handle, name, source)
           values ('discovery-test@substack.com', 'Discovery Test', 'auto')`,
      );
      const afterRoster = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_discovery where handle = 'discovery-test@substack.com'`,
      );
      if (afterRoster.rows[0]?.n !== '0')
        throw new Error('a rostered sender is still listed by discovery');

      return 'off-roster sender discovered once; substack platform senders excluded; drops once rostered';
    },
  );

  const readerDoneHasSummaryResult = await attempt(
    'reader_posts_done_has_summary rejects a done row missing a gist, and accepts one with a ' +
      'full summary (ALF-233)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('check-test@example.com', 'Check Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      let rejected = false;
      try {
        await client.query(
          `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                      received_at, summary_state)
             values ($1, 'gmail-personal', 'check-test-msg-bad', 'No Summary', now(), 'done')`,
          [publicationId],
        );
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('a done row with no headline/gist/overview was accepted');

      await client.query(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                    received_at, summary_state, headline, gist, overview)
           values ($1, 'gmail-personal', 'check-test-msg-good', 'Has Summary', now(), 'done',
                   'A headline', 'A gist', '{}'::jsonb)`,
        [publicationId],
      );

      return 'a done row missing its summary was rejected; a fully summarised one was accepted';
    },
  );

  const readerCountsNotNegativeResult = await attempt(
    'reader_posts_word_count_not_negative and _summarize_attempts_not_negative each reject a ' +
      'negative count (ALF-233)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('count-test@example.com', 'Count Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      // Both counters, because one CHECK holding says nothing about the other: a migration that
      // dropped either would otherwise leave this assertion green.
      for (const [column, value] of [
        ['word_count', -1],
        ['summarize_attempts', -1],
      ] as const) {
        let rejected = false;
        try {
          await client.query(
            `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                        received_at, ${column})
               values ($1, 'gmail-personal', 'count-test-msg-${column}', 'Negative', now(), $2)`,
            [publicationId, value],
          );
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`a post with a negative ${column} was accepted`);
      }

      return 'a negative word_count and a negative summarize_attempts were both rejected';
    },
  );

  const readerSweepTextResult = await attempt(
    'reader_sweep_text nulls the body of a post past the window — its text and its HTML — ' +
      'stamps text_swept_at, leaves the summary, a post inside the window and a post that never ' +
      'had a body alone, and refuses a p_days below one (ALF-234, ALF-238)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('sweep-test@example.com', 'Sweep Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      // 91 days back is past the window; 89 is inside it, one day either side of the boundary
      // so a cutoff computed off the wrong unit fails here rather than months later in production.
      // `sweep-bodiless` is the third case: old enough to sweep, but it never had a body. An
      // empty string is not a body the sweep can take, and stamping it would tell the app "this
      // was swept" about a post that simply arrived empty.
      await client.query(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                    received_at, text, html, summary_state, headline, gist,
                                    overview, summarized_at)
           values ($1, 'gmail-personal', 'sweep-old', 'Old Post', now() - interval '91 days',
                   'the stored body', '<p>the stored body</p>', 'done', 'A headline', 'A gist',
                   '{}'::jsonb, now()),
                  ($1, 'gmail-personal', 'sweep-recent', 'Recent Post', now() - interval '89 days',
                   'the stored body', '<p>the stored body</p>', 'done', 'A headline', 'A gist',
                   '{}'::jsonb, now()),
                  ($1, 'gmail-personal', 'sweep-bodiless', 'Bodiless Post',
                   now() - interval '91 days', '', '<p></p>', 'failed', null, null, null, null)`,
        [publicationId],
      );

      const swept = await client.query<{ swept: number }>(
        `select reader_sweep_text(90, 5000) as swept`,
      );
      if (swept.rows[0]?.swept !== 1)
        throw new Error(`swept ${String(swept.rows[0]?.swept)} posts, expected exactly 1`);

      const { rows: oldRows } = await client.query<{
        text: string | null;
        html: string | null;
        stamped: boolean;
        title: string;
        gist: string | null;
        overview: unknown;
        summarized: boolean;
        received: boolean;
      }>(
        `select text,
                html,
                text_swept_at is not null as stamped,
                title,
                gist,
                overview,
                summarized_at is not null as summarized,
                received_at < now() - interval '90 days' as received
           from reader_posts where gmail_message_id = 'sweep-old'`,
      );
      const old = oldRows[0];
      if (old === undefined) throw new Error('the swept post is gone');
      if (old.text !== null) throw new Error('the swept post still holds its text');
      if (old.html !== null) throw new Error('the swept post still holds its HTML');
      if (!old.stamped) throw new Error('the swept post has no text_swept_at stamp');
      if (old.title !== 'Old Post' || old.gist !== 'A gist' || old.overview === null)
        throw new Error('the sweep took part of the summary with it');
      if (!old.summarized || !old.received)
        throw new Error('the sweep moved summarized_at or received_at');

      const { rows: recentRows } = await client.query<{
        text: string | null;
        html: string | null;
        stamped: boolean;
      }>(
        `select text, html, text_swept_at is not null as stamped
           from reader_posts where gmail_message_id = 'sweep-recent'`,
      );
      if (recentRows[0]?.text === null || recentRows[0]?.stamped === true)
        throw new Error('a post inside the window was swept');
      if (recentRows[0]?.html !== '<p>the stored body</p>')
        throw new Error('a post inside the window lost its HTML');

      const { rows: bodilessRows } = await client.query<{ text: string | null; stamped: boolean }>(
        `select text, text_swept_at is not null as stamped
           from reader_posts where gmail_message_id = 'sweep-bodiless'`,
      );
      // Bound once: the throw above narrows the row to non-nullish, so a second `?.` on it is
      // an "unnecessary optional chain" to the linter.
      const bodiless = bodilessRows[0];
      if (bodiless?.text !== '')
        throw new Error('the sweep nulled the empty body of a post that never had one');
      if (bodiless.stamped)
        throw new Error('a post that never had a body was stamped text_swept_at');

      // The function runs as the CALLER, and that includes `authenticated`. A p_days of 0 would
      // null every body in the table, so the floor is an error rather than a clamp.
      let refused = false;
      try {
        await client.query(`select reader_sweep_text(0, 5000)`);
      } catch {
        refused = true;
      }
      if (!refused) throw new Error('reader_sweep_text accepted p_days = 0');

      let refusedLimit = false;
      try {
        await client.query(`select reader_sweep_text(90, 0)`);
      } catch {
        refusedLimit = true;
      }
      if (!refusedLimit) throw new Error('reader_sweep_text accepted p_limit = 0');

      return (
        'the old post lost only its text and HTML and gained a stamp; the recent one, the ' +
        'bodiless one ' +
        'and a caller asking for p_days = 0 were all turned away'
      );
    },
  );

  const readerSweepBatchResult = await attempt(
    'reader_sweep_text sweeps at most p_limit posts per call and reports 0 once the backlog is ' +
      'drained, which is what lets the caller loop (ALF-234)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('batch-test@example.com', 'Batch Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      // Drain first. The RPC sweeps every eligible row in the table, not just this assertion's,
      // so counting exactly 1,1,0 only means anything from a known-empty backlog — otherwise this
      // check silently depends on which assertions ran before it.
      let drained = false;
      for (let call = 0; call < 20 && !drained; call += 1) {
        const { rows } = await client.query<{ swept: number }>(
          `select reader_sweep_text(90, 5000) as swept`,
        );
        drained = rows[0]?.swept === 0;
      }
      if (!drained) throw new Error('the backlog would not drain, so 1,1,0 would prove nothing');

      await client.query(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                    received_at, text)
           values ($1, 'gmail-personal', 'batch-1', 'Batch One', now() - interval '120 days',
                   'body one'),
                  ($1, 'gmail-personal', 'batch-2', 'Batch Two', now() - interval '120 days',
                   'body two')`,
        [publicationId],
      );

      const counts: number[] = [];
      for (let call = 0; call < 3; call += 1) {
        const { rows } = await client.query<{ swept: number }>(
          `select reader_sweep_text(90, 1) as swept`,
        );
        counts.push(rows[0]?.swept ?? -1);
      }
      if (counts.join(',') !== '1,1,0')
        throw new Error(`three calls swept ${counts.join(',')}, expected 1,1,0`);

      return 'from a drained backlog, two eligible posts took two batches of one and the third call reported nothing left';
    },
  );

  const readerCandidatesResult = await attempt(
    'v_reader_candidates offers off-roster inbound bulk senders on the personal account inside ' +
      '30 days, ranked by volume then recency, with the sender’s most recent display name, and ' +
      'excludes outbound mail, mail with no list header, another account’s mail and a handle ' +
      'once it joins the roster (ALF-234)',
    async () => {
      const account = await ensureReaderAccount(client);
      // A second mailbox, because the view's join names `gmail-personal` explicitly: a bulk
      // sender seen only on the work account is not a candidate for the personal reading list.
      // Seeded like `ensureReaderAccount` — a fixed id, `on conflict (id) do nothing` — so this
      // assertion stays idempotent regardless of run order too.
      await client.query(
        `insert into comm_accounts (id, key, kind, label, home)
           values ($1, 'gmail-candidates-other', 'gmail', 'Other Mailbox', 'worker')
           on conflict (id) do nothing`,
        [READER_CANDIDATES_OTHER_ACCOUNT],
      );

      // Three messages from the loud candidate, the newest carrying the name the view should
      // report; one from the quiet one — deliberately the MOST RECENT message of the batch, an
      // hour ago, so a recency-only `ORDER BY` (dropping the volume-first sort) would float this
      // one-message sender above loud's three and this assertion would go red; one 31 days old
      // from a sender that must not appear. Then one row per exclusion the view's WHERE clause
      // claims, each otherwise perfectly eligible, so a clause that got dropped fails here rather
      // than filling the picker with the inbox.
      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, sender_name,
                                     direction, has_list_header, received_at)
           values ($1, 'cand-loud-1', 'cand-loud-1', 'loud@news.example', 'Loud Weekly',
                   'inbound', true, now() - interval '20 days'),
                  ($1, 'cand-loud-2', 'cand-loud-2', 'loud@news.example', null,
                   'inbound', true, now() - interval '10 days'),
                  ($1, 'cand-loud-3', 'cand-loud-3', 'loud@news.example', 'Loud Daily',
                   'inbound', true, now() - interval '2 days'),
                  ($1, 'cand-quiet-1', 'cand-quiet-1', 'quiet@news.example', 'Quiet Monthly',
                   'inbound', true, now() - interval '1 hour'),
                  ($1, 'cand-stale-1', 'cand-stale-1', 'stale@news.example', 'Stale Letter',
                   'inbound', true, now() - interval '31 days'),
                  ($1, 'cand-out-1', 'cand-out-1', 'sent@news.example', 'Sent Mail',
                   'outbound', true, now() - interval '3 days'),
                  ($1, 'cand-plain-1', 'cand-plain-1', 'cand-plain@example.com', 'A Person',
                   'inbound', false, now() - interval '3 days'),
                  ($2, 'cand-other-1', 'cand-other-1', 'work@news.example', 'Work Letter',
                   'inbound', true, now() - interval '3 days'),
                  ($1, 'cand-tie-new-1', 'cand-tie-new-1', 'tie-new@news.example', 'Tie Newer',
                   'inbound', true, now() - interval '9 days'),
                  ($1, 'cand-tie-new-2', 'cand-tie-new-2', 'tie-new@news.example', 'Tie Newer',
                   'inbound', true, now() - interval '1 day'),
                  ($1, 'cand-tie-old-1', 'cand-tie-old-1', 'tie-old@news.example', 'Tie Older',
                   'inbound', true, now() - interval '9 days'),
                  ($1, 'cand-tie-old-2', 'cand-tie-old-2', 'tie-old@news.example', 'Tie Older',
                   'inbound', true, now() - interval '4 days')`,
        [account, READER_CANDIDATES_OTHER_ACCOUNT],
      );

      const { rows: loud } = await client.query<{
        name: string | null;
        message_count: number;
      }>(`select name, message_count from v_reader_candidates where handle = 'loud@news.example'`);
      const louder = loud[0];
      if (louder?.message_count !== 3)
        throw new Error(`counted ${String(louder?.message_count)} messages, expected 3`);
      if (louder.name !== 'Loud Daily')
        throw new Error(`named the sender ${String(louder.name)}, expected the newest name`);

      // Every sender the view must NOT offer, each excluded by a different clause.
      for (const [handle, why] of [
        ['stale@news.example', 'a sender last seen 31 days ago'],
        ['sent@news.example', 'the owner’s own outbound mail'],
        ['cand-plain@example.com', 'a message with no list header'],
        ['work@news.example', 'a sender seen only on another account'],
      ] as const) {
        const { rows: excluded } = await client.query<{ n: string }>(
          `select count(*)::text as n from v_reader_candidates where handle = $1`,
          [handle],
        );
        if (excluded[0]?.n !== '0') throw new Error(`${why} is still offered`);
      }

      // The view's own order, as a caller with no order of their own receives it. Volume is the
      // PRIMARY key: loud (3 messages) beats both 2-message ties, which beat quiet (1 message)
      // even though quiet's one message is the most recent of the whole batch — a recency-only
      // sort would put quiet first, and a volume-only sort with no recency tie-break would leave
      // tie-new and tie-old in an arbitrary order, so this checks the full, exact order rather
      // than pairwise positions that pass on a stray -1 (indexOf finding neither handle).
      const expectedOrder = [
        'loud@news.example',
        'tie-new@news.example',
        'tie-old@news.example',
        'quiet@news.example',
      ];
      const { rows: ordered } = await client.query<{ handle: string }>(
        `select handle from v_reader_candidates`,
      );
      const positions = ordered
        .map((row) => row.handle)
        .filter((handle) => expectedOrder.includes(handle));
      if (JSON.stringify(positions) !== JSON.stringify(expectedOrder))
        throw new Error(`expected order ${expectedOrder.join(', ')}, got ${positions.join(', ')}`);

      // A handle on the roster is somebody's publication, not a candidate.
      await client.query(
        `insert into reader_publications (handle, name, source)
           values ('loud@news.example', 'Loud Weekly', 'owner')`,
      );
      const { rows: afterRoster } = await client.query<{ n: string }>(
        `select count(*)::text as n from v_reader_candidates where handle = 'loud@news.example'`,
      );
      if (afterRoster[0]?.n !== '0') throw new Error('a rostered handle is still offered');

      return (
        'the loud sender ranked first with its newest name, equal counts broke towards the newer ' +
        'sender, and the stale, outbound, header-less, other-account and rostered senders were all excluded'
      );
    },
  );

  const readerPublicationsViewResult = await attempt(
    'v_reader_publications carries every roster column plus last_post_at — the newest post, or ' +
      'null for a publication with none (ALF-234)',
    async () => {
      const withPosts = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source, notes)
           values ('view-test@example.com', 'View Test', 'owner', 'a note') returning id`,
      );
      const withPostsId = withPosts.rows[0]?.id;
      if (!withPostsId) throw new Error('could not seed the publication');
      await client.query(
        `insert into reader_publications (handle, name, source)
           values ('view-empty@example.com', 'View Empty', 'owner')`,
      );

      await client.query(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'view-old', 'Older', now() - interval '3 days'),
                  ($1, 'gmail-personal', 'view-new', 'Newer', now() - interval '1 day')`,
        [withPostsId],
      );

      const { rows } = await client.query<{
        handle: string;
        notes: string | null;
        enabled: boolean;
        newest: boolean;
      }>(
        `select handle, notes, enabled,
                last_post_at = (select max(received_at) from reader_posts where publication_id = $1)
                  as newest
           from v_reader_publications where id = $1`,
        [withPostsId],
      );
      const view = rows[0];
      if (view?.handle !== 'view-test@example.com' || view.notes !== 'a note')
        throw new Error('the view dropped a roster column');
      if (!view.enabled) throw new Error('the view dropped the enabled flag');
      if (!view.newest) throw new Error('last_post_at is not the newest post of that publication');

      const { rows: empty } = await client.query<{ last_post_at: string | null }>(
        `select last_post_at from v_reader_publications where handle = 'view-empty@example.com'`,
      );
      if (empty.length !== 1) throw new Error('a publication with no posts fell out of the view');
      if (empty[0]?.last_post_at !== null)
        throw new Error('a publication with no posts reports a last post');

      return 'the roster columns survived the join; last_post_at is the newest post, null with none';
    },
  );

  const readerHealthCeilingColumnsResult = await attempt(
    'reader_health accepts the ceiling stamp (daily_cap, calls_today, calls_day) as ' +
      'authenticated and reads it back (ALF-234)',
    async () => {
      await asRole(client, 'authenticated', async () => {
        await client.query(
          `update reader_health
              set daily_cap = 30, calls_today = 12, calls_day = '2026-09-18'::date
            where id = 1`,
        );
        const { rows } = await client.query<{
          daily_cap: number | null;
          calls_today: number | null;
          calls_day: string | null;
        }>(
          `select daily_cap, calls_today, calls_day::text as calls_day
             from reader_health where id = 1`,
        );
        const stamped = rows[0];
        if (stamped?.daily_cap !== 30 || stamped.calls_today !== 12)
          throw new Error('the ceiling stamp did not read back');
        if (stamped.calls_day !== '2026-09-18')
          throw new Error(`calls_day read back as ${String(stamped.calls_day)}`);
      });
      return 'authenticated wrote and read back the cap, the count and the day';
    },
  );

  // ── Reader: Instapaper articles as a second source (ALF-272) ────────────────

  /** What {@link readerInsertRefusal} answers for a row the database took. */
  const ACCEPTED = 'accepted';

  /**
   * Insert one post and report the constraint that refused it, or {@link ACCEPTED}. Naming the
   * constraint is the point: a row refused by a foreign key or a NOT NULL would otherwise pass
   * for a row the identity CHECK refused, and prove nothing about the CHECK.
   */
  async function readerInsertRefusal(
    columns: string,
    values: string,
    params: unknown[],
  ): Promise<string> {
    try {
      await client.query(
        `insert into reader_posts (title, received_at, ${columns}) values ('Row', now(), ${values})`,
        params,
      );
      return ACCEPTED;
    } catch (error) {
      const constraint = (error as { constraint?: unknown }).constraint;
      return typeof constraint === 'string' ? constraint : String(error);
    }
  }

  const readerSourceDefaultResult = await attempt(
    'reader_posts.source defaults to gmail, so every newsletter row reads as one (ALF-272)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('source-default@example.com', 'Source Default', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      const { rows } = await client.query<{ source: string; site: string | null }>(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'source-default-msg', 'A Newsletter', now())
           returning source, site`,
        [publicationId],
      );
      if (rows[0]?.source !== 'gmail') {
        throw new Error(`a row written without a source reads ${String(rows[0]?.source)}`);
      }
      if (rows[0].site !== null) throw new Error('a newsletter row was given a site');

      const { rows: missing } = await client.query<{ n: string }>(
        `select count(*)::text as n from reader_posts where source is null`,
      );
      if (missing[0]?.n !== '0') throw new Error('some reader_posts row has no source');
      return 'a row written the old way reads source = gmail, and no row lacks a source';
    },
  );

  const readerSummaryKindsResult = await attempt(
    'summary kinds: a publication is on Auto-pick (null) by default, both kind columns refuse an ' +
      'unknown kind, a post’s may be null, and v_reader_publications carries the kind and is ' +
      'readable as authenticated (ALF-322, ALF-367)',
    async () => {
      const { rows } = await client.query<{ id: string; summary_kind: string | null }>(
        `insert into reader_publications (handle, name, source)
           values ('kinds-test@example.com', 'Kinds Test', 'owner') returning id, summary_kind`,
      );
      const publicationId = rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');
      if (rows[0]?.summary_kind !== null) {
        throw new Error(`a new publication reads ${String(rows[0]?.summary_kind)}, not null`);
      }

      await client.query(`update reader_publications set summary_kind = 'alerts' where id = $1`, [
        publicationId,
      ]);
      try {
        await client.query(`update reader_publications set summary_kind = 'promo' where id = $1`, [
          publicationId,
        ]);
        throw new Error('a publication accepted an unknown kind');
      } catch (error) {
        const constraint = (error as { constraint?: unknown }).constraint;
        if (constraint !== 'reader_publications_summary_kind_valid') throw error;
      }

      const unsummarised = await readerInsertRefusal(
        `publication_id, account_key, gmail_message_id`,
        `$1, 'gmail-personal', 'kinds-null'`,
        [publicationId],
      );
      if (unsummarised !== ACCEPTED) throw new Error(`a post with no kind was ${unsummarised}`);
      for (const kind of ['essay', 'roundup', 'alerts']) {
        const stamped = await readerInsertRefusal(
          `publication_id, account_key, gmail_message_id, summary_kind`,
          `$1, 'gmail-personal', 'kinds-${kind}', '${kind}'`,
          [publicationId],
        );
        if (stamped !== ACCEPTED) throw new Error(`a post stamped ${kind} was ${stamped}`);
      }
      const unknown = await readerInsertRefusal(
        `publication_id, account_key, gmail_message_id, summary_kind`,
        `$1, 'gmail-personal', 'kinds-promo', 'promo'`,
        [publicationId],
      );
      if (unknown !== 'reader_posts_summary_kind_valid') {
        throw new Error(`a post stamped with an unknown kind was ${unknown}`);
      }

      const { rows: viewed } = await client.query<{ summary_kind: string; last_post_at: unknown }>(
        `select summary_kind, last_post_at from v_reader_publications where id = $1`,
        [publicationId],
      );
      if (viewed[0]?.summary_kind !== 'alerts') throw new Error('the view dropped the kind');
      if (viewed[0].last_post_at === null) throw new Error('the view lost last_post_at');

      await asRole(client, 'authenticated', () =>
        client.query(`select summary_kind from v_reader_publications limit 1`),
      );
      return 'null by default; unknown kinds refused on both tables; the view carries the kind';
    },
  );

  const readerKindPickResult = await attempt(
    'reader_posts.summary_kind_pick: picked, failed or null, and nothing else (ALF-367)',
    async () => {
      const { rows } = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('pick-test@example.com', 'Pick Test', 'owner') returning id`,
      );
      const publicationId = rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');
      for (const value of [`null`, `'picked'`, `'failed'`]) {
        const stored = await readerInsertRefusal(
          `publication_id, account_key, gmail_message_id, summary_kind_pick`,
          `$1, 'gmail-personal', 'pick-' || coalesce(${value}, 'null'), ${value}`,
          [publicationId],
        );
        if (stored !== ACCEPTED) throw new Error(`a pick of ${value} was ${stored}`);
      }
      const unknown = await readerInsertRefusal(
        `publication_id, account_key, gmail_message_id, summary_kind_pick`,
        `$1, 'gmail-personal', 'pick-unknown', 'guessed'`,
        [publicationId],
      );
      if (unknown !== 'reader_posts_summary_kind_pick_valid') {
        throw new Error(`an unknown pick was ${unknown}`);
      }
      return 'null, picked and failed accepted; anything else refused';
    },
  );

  const readerAutoPickReplayResult = await attempt(
    `${AUTO_PICK_MIGRATION}: every essay publication becomes Auto-pick, roundup and alerts stay, ` +
      'and no post changes (ALF-367)',
    async () => {
      const replayed = await replayAutoPick(client);
      const kinds = replayed.map(({ name, kind }) => `${name}=${String(kind)}`);
      const expected = 'alerts=alerts, essay=null, roundup=roundup, post=essay';
      if (kinds.join(', ') !== expected) throw new Error(`got ${kinds.join(', ')}`);
      return expected;
    },
  );

  const readerSourceIdentityResult = await attempt(
    'reader_posts_source_identity: a newsletter needs its whole mail identity, an Instapaper ' +
      'article needs its bookmark id and none of the mail identity, and may carry a ' +
      'publication (ALF-272)',
    async () => {
      const account = await ensureReaderAccount(client);
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('identity-test@example.com', 'Identity Test', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');
      const message = await client.query<{ id: string }>(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, direction,
                                     received_at)
           values ($1, 'identity-msg', 'identity-thread', 'identity-test@example.com', 'inbound',
                   now()) returning id`,
        [account],
      );
      const messageId = message.rows[0]?.id;
      if (!messageId) throw new Error('could not seed the comms message');

      const identity = 'reader_posts_source_identity';
      const refusals: [string, string, string, unknown[]][] = [
        [
          'a newsletter with no publication',
          `source, account_key, gmail_message_id`,
          `'gmail', 'gmail-personal', 'identity-no-pub'`,
          [],
        ],
        [
          'a newsletter with no account',
          `source, publication_id, gmail_message_id`,
          `'gmail', $1, 'identity-no-account'`,
          [publicationId],
        ],
        [
          'a newsletter with no Gmail message id',
          `source, publication_id, account_key`,
          `'gmail', $1, 'gmail-personal'`,
          [publicationId],
        ],
        ['an article with no bookmark id', `source, site`, `'instapaper', 'example.org'`, []],
        [
          'an article carrying an account',
          `source, instapaper_bookmark_id, account_key`,
          `'instapaper', 910001, 'gmail-personal'`,
          [],
        ],
        [
          'an article carrying a Gmail message id',
          `source, instapaper_bookmark_id, gmail_message_id`,
          `'instapaper', 910002, 'identity-article-msg'`,
          [],
        ],
        [
          'an article carrying a comms message',
          `source, instapaper_bookmark_id, comm_message_id`,
          `'instapaper', 910003, $1`,
          [messageId],
        ],
      ];
      for (const [label, columns, values, params] of refusals) {
        const refusal = await readerInsertRefusal(columns, values, params);
        if (refusal !== identity) {
          throw new Error(
            `${label} was ${refusal === ACCEPTED ? 'accepted' : `refused by ${refusal}`}`,
          );
        }
      }

      // An unknown source fails both CHECKs, and Postgres names whichever it evaluated first — so
      // either name is a refusal by a source rule, and anything else is not.
      const unknownSource = await readerInsertRefusal(
        `source, instapaper_bookmark_id`,
        `'rss', 910004`,
        [],
      );
      if (unknownSource !== 'reader_posts_source_valid' && unknownSource !== identity) {
        throw new Error(`an unknown source was ${unknownSource}`);
      }

      const accepted: [string, string, string, unknown[]][] = [
        [
          'an article with only its bookmark id',
          `source, instapaper_bookmark_id, site, canonical_url`,
          `'instapaper', 910005, 'example.org', 'https://example.org/a'`,
          [],
        ],
        [
          'an article linked to a publication',
          `source, instapaper_bookmark_id, site, publication_id`,
          `'instapaper', 910006, 'identity.example', $1`,
          [publicationId],
        ],
        [
          'a newsletter with its whole mail identity',
          `source, publication_id, account_key, gmail_message_id, comm_message_id`,
          `'gmail', $1, 'gmail-personal', 'identity-msg', $2`,
          [publicationId, messageId],
        ],
      ];
      for (const [label, columns, values, params] of accepted) {
        const refusal = await readerInsertRefusal(columns, values, params);
        if (refusal !== ACCEPTED) throw new Error(`${label} was refused by ${refusal}`);
      }

      return (
        'seven rows missing or mixing the identities were refused by the identity CHECK, an ' +
        'unknown source by its own, and the three well-formed rows were accepted'
      );
    },
  );

  const readerInstapaperKeyResult = await attempt(
    'reader_posts_instapaper_source_key: a second Instapaper post for one bookmark is refused, ' +
      'while a newsletter holding that bookmark id is not (ALF-272)',
    async () => {
      const publication = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('bookmark-key@example.com', 'Bookmark Key', 'owner') returning id`,
      );
      const publicationId = publication.rows[0]?.id;
      if (!publicationId) throw new Error('could not seed the publication');

      const first = await readerInsertRefusal(
        `source, instapaper_bookmark_id`,
        `'instapaper', 920001`,
        [],
      );
      if (first !== ACCEPTED) throw new Error(`the first article was refused by ${first}`);

      const duplicate = await readerInsertRefusal(
        `source, instapaper_bookmark_id`,
        `'instapaper', 920001`,
        [],
      );
      if (duplicate !== 'reader_posts_instapaper_source_key') {
        throw new Error(
          `a second article for one bookmark was ${duplicate === ACCEPTED ? 'accepted' : `refused by ${duplicate}`}`,
        );
      }

      // A newsletter the owner sent to Instapaper holds the id of the bookmark Send created.
      // Moving that bookmark into To Reader must not make the two collide.
      const newsletter = await readerInsertRefusal(
        `source, publication_id, account_key, gmail_message_id, instapaper_bookmark_id`,
        `'gmail', $1, 'gmail-personal', 'bookmark-key-msg', 920001`,
        [publicationId],
      );
      if (newsletter !== ACCEPTED)
        throw new Error(`the sent newsletter was refused by ${newsletter}`);

      return 'the duplicate article was refused by the partial unique index; the newsletter beside it was accepted';
    },
  );

  const readerInstapaperHealthResult = await attempt(
    'reader_health carries the To Reader leg’s own nullable health columns, writable as ' +
      'authenticated (ALF-272)',
    async () => {
      const { rows: columns } = await client.query<{ column_name: string; is_nullable: string }>(
        `select column_name, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'reader_health'
            and column_name like 'instapaper_%'
          order by column_name`,
      );
      const described = columns.map((row) => `${row.column_name}:${row.is_nullable}`).join(',');
      const expected =
        'instapaper_last_error:YES,instapaper_last_error_at:YES,instapaper_last_success_at:YES';
      if (described !== expected) throw new Error(`reader_health's columns read ${described}`);

      await asRole(client, 'authenticated', async () => {
        await client.query(
          `update reader_health
              set instapaper_last_error = 'there is no "To Reader" folder in Instapaper',
                  instapaper_last_error_at = now(), instapaper_last_success_at = null
            where id = 1`,
        );
        const { rows } = await client.query<{ instapaper_last_error: string | null }>(
          `select instapaper_last_error from reader_health where id = 1`,
        );
        if (rows[0]?.instapaper_last_error === undefined || rows[0].instapaper_last_error === null)
          throw new Error('the leg’s error did not read back');
      });
      return 'three nullable columns exist and authenticated wrote and read back the leg’s error';
    },
  );

  const readerFeedsResult = await attempt(
    'reader feeds: a roster row is a sender XOR a feed, a feed post needs its feed and entry id ' +
      'and none of the mail identity, one entry is one post per feed, and v_reader_publications ' +
      'carries the feed columns (ALF-344)',
    async () => {
      const xor = 'reader_publications_sender_xor_feed';
      for (const [label, columns, values] of [
        ['a row with neither a handle nor a feed', 'name, source', `'Neither', 'owner'`],
        [
          'a row with both a handle and a feed',
          'handle, feed_url, name, source',
          `'both@example.com', 'https://both.example/feed.xml', 'Both', 'owner'`,
        ],
      ] as const) {
        try {
          await client.query(`insert into reader_publications (${columns}) values (${values})`);
          throw new Error(`${label} was accepted`);
        } catch (error) {
          const constraint = (error as { constraint?: unknown }).constraint;
          if (constraint !== xor) throw error;
        }
      }

      const feed = await client.query<{ id: string }>(
        `insert into reader_publications (feed_url, name, source)
           values ('https://feeds.example/feed.xml', 'Feeds Example', 'owner') returning id`,
      );
      const feedId = feed.rows[0]?.id;
      if (!feedId) throw new Error('could not seed the feed');
      const other = await client.query<{ id: string }>(
        `insert into reader_publications (feed_url, name, source)
           values ('https://other.example/atom.xml', 'Other Feed', 'owner') returning id`,
      );
      const otherId = other.rows[0]?.id;
      if (!otherId) throw new Error('could not seed the second feed');

      const identity = 'reader_posts_source_identity';
      const refusals: [string, string, string, unknown[]][] = [
        ['a feed post with no feed', `source, feed_entry_id`, `'feed', 'entry-a'`, []],
        ['a feed post with no entry id', `source, publication_id`, `'feed', $1`, [feedId]],
        [
          'a feed post carrying a Gmail identity',
          `source, publication_id, feed_entry_id, account_key, gmail_message_id`,
          `'feed', $1, 'entry-b', 'gmail-personal', 'feed-msg'`,
          [feedId],
        ],
      ];
      for (const [label, columns, values, params] of refusals) {
        const refusal = await readerInsertRefusal(columns, values, params);
        if (refusal !== identity) {
          throw new Error(
            `${label} was ${refusal === ACCEPTED ? 'accepted' : `refused by ${refusal}`}`,
          );
        }
      }

      const first = await readerInsertRefusal(
        `source, publication_id, feed_entry_id`,
        `'feed', $1, 'entry-1'`,
        [feedId],
      );
      if (first !== ACCEPTED) throw new Error(`the first feed post was refused by ${first}`);
      const duplicate = await readerInsertRefusal(
        `source, publication_id, feed_entry_id`,
        `'feed', $1, 'entry-1'`,
        [feedId],
      );
      if (duplicate !== 'reader_posts_feed_source_key') {
        throw new Error(
          `a second post for one entry was ${duplicate === ACCEPTED ? 'accepted' : `refused by ${duplicate}`}`,
        );
      }
      const sameIdOtherFeed = await readerInsertRefusal(
        `source, publication_id, feed_entry_id`,
        `'feed', $1, 'entry-1'`,
        [otherId],
      );
      if (sameIdOtherFeed !== ACCEPTED)
        throw new Error(`the same entry id on another feed was refused by ${sameIdOtherFeed}`);

      const { rows } = await client.query<{
        handle: string | null;
        feed_url: string | null;
        feed_checked_at: string | null;
        has_post: boolean;
      }>(
        `select handle, feed_url, feed_checked_at, last_post_at is not null as has_post
           from v_reader_publications where id = $1`,
        [feedId],
      );
      const view = rows[0];
      if (view?.feed_url !== 'https://feeds.example/feed.xml' || view.handle !== null)
        throw new Error('v_reader_publications dropped the feed row or its feed_url');
      if (view.feed_checked_at !== null) throw new Error('a new feed reads as already checked');
      if (!view.has_post) throw new Error('a feed post does not count as the feed’s last post');

      return (
        'both malformed roster rows and three malformed feed posts were refused by their CHECKs, ' +
        'a second post for one entry by the partial unique index, and the view reads the feed'
      );
    },
  );

  // ── Wiki (ALF-261) ──────────────────────────────────────────────────────────

  const wikiGrantsResult = await attempt(
    'wiki: authenticated and service_role have full DML on wiki_pages and wiki_sync, ' +
      'service_role may EXECUTE the three wiki RPCs, and anon is denied on both tables (ALF-261)',
    async () => {
      await asRole(client, 'authenticated', async () => {
        await client.query(
          `insert into wiki_pages (path, section, title, blob_oid, commit_oid)
             values ('wiki/concepts/grant-test.md', 'concepts', 'Grant test', 'b1', 'c1')`,
        );
        await client.query(
          `update wiki_pages set title = 'Renamed' where path = 'wiki/concepts/grant-test.md'`,
        );
        const { rows } = await client.query<{ title: string }>(
          `select title from wiki_pages where path = 'wiki/concepts/grant-test.md'`,
        );
        if (rows[0]?.title !== 'Renamed')
          throw new Error('authenticated could not read back its own page update');
        await client.query(`delete from wiki_pages where path = 'wiki/concepts/grant-test.md'`);

        await client.query(
          `insert into wiki_sync (id, commit_oid, synced_at) values (1, 'c1', now())
             on conflict (id) do update set commit_oid = excluded.commit_oid`,
        );
        const { rows: syncRows } = await client.query<{ commit_oid: string }>(
          `select commit_oid from wiki_sync where id = 1`,
        );
        if (syncRows[0]?.commit_oid !== 'c1')
          throw new Error('authenticated could not write wiki_sync');
        await client.query(`delete from wiki_sync where id = 1`);
      });

      // service_role is the Worker's sync (the only writer of both tables) and the admin client:
      // it needs the same DML, plus EXECUTE on every wiki RPC.
      await asRole(client, 'service_role', async () => {
        await client.query(
          `insert into wiki_pages (path, section, title, blob_oid, commit_oid)
             values ('wiki/concepts/grant-test.md', 'concepts', 'Grant test', 'b1', 'c1')`,
        );
        await client.query(
          `update wiki_pages set title = 'Renamed' where path = 'wiki/concepts/grant-test.md'`,
        );
        const { rows } = await client.query<{ title: string }>(
          `select title from wiki_pages where path = 'wiki/concepts/grant-test.md'`,
        );
        if (rows[0]?.title !== 'Renamed')
          throw new Error('service_role could not read back its own page update');
        await client.query(`delete from wiki_pages where path = 'wiki/concepts/grant-test.md'`);

        await client.query(
          `insert into wiki_sync (id, commit_oid, synced_at) values (1, 'c1', now())
             on conflict (id) do update set commit_oid = excluded.commit_oid`,
        );
        await client.query(`update wiki_sync set commit_oid = 'c2' where id = 1`);
        const { rows: syncRows } = await client.query<{ commit_oid: string }>(
          `select commit_oid from wiki_sync where id = 1`,
        );
        if (syncRows[0]?.commit_oid !== 'c2')
          throw new Error('service_role could not write wiki_sync');
        await client.query(`delete from wiki_sync where id = 1`);
      });
      // PUBLIC holds EXECUTE on every new function, so service_role would pass on that alone. With
      // PUBLIC's revoked (rolled back after), only the migration's explicit grant can answer yes;
      // a throwaway role granted nothing is the control that shows the query can answer no.
      const wikiFunctions = [
        'append_wiki_sent_ideas(uuid, text[])',
        'append_wiki_sent_picks(uuid, text[], text[])',
        'append_further_reading_sent(uuid, text, text[])',
        'send_items_to_wiki(uuid[])',
        'search_wiki_pages(text, int)',
      ];
      await client.query('begin');
      try {
        for (const fn of wikiFunctions) {
          await client.query(`revoke execute on function ${fn} from public`);
        }
        await client.query('create role wiki_grant_control nologin');
        const { rows: functions } = await client.query<{
          fn: string;
          sr_exec: boolean;
          control_exec: boolean;
        }>(
          `select fn,
                  has_function_privilege('service_role', fn, 'EXECUTE') as sr_exec,
                  has_function_privilege('wiki_grant_control', fn, 'EXECUTE') as control_exec
             from unnest($1::text[]) as fn`,
          [wikiFunctions],
        );
        const denied = functions.filter((row) => !row.sr_exec).map((row) => row.fn);
        if (functions.length !== wikiFunctions.length || denied.length > 0)
          throw new Error(`service_role may not EXECUTE: ${denied.join(', ')}`);
        const leaked = functions.filter((row) => row.control_exec).map((row) => row.fn);
        if (leaked.length > 0)
          throw new Error(`a role granted nothing may still EXECUTE: ${leaked.join(', ')}`);
      } finally {
        await client.query('rollback');
      }

      // Seed real rows as the superuser (bypasses RLS), so the anon count below proves RLS
      // denial rather than just reading an empty table the authenticated block already emptied.
      await client.query(
        `insert into wiki_pages (path, section, title, blob_oid, commit_oid)
           values ('wiki/concepts/grant-test.md', 'concepts', 'Grant test', 'b1', 'c1')`,
      );
      await client.query(
        `insert into wiki_sync (id, commit_oid, synced_at) values (1, 'c1', now())
           on conflict (id) do update set commit_oid = excluded.commit_oid`,
      );
      try {
        await asRole(client, 'anon', async () => {
          for (const table of ['wiki_pages', 'wiki_sync']) {
            const { rows } = await client.query<{ n: string }>(
              `select count(*)::text as n from ${table}`,
            );
            if (rows[0]?.n !== '0') throw new Error(`anon can read ${table}`);
          }
        });
      } finally {
        await client.query(`delete from wiki_pages where path = 'wiki/concepts/grant-test.md'`);
        await client.query(`delete from wiki_sync where id = 1`);
      }
      return (
        'authenticated and service_role wrote, read and deleted both tables; service_role may ' +
        'EXECUTE all three wiki RPCs by its own grant, with PUBLIC revoked; anon saw neither table ' +
        'despite real rows existing'
      );
    },
  );

  const wikiPageChecksResult = await attempt(
    'wiki_pages refuses a section outside the four, a second sync row, and a path that ' +
      'disagrees with its section (ALF-261)',
    async () => {
      const expectRejection = async (label: string, sql: string): Promise<void> => {
        await client.query('savepoint wiki_check');
        try {
          await client.query(sql);
        } catch {
          await client.query('rollback to savepoint wiki_check');
          return;
        }
        await client.query('rollback to savepoint wiki_check');
        throw new Error(`${label} was accepted`);
      };
      await client.query('begin');
      try {
        await expectRejection(
          'a raw section',
          `insert into wiki_pages (path, section, title, blob_oid, commit_oid)
             values ('wiki/raw/x.md', 'raw', 'x', 'b', 'c')`,
        );
        await expectRejection(
          'a path outside its section',
          `insert into wiki_pages (path, section, title, blob_oid, commit_oid)
             values ('wiki/entities/x.md', 'concepts', 'x', 'b', 'c')`,
        );
        await expectRejection('a second wiki_sync row', `insert into wiki_sync (id) values (2)`);
      } finally {
        await client.query('rollback');
      }
      return 'all three rejected';
    },
  );

  const wikiDispatchCheckResult = await attempt(
    'items_dispatched_needs_folder lets a knowledge row dispatch with no folder, and still ' +
      'refuses a task (ALF-261)',
    async () => {
      const { rows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('An idea', 'knowledge') returning id`,
      );
      const knowledge = rows[0]?.id;
      if (knowledge === undefined) throw new Error('insert returned no id');
      await client.query(`update items set dispatched_at = now() where id = $1`, [knowledge]);
      const { rows: taskRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('A chore', 'task') returning id`,
      );
      const task = taskRows[0]?.id;
      if (task === undefined) throw new Error('insert returned no id');
      let refused = false;
      try {
        await client.query(`update items set dispatched_at = now() where id = $1`, [task]);
      } catch {
        refused = true;
      }
      if (!refused) throw new Error('a folderless task was dispatched');
      await client.query(`delete from items where id in ($1, $2)`, [knowledge, task]);
      return 'knowledge dispatched without a folder; the task was refused';
    },
  );

  const wikiSendItemsResult = await attempt(
    'send_items_to_wiki refuses a non-knowledge row, a knowledge parent with subtasks, an ' +
      'already-dispatched row and a bad batch, and consumes a valid batch all at once (ALF-261)',
    async () => {
      const insert = async (
        title: string,
        type: string,
        extra: Record<string, string | null> = {},
      ): Promise<string> => {
        const columns = ['title', 'item_type', ...Object.keys(extra)];
        const values = [title, type, ...Object.values(extra)];
        const { rows } = await client.query<{ id: string }>(
          `insert into items (${columns.join(', ')})
             values (${columns.map((_, index) => `$${String(index + 1)}`).join(', ')})
             returning id`,
          values,
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('insert returned no id');
        return id;
      };
      const expectRefusal = async (label: string, ids: string[]): Promise<void> => {
        let refused = false;
        try {
          await asRole(client, 'authenticated', () =>
            client.query(`select send_items_to_wiki($1::uuid[])`, [ids]),
          );
        } catch {
          refused = true;
        }
        if (!refused) throw new Error(`${label} was accepted`);
      };

      const task = await insert('A chore', 'task');
      const parent = await insert('A parent idea', 'knowledge');
      // A knowledge row itself can never carry parent_id (items_task_only_fields forbids it for
      // any item_type but task/code), so "a knowledge row that is a child" cannot exist as a
      // seedable state — only a task or code child can hang off a knowledge parent, and
      // enforce_subtask_shape (0019) only restricts family-mixing for `code`, so a task child
      // nests under a knowledge parent with no retyping dance needed. It exists here purely to
      // give `parent` a subtask for the next case.
      const child = await insert('A child idea', 'task', { parent_id: parent });
      const one = await insert('One idea', 'knowledge');
      const two = await insert('Two idea', 'knowledge');
      const dispatched = await insert('Already sent', 'knowledge');
      await client.query(`update items set dispatched_at = now() where id = $1`, [dispatched]);

      try {
        await expectRefusal('a task', [task]);
        await expectRefusal('a knowledge parent with subtasks', [parent]);
        await expectRefusal('an already-dispatched knowledge row', [dispatched]);
        await expectRefusal('a batch with one bad id', [one, task]);
        // Refused batches change nothing.
        const { rows: stillThere } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id in ($1, $2, $3, $4, $5, $6)`,
          [task, parent, child, one, two, dispatched],
        );
        if (stillThere[0]?.n !== '6') throw new Error('a refused batch removed rows');

        const { rows: countRows } = await asRole(client, 'authenticated', () =>
          client.query<{ n: number }>(`select send_items_to_wiki($1::uuid[]) as n`, [[one, two]]),
        );
        if (countRows[0]?.n !== 2)
          throw new Error(`expected 2 consumed, got ${String(countRows[0]?.n)}`);
        const { rows: gone } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id in ($1, $2)`,
          [one, two],
        );
        if (gone[0]?.n !== '0') throw new Error('consumed rows were not deleted');

        await expectRefusal('an already-consumed id', [one]);
        return 'four refusals, one batch consumed and deleted';
      } finally {
        // Every seeded row, even the ones a failed expectation left behind — `parent`'s delete
        // cascades `child` (parent_id references items on delete cascade), and re-deleting an
        // id the valid batch already consumed is a harmless no-op.
        await client.query(`delete from items where id in ($1, $2, $3, $4, $5, $6)`, [
          task,
          parent,
          child,
          one,
          two,
          dispatched,
        ]);
      }
    },
  );

  const wikiSendLogsCorrectionResult = await attempt(
    'send_items_to_wiki stamps dispatched_at first, so a knowledge override of the classifier ' +
      "logs a correction that outlives the row's delete (ALF-261)",
    async () => {
      const { rows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('Forgetting is the signal', 'unclassified')
           returning id`,
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('insert returned no id');
      // The classifier's verdict: it said task.
      await client.query(
        `update items set item_type = 'task', classified_at = now(),
                          classified_provider = 'anthropic', classified_model = 'claude-haiku-4-5',
                          classified_prompt_version = 3, classified_guess = '{"item_type":"task"}'
           where id = $1`,
        [id],
      );
      // The owner said knowledge, then dispatched it to the wiki.
      await client.query(`update items set item_type = 'knowledge' where id = $1`, [id]);
      await asRole(client, 'authenticated', () =>
        client.query(`select send_items_to_wiki($1::uuid[])`, [[id]]),
      );
      const { rows: corrections } = await client.query<{
        item_id: string | null;
        field: string;
        direction: string;
        guessed_value: string | null;
        chosen_value: string | null;
        captured_text: string;
      }>(
        `select item_id, field, direction, guessed_value, chosen_value, captured_text
           from classification_corrections where captured_text = 'Forgetting is the signal'`,
      );
      const correction = corrections[0];
      if (correction === undefined) throw new Error('no correction was logged');
      if (correction.item_id !== null) throw new Error('the correction still references the row');
      if (
        correction.field !== 'item_type' ||
        correction.direction !== 'changed' ||
        correction.guessed_value !== 'task' ||
        correction.chosen_value !== 'knowledge'
      ) {
        throw new Error(`unexpected correction ${JSON.stringify(correction)}`);
      }
      await client.query(`delete from classification_corrections where captured_text = $1`, [
        'Forgetting is the signal',
      ]);
      return 'task → knowledge logged as changed, with item_id null after the delete';
    },
  );

  const wikiAppendIdeasResult = await attempt(
    'append_wiki_sent_ideas adds only the strings not already sent, once each, in first-' +
      'occurrence order (ALF-261)',
    async () => {
      const { rows: pubRows } = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('append-test@example.com', 'Append Test', 'owner') returning id`,
      );
      const publication = pubRows[0]?.id;
      if (publication === undefined) throw new Error('could not seed a publication');
      const { rows: postRows } = await client.query<{ id: string }>(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'append-test-msg', 'Append Test Post', now()) returning id`,
        [publication],
      );
      const post = postRows[0]?.id;
      if (post === undefined) throw new Error('could not seed a post');

      const sent = async (ideas: string[]): Promise<string[]> => {
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<{ wiki_sent_ideas: string[] }>(
            `select wiki_sent_ideas from append_wiki_sent_ideas($1, $2::text[])`,
            [post, ideas],
          ),
        );
        return rows[0]?.wiki_sent_ideas ?? [];
      };

      // Deliberately NOT alphabetical order — 'zeta' before 'alpha' — so this only passes because
      // the append preserves first-occurrence order (unnest ... with ordinality, `order by
      // min(ordinality)`); a plain `select distinct` giving back alphabetical order would fail it.
      const first = await sent(['zeta', 'alpha']);
      if (first.join('|') !== 'zeta|alpha') throw new Error(`first append gave ${first.join('|')}`);
      const second = await sent(['alpha', 'mu', 'mu']);
      if (second.join('|') !== 'zeta|alpha|mu')
        throw new Error(`second append gave ${second.join('|')}`);
      const third = await sent(['zeta']);
      if (third.join('|') !== 'zeta|alpha|mu')
        throw new Error(`re-sending an idea changed the array: ${third.join('|')}`);

      await client.query(`delete from reader_posts where id = $1`, [post]);
      await client.query(`delete from reader_publications where id = $1`, [publication]);
      return 'zeta|alpha → zeta|alpha|mu → unchanged';
    },
  );

  const wikiAppendPicksResult = await attempt(
    'append_wiki_sent_picks appends ideas and evidence in one call, each list deduplicated ' +
      'against its own column only, in first-occurrence order (ALF-271)',
    async () => {
      const { rows: pubRows } = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('append-picks@example.com', 'Append Picks', 'owner') returning id`,
      );
      const publication = pubRows[0]?.id;
      if (publication === undefined) throw new Error('could not seed a publication');
      const { rows: postRows } = await client.query<{ id: string }>(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'append-picks-msg', 'Append Picks Post', now()) returning id`,
        [publication],
      );
      const post = postRows[0]?.id;
      if (post === undefined) throw new Error('could not seed a post');

      // As `authenticated`, so a missing grant to the owner's role fails here too.
      const sent = async (ideas: string[], evidence: string[]): Promise<string> => {
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<{ wiki_sent_ideas: string[]; wiki_sent_evidence: string[] }>(
            `select wiki_sent_ideas, wiki_sent_evidence
               from append_wiki_sent_picks($1, $2::text[], $3::text[])`,
            [post, ideas, evidence],
          ),
        );
        const row = rows[0];
        if (row === undefined) throw new Error('the append returned no row');
        return `${row.wiki_sent_ideas.join('|')} / ${row.wiki_sent_evidence.join('|')}`;
      };

      // Both lists in one call, NOT in alphabetical order, with a duplicate in each.
      const first = await sent(['zeta', 'alpha', 'zeta'], ['omega', 'beta', 'beta']);
      if (first !== 'zeta|alpha / omega|beta') throw new Error(`first append gave ${first}`);
      // The same text in the other section is a different bullet: `alpha` is an idea already, so
      // it still lands in evidence, and `omega` is evidence already, so it still lands in ideas.
      const second = await sent(['omega', 'alpha'], ['alpha', 'beta']);
      if (second !== 'zeta|alpha|omega / omega|beta|alpha')
        throw new Error(`second append gave ${second}`);
      // An empty array leaves its column exactly as it was.
      const third = await sent([], ['gamma']);
      if (third !== 'zeta|alpha|omega / omega|beta|alpha|gamma')
        throw new Error(`an evidence-only append gave ${third}`);
      const fourth = await sent(['mu'], []);
      if (fourth !== 'zeta|alpha|omega|mu / omega|beta|alpha|gamma')
        throw new Error(`an ideas-only append gave ${fourth}`);

      await client.query(`delete from reader_posts where id = $1`, [post]);
      await client.query(`delete from reader_publications where id = $1`, [publication]);
      return 'zeta|alpha / omega|beta → cross-section text kept apart → empty lists untouched';
    },
  );

  const furtherReadingSentResult = await attempt(
    'append_further_reading_sent appends to the chosen destination only, deduplicated, in ' +
      'first-occurrence order, and refuses an unknown destination (ALF-289)',
    async () => {
      const { rows: pubRows } = await client.query<{ id: string }>(
        `insert into reader_publications (handle, name, source)
           values ('append-further@example.com', 'Append Further', 'owner') returning id`,
      );
      const publication = pubRows[0]?.id;
      if (publication === undefined) throw new Error('could not seed a publication');
      const { rows: postRows } = await client.query<{ id: string }>(
        `insert into reader_posts (publication_id, account_key, gmail_message_id, title, received_at)
           values ($1, 'gmail-personal', 'append-further-msg', 'Append Further Post', now())
           returning id`,
        [publication],
      );
      const post = postRows[0]?.id;
      if (post === undefined) throw new Error('could not seed a post');

      // As `authenticated`, so a missing grant to the owner's role fails here too.
      const sent = async (destination: string, urls: string[]): Promise<string> => {
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<{ further_sent_reader: string[]; further_sent_instapaper: string[] }>(
            `select further_sent_reader, further_sent_instapaper
               from append_further_reading_sent($1, $2, $3::text[])`,
            [post, destination, urls],
          ),
        );
        const row = rows[0];
        if (row === undefined) throw new Error('the append returned no row');
        return `${row.further_sent_reader.join('|')} / ${row.further_sent_instapaper.join('|')}`;
      };

      // NOT alphabetical, with a duplicate, so only first-occurrence order passes.
      const first = await sent('reader', [
        'https://z.example',
        'https://a.example',
        'https://z.example',
      ]);
      if (first !== 'https://z.example|https://a.example / ')
        throw new Error(`first append gave ${first}`);
      // The other destination is its own list: a URL sent to the Reader still lands there.
      const second = await sent('instapaper', ['https://a.example', 'https://m.example']);
      if (second !== 'https://z.example|https://a.example / https://a.example|https://m.example')
        throw new Error(`second append gave ${second}`);
      const third = await sent('reader', ['https://a.example']);
      if (third !== second) throw new Error(`re-sending a URL changed the arrays: ${third}`);

      // Autocommit: the refused call's statement fails alone and leaves nothing to roll back.
      let refused = false;
      try {
        await sent('wiki', ['https://q.example']);
      } catch {
        refused = true;
      }
      if (!refused) throw new Error('an unknown destination was accepted');

      await client.query(`delete from reader_posts where id = $1`, [post]);
      await client.query(`delete from reader_publications where id = $1`, [publication]);
      return 'reader z|a → instapaper a|m kept apart → re-send unchanged → "wiki" refused';
    },
  );

  const wikiSearchResult = await attempt(
    'search_wiki_pages ranks a title hit above a body hit and marks matched words with chr(2)/' +
      'chr(3) (ALF-261)',
    async () => {
      // The body-hit page's path (`a-brain-rules.md`) is deliberately chosen to sort BEFORE the
      // title-hit page's path (`forgetting-curve.md`) in plain path order — both live under
      // `concepts` — so the assertion below only passes because `rank desc` actually runs before
      // the `p.path` tie-break; dropping the `setweight`/`rank desc` entirely would leave path
      // order in charge and put the body hit first instead.
      await client.query(
        `insert into wiki_pages (path, section, title, summary, body, blob_oid, commit_oid) values
           ('wiki/concepts/forgetting-curve.md', 'concepts', 'Forgetting curve',
            'Decay of recall over time.', 'Spaced review flattens the decay.', 'b1', 'c1'),
           ('wiki/concepts/a-brain-rules.md', 'concepts', 'Brain Rules',
            'Twelve principles.',
            'Medina argues that forgetting is the brain pruning what it was never asked to retrieve.',
            'b2', 'c1'),
           ('wiki/entities/ebbinghaus.md', 'entities', 'Ebbinghaus', 'A psychologist.',
            'Nothing about memory decay here.', 'b3', 'c1')`,
      );
      const { rows } = await asRole(client, 'authenticated', () =>
        client.query<{ path: string; snippet: string; rank: number }>(
          `select path, snippet, rank from search_wiki_pages('forgetting')`,
        ),
      );
      const paths = rows.map((row) => row.path);
      if (paths.join('|') !== 'wiki/concepts/forgetting-curve.md|wiki/concepts/a-brain-rules.md') {
        throw new Error(`unexpected order ${paths.join('|')}`);
      }
      const bodyHit = rows[1];
      if (!bodyHit?.snippet.includes('\u0002forgetting\u0003')) {
        throw new Error(`snippet lacks the delimiters: ${JSON.stringify(bodyHit?.snippet)}`);
      }
      if (bodyHit.snippet.includes('<') || bodyHit.snippet.includes('>')) {
        throw new Error('snippet carries HTML');
      }
      await client.query(`delete from wiki_pages where commit_oid = 'c1'`);
      return `title hit first; snippet ${JSON.stringify(bodyHit.snippet)}`;
    },
  );

  // ── Research: questions dispatched to a Claude Code Routine, answered in the Reader (ALF-298) ──

  const researchEnumResult = await attempt(
    "item_type has a 'research' value, and a research row dispatches with no folder while a " +
      'task still cannot (ALF-298)',
    async () => {
      const { rows: enumRows } = await client.query<{ has: boolean }>(
        `select 'research' = any(enum_range(null::item_type)::text[]) as has`,
      );
      if (enumRows[0]?.has !== true) throw new Error("item_type has no 'research' value");
      const { rows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ('A question', 'research') returning id`,
      );
      const research = rows[0]?.id;
      if (research === undefined) throw new Error('insert returned no id');
      try {
        await client.query(`update items set dispatched_at = now() where id = $1`, [research]);
        const { rows: taskRows } = await client.query<{ id: string }>(
          `insert into items (title, item_type) values ('A chore', 'task') returning id`,
        );
        const task = taskRows[0]?.id;
        if (task === undefined) throw new Error('insert returned no id');
        let refused = false;
        try {
          await client.query(`update items set dispatched_at = now() where id = $1`, [task]);
        } catch {
          refused = true;
        } finally {
          await client.query(`delete from items where id = $1`, [task]);
        }
        if (!refused) throw new Error('a folderless task was dispatched');
      } finally {
        await client.query(`delete from items where id = $1`, [research]);
      }
      return 'research dispatched without a folder; the task was refused';
    },
  );

  const factoryStateOrderResult = await attempt(
    'code_factory_state sorts in board lane order, in_agent_review sitting just before ' +
      'ready_for_review (ALF-300)',
    async () => {
      const { rows } = await client.query<{ states: string }>(
        `select array_to_string(enum_range(null::code_factory_state), ',') as states`,
      );
      const states = rows[0]?.states;
      const expected =
        'needs_refinement,in_refinement,ready_for_dev,in_development,in_agent_review,' +
        'ready_for_review,done,blocked,abandoned';
      if (states !== expected) throw new Error(`enum order is ${String(states)}`);
      return expected;
    },
  );

  const researchSendItemsResult = await attempt(
    'send_items_to_research refuses a non-research row, a research parent with subtasks, an ' +
      'already-dispatched row and a mixed batch, and consumes a valid batch into queued posts ' +
      'carrying the brief (ALF-298)',
    async () => {
      const insert = async (
        title: string,
        type: string,
        extra: Record<string, string | null> = {},
      ): Promise<string> => {
        const columns = ['title', 'item_type', ...Object.keys(extra)];
        const values = [title, type, ...Object.values(extra)];
        const { rows } = await client.query<{ id: string }>(
          `insert into items (${columns.join(', ')})
             values (${columns.map((_, index) => `$${String(index + 1)}`).join(', ')})
             returning id`,
          values,
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('insert returned no id');
        return id;
      };
      const expectRefusal = async (label: string, ids: string[]): Promise<void> => {
        let refused = false;
        try {
          await asRole(client, 'authenticated', () =>
            client.query(`select * from send_items_to_research($1::uuid[])`, [ids]),
          );
        } catch {
          refused = true;
        }
        if (!refused) throw new Error(`${label} was accepted`);
      };

      const task = await insert('A chore', 'task');
      const knowledge = await insert('An idea', 'knowledge');
      const parent = await insert('A research parent', 'research');
      // Like knowledge, a research row can never itself be a child (items_task_only_fields), but
      // a task can hang off one — the only way to give `parent` a subtask for the case below.
      const child = await insert('A child chore', 'task', { parent_id: parent });
      const withNotes = await insert('Is a heat pump worth it?', 'research', {
        notes: '  Compare against the gas furnace.  ',
      });
      const bare = await insert('What is the evidence on creatine?', 'research', {
        notes: ' '.repeat(3),
      });
      const dispatched = await insert('Already sent', 'research');
      await client.query(`update items set dispatched_at = now() where id = $1`, [dispatched]);
      const seeded = [task, knowledge, parent, child, withNotes, bare, dispatched];

      try {
        await expectRefusal('a task', [task]);
        await expectRefusal('a knowledge row', [knowledge]);
        await expectRefusal('a research parent with subtasks', [parent]);
        await expectRefusal('an already-dispatched research row', [dispatched]);
        await expectRefusal('a batch with one bad id', [withNotes, task]);
        const { rows: stillThere } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id = any($1::uuid[])`,
          [seeded],
        );
        if (stillThere[0]?.n !== String(seeded.length)) {
          throw new Error('a refused batch removed rows');
        }
        const { rows: noPosts } = await client.query<{ n: string }>(
          `select count(*)::text as n from reader_posts where source = 'research'`,
        );
        if (noPosts[0]?.n !== '0') throw new Error('a refused batch inserted posts');

        const { rows: posts } = await asRole(client, 'authenticated', () =>
          client.query<{
            title: string;
            source: string;
            research_brief: string | null;
            research_state: string | null;
            research_attempts: number;
            summary_state: string;
            word_count: number;
            text: string | null;
          }>(
            `select title, source, research_brief, research_state, research_attempts,
                    summary_state, word_count, text
               from send_items_to_research($1::uuid[]) order by title`,
            [[withNotes, bare]],
          ),
        );
        if (posts.length !== 2) throw new Error(`expected 2 posts, got ${String(posts.length)}`);
        const [heatPump, creatine] = posts;
        if (
          heatPump?.research_brief !==
          'Is a heat pump worth it?\n\nCompare against the gas furnace.'
        ) {
          throw new Error(`unexpected brief ${JSON.stringify(heatPump?.research_brief)}`);
        }
        if (creatine?.research_brief !== 'What is the evidence on creatine?') {
          throw new Error(`blank notes leaked into ${JSON.stringify(creatine?.research_brief)}`);
        }
        for (const post of posts) {
          if (
            post.source !== 'research' ||
            post.research_state !== 'queued' ||
            post.research_attempts !== 0 ||
            post.summary_state !== 'pending' ||
            post.word_count !== 0 ||
            post.text !== null
          ) {
            throw new Error(`unexpected post ${JSON.stringify(post)}`);
          }
        }
        const { rows: gone } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id in ($1, $2)`,
          [withNotes, bare],
        );
        if (gone[0]?.n !== '0') throw new Error('consumed rows were not deleted');

        await expectRefusal('an already-consumed id', [withNotes]);
        return 'five refusals changed nothing; one batch became two queued posts and was deleted';
      } finally {
        await client.query(`delete from reader_posts where source = 'research'`);
        await client.query(`delete from items where id = any($1::uuid[])`, [seeded]);
      }
    },
  );

  const researchSendLogsCorrectionResult = await attempt(
    'send_items_to_research stamps dispatched_at first, so a research override of the ' +
      "classifier logs a correction that outlives the row's delete (ALF-298)",
    async () => {
      const captured = 'Should we refinance at 5.5 percent?';
      const { rows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ($1, 'unclassified') returning id`,
        [captured],
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('insert returned no id');
      try {
        await client.query(
          `update items set item_type = 'task', classified_at = now(),
                            classified_provider = 'anthropic', classified_model = 'claude-haiku-4-5',
                            classified_prompt_version = 4, classified_guess = '{"item_type":"task"}'
             where id = $1`,
          [id],
        );
        await client.query(`update items set item_type = 'research' where id = $1`, [id]);
        await asRole(client, 'authenticated', () =>
          client.query(`select * from send_items_to_research($1::uuid[])`, [[id]]),
        );
        const { rows: corrections } = await client.query<{
          item_id: string | null;
          field: string;
          direction: string;
          guessed_value: string | null;
          chosen_value: string | null;
        }>(
          `select item_id, field, direction, guessed_value, chosen_value
             from classification_corrections where captured_text = $1`,
          [captured],
        );
        const correction = corrections[0];
        if (correction === undefined) throw new Error('no correction was logged');
        if (correction.item_id !== null) throw new Error('the correction still references the row');
        if (
          correction.field !== 'item_type' ||
          correction.direction !== 'changed' ||
          correction.guessed_value !== 'task' ||
          correction.chosen_value !== 'research'
        ) {
          throw new Error(`unexpected correction ${JSON.stringify(correction)}`);
        }
        return 'task → research logged as changed, with item_id null after the delete';
      } finally {
        await client.query(`delete from classification_corrections where captured_text = $1`, [
          captured,
        ]);
        await client.query(`delete from reader_posts where source = 'research'`);
        await client.query(`delete from items where id = $1`, [id]);
      }
    },
  );

  const researchShapeResult = await attempt(
    'reader_posts refuses a research post without its brief or state, a done one without its ' +
      'delivery stamp, one carrying mail identity, research state on another source, an unknown ' +
      'state and a negative attempt count — and takes the well-formed rows (ALF-298)',
    async () => {
      const shape = 'reader_posts_research_shape';
      const refusals: [string, string, string, string[]][] = [
        [
          'a research post with no brief',
          `source, research_state`,
          `'research', 'queued'`,
          [shape],
        ],
        ['a research post with no state', `source, research_brief`, `'research', 'Q'`, [shape]],
        [
          'a done research post with no delivery stamp',
          `source, research_brief, research_state`,
          `'research', 'Q', 'done'`,
          [shape],
        ],
        [
          'a research post carrying an account',
          `source, research_brief, research_state, account_key`,
          `'research', 'Q', 'queued', 'gmail-personal'`,
          ['reader_posts_source_identity'],
        ],
        [
          'a research post carrying a Gmail message id',
          `source, research_brief, research_state, gmail_message_id`,
          `'research', 'Q', 'queued', 'research-msg'`,
          ['reader_posts_source_identity'],
        ],
        [
          'an article carrying a research state',
          `source, instapaper_bookmark_id, research_state, research_brief`,
          `'instapaper', 930001, 'queued', 'Q'`,
          [shape],
        ],
        [
          'an unknown research state',
          `source, research_brief, research_state`,
          `'research', 'Q', 'lost'`,
          // Both CHECKs refuse it; Postgres names whichever it evaluated first.
          ['reader_posts_research_state_valid', shape],
        ],
        [
          'a negative attempt count',
          `source, research_brief, research_state, research_attempts`,
          `'research', 'Q', 'queued', -1`,
          ['reader_posts_research_attempts_not_negative'],
        ],
      ];
      try {
        for (const [label, columns, values, expected] of refusals) {
          const refusal = await readerInsertRefusal(columns, values, []);
          if (!expected.includes(refusal)) {
            throw new Error(
              `${label} was ${refusal === ACCEPTED ? 'accepted' : `refused by ${refusal}`}`,
            );
          }
        }
        const accepted: [string, string, string][] = [
          [
            'a queued research post',
            `source, research_brief, research_state`,
            `'research', 'Q', 'queued'`,
          ],
          [
            // The ninety-day sweep leaves a done report exactly like this: no body, still done.
            'a done research post whose body was swept',
            `source, research_brief, research_state, research_delivered_at, text`,
            `'research', 'Q', 'done', now(), null`,
          ],
        ];
        for (const [label, columns, values] of accepted) {
          const refusal = await readerInsertRefusal(columns, values, []);
          if (refusal !== ACCEPTED) throw new Error(`${label} was refused by ${refusal}`);
        }
      } finally {
        // The article row is refused above; the bookmark id only matters if it wasn't.
        await client.query(
          `delete from reader_posts where source = 'research' or instapaper_bookmark_id = 930001`,
        );
      }
      return 'eight malformed rows refused by the named CHECK; two well-formed rows accepted';
    },
  );

  const researchSweepResult = await attempt(
    "reader_sweep_text sweeps a ninety-day-old research report's body like any post's and " +
      'leaves its brief, state, session link and summary (ALF-298)',
    async () => {
      const { rows } = await client.query<{ id: string }>(
        `insert into reader_posts (source, title, research_brief, research_state,
                                    research_delivered_at, research_session_url, received_at,
                                    text, html, word_count, summary_state, headline, gist,
                                    overview, summarized_at)
           values ('research', 'Old question', 'Old question', 'done',
                   now() - interval '91 days', 'https://claude.ai/code/session_x',
                   now() - interval '91 days', '# Report', '<h1>Report</h1>', 1, 'done',
                   'A headline', 'A gist', '{}'::jsonb, now())
           returning id`,
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('insert returned no id');
      try {
        await client.query(`select reader_sweep_text(90, 5000)`);
        const { rows: after } = await client.query<{
          text: string | null;
          html: string | null;
          stamped: boolean;
          research_brief: string | null;
          research_state: string | null;
          research_session_url: string | null;
          gist: string | null;
        }>(
          `select text, html, text_swept_at is not null as stamped, research_brief,
                  research_state, research_session_url, gist
             from reader_posts where id = $1`,
          [id],
        );
        const post = after[0];
        if (post === undefined) throw new Error('the swept post is gone');
        if (post.text !== null || post.html !== null || !post.stamped) {
          throw new Error('the report body was not swept');
        }
        if (
          post.research_brief !== 'Old question' ||
          post.research_state !== 'done' ||
          post.research_session_url !== 'https://claude.ai/code/session_x' ||
          post.gist !== 'A gist'
        ) {
          throw new Error(`the sweep took more than the body: ${JSON.stringify(post)}`);
        }
      } finally {
        await client.query(`delete from reader_posts where id = $1`, [id]);
      }
      return 'text and html swept; brief, state, session link and gist kept';
    },
  );

  const researchGrantsResult = await attempt(
    'send_items_to_research is executable by service_role and authenticated through its own ' +
      'grant, not only PUBLIC (ALF-298)',
    async () => {
      const fn = 'send_items_to_research(uuid[])';
      await client.query('begin');
      try {
        await client.query(`revoke execute on function ${fn} from public`);
        await client.query('create role research_grant_control nologin');
        const { rows } = await client.query<{
          sr_exec: boolean;
          auth_exec: boolean;
          control_exec: boolean;
        }>(
          `select has_function_privilege('service_role', $1, 'EXECUTE') as sr_exec,
                  has_function_privilege('authenticated', $1, 'EXECUTE') as auth_exec,
                  has_function_privilege('research_grant_control', $1, 'EXECUTE') as control_exec`,
          [fn],
        );
        const row = rows[0];
        if (row?.sr_exec !== true || !row.auth_exec) {
          throw new Error(`missing grant: ${JSON.stringify(row)}`);
        }
        if (row.control_exec) throw new Error('the control role could execute — check is vacuous');
      } finally {
        await client.query('rollback');
      }
      return 'service_role and authenticated granted; an ungranted role refused';
    },
  );

  // ── Articles: links dispatched to Instapaper's "To Reader" folder (ALF-346) ──

  const articleEnumResult = await attempt(
    "item_type has an 'article' value, and an article row dispatches with no folder while a " +
      'task still cannot (ALF-346)',
    async () => {
      const { rows: enumRows } = await client.query<{ has: boolean }>(
        `select 'article' = any(enum_range(null::item_type)::text[]) as has`,
      );
      if (enumRows[0]?.has !== true) throw new Error("item_type has no 'article' value");
      const { rows } = await client.query<{ id: string; item_type: string }>(
        `insert into items (title, item_type)
           values ('https://example.org/a', 'article'), ('A chore', 'task')
           returning id, item_type`,
      );
      const article = rows.find((row) => row.item_type === 'article')?.id;
      const task = rows.find((row) => row.item_type === 'task')?.id;
      try {
        await client.query(`update items set dispatched_at = now() where id = $1`, [article]);
        let refused = false;
        try {
          await client.query(`update items set dispatched_at = now() where id = $1`, [task]);
        } catch {
          refused = true;
        }
        if (!refused) throw new Error('a folderless task was dispatched');
      } finally {
        await client.query(`delete from items where id = any($1::uuid[])`, [[article, task]]);
      }
      return 'article dispatched without a folder; the task was refused';
    },
  );

  const articleConsumeResult = await attempt(
    'consume_article_items refuses a non-article row, an article parent with subtasks, an ' +
      'already-dispatched row and a mixed batch, and deletes a valid batch, returning its count ' +
      '(ALF-346)',
    async () => {
      const insert = async (title: string, type: string, parentId?: string): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into items (title, item_type, parent_id) values ($1, $2, $3) returning id`,
          [title, type, parentId],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('insert returned no id');
        return id;
      };
      const consume = (ids: string[]): Promise<number | undefined> =>
        asRole(client, 'authenticated', async () => {
          const { rows } = await client.query<{ n: number }>(
            `select consume_article_items($1::uuid[]) as n`,
            [ids],
          );
          return rows[0]?.n;
        });
      const expectRefusal = async (label: string, ids: string[]): Promise<void> => {
        let refused = false;
        try {
          await consume(ids);
        } catch {
          refused = true;
        }
        if (!refused) throw new Error(`${label} was accepted`);
      };

      const task = await insert('A chore', 'task');
      const parent = await insert('https://example.org/parent', 'article');
      const child = await insert('A child chore', 'task', parent);
      const first = await insert('https://example.org/1', 'article');
      const second = await insert('https://example.org/2', 'article');
      const dispatched = await insert('https://example.org/sent', 'article');
      await client.query(`update items set dispatched_at = now() where id = $1`, [dispatched]);
      const seeded = [task, parent, child, first, second, dispatched];

      try {
        await expectRefusal('a task', [task]);
        await expectRefusal('an article parent with subtasks', [parent]);
        await expectRefusal('an already-dispatched article', [dispatched]);
        await expectRefusal('a batch with one bad id', [first, task]);
        const { rows: stillThere } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id = any($1::uuid[]) and
             (dispatched_at is null or id = $2)`,
          [seeded, dispatched],
        );
        if (stillThere[0]?.n !== String(seeded.length)) {
          throw new Error('a refused batch changed rows');
        }

        const count = await consume([first, second]);
        if (count !== 2) throw new Error(`expected a count of 2, got ${String(count)}`);
        const { rows: gone } = await client.query<{ n: string }>(
          `select count(*)::text as n from items where id in ($1, $2)`,
          [first, second],
        );
        if (gone[0]?.n !== '0') throw new Error('consumed rows were not deleted');
        await expectRefusal('an already-consumed id', [first]);
        return 'four refusals changed nothing; one batch of two was deleted';
      } finally {
        await client.query(`delete from items where id = any($1::uuid[])`, [seeded]);
      }
    },
  );

  const articleConsumeLogsCorrectionResult = await attempt(
    'consume_article_items stamps dispatched_at first, so an article override of the ' +
      "classifier logs one item_type correction that outlives the row's delete (ALF-346)",
    async () => {
      const captured = 'Sam says read this https://example.org/zoning';
      const { rows } = await client.query<{ id: string }>(
        `insert into items (title, item_type) values ($1, 'unclassified') returning id`,
        [captured],
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('insert returned no id');
      try {
        await client.query(
          `update items set item_type = 'task', classified_at = now(),
                            classified_provider = 'anthropic', classified_model = 'claude-haiku-4-5',
                            classified_prompt_version = 6, classified_guess = '{"item_type":"task"}'
             where id = $1`,
          [id],
        );
        await client.query(`update items set item_type = 'article' where id = $1`, [id]);
        await asRole(client, 'authenticated', () =>
          client.query(`select consume_article_items($1::uuid[])`, [[id]]),
        );
        const { rows: corrections } = await client.query<{
          item_id: string | null;
          field: string;
          guessed_value: string | null;
          chosen_value: string | null;
        }>(
          `select item_id, field, guessed_value, chosen_value
             from classification_corrections where captured_text = $1`,
          [captured],
        );
        const correction = corrections[0];
        if (
          corrections.length !== 1 ||
          correction?.item_id !== null ||
          correction.field !== 'item_type' ||
          correction.guessed_value !== 'task' ||
          correction.chosen_value !== 'article'
        ) {
          throw new Error(`unexpected corrections ${JSON.stringify(corrections)}`);
        }
        return 'task → article logged once, with item_id null after the delete';
      } finally {
        await client.query(`delete from classification_corrections where captured_text = $1`, [
          captured,
        ]);
        await client.query(`delete from items where id = $1`, [id]);
      }
    },
  );

  const articleGrantsResult = await attempt(
    'consume_article_items is executable by service_role and authenticated through its own ' +
      'grant, not only PUBLIC (ALF-346)',
    async () => {
      const fn = 'consume_article_items(uuid[])';
      await client.query('begin');
      try {
        await client.query(`revoke execute on function ${fn} from public`);
        await client.query('create role article_grant_control nologin');
        const { rows } = await client.query<{
          sr_exec: boolean;
          auth_exec: boolean;
          control_exec: boolean;
        }>(
          `select has_function_privilege('service_role', $1, 'EXECUTE') as sr_exec,
                  has_function_privilege('authenticated', $1, 'EXECUTE') as auth_exec,
                  has_function_privilege('article_grant_control', $1, 'EXECUTE') as control_exec`,
          [fn],
        );
        const row = rows[0];
        if (row?.sr_exec !== true || !row.auth_exec) {
          throw new Error(`missing grant: ${JSON.stringify(row)}`);
        }
        if (row.control_exec) throw new Error('the control role could execute — check is vacuous');
      } finally {
        await client.query('rollback');
      }
      return 'service_role and authenticated granted; an ungranted role refused';
    },
  );

  const codeSessionsGrantsResult = await attempt(
    'upsert_code_sessions is security invoker and executable by all three API roles, and anon ' +
      'reads no ledger rows (ALF-309)',
    async () => {
      const { rows } = await client.query<{
        secdef: boolean;
        anon_exec: boolean;
        auth_exec: boolean;
        sr_exec: boolean;
      }>(
        `select p.prosecdef as secdef,
                has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'upsert_code_sessions'`,
      );
      const fn = rows[0];
      if (rows.length !== 1 || !fn)
        throw new Error(`expected one upsert_code_sessions, found ${String(rows.length)}`);
      if (fn.secdef) throw new Error('the function is security definer, not invoker');
      if (!fn.anon_exec || !fn.auth_exec || !fn.sr_exec)
        throw new Error(
          `EXECUTE missing: anon=${String(fn.anon_exec)} authenticated=${String(fn.auth_exec)} service_role=${String(fn.sr_exec)}`,
        );

      // The owner's session writes through the same RPC the keyed route uses.
      await asRole(client, 'authenticated', () =>
        client.query(`select * from upsert_code_sessions($1::jsonb)`, [
          JSON.stringify([{ session_id: 'session_grant_probe', repo: 'ac3charland/alfred' }]),
        ]),
      );
      const anonRows = await asRole(client, 'anon', () =>
        client.query(`select session_id from code_sessions`),
      );
      if (anonRows.rows.length > 0) throw new Error('anon can read ledger rows');
      await client.query(`delete from code_sessions where session_id = 'session_grant_probe'`);
      return 'security invoker, EXECUTE granted to all three roles; anon sees no rows';
    },
  );

  const codeSessionsRecordedWinsResult = await attempt(
    'upsert_code_sessions keeps a recorded prompt (and its builder and base) over a ' +
      'reconstructed row, refreshing everything else (ALF-309)',
    async () => {
      interface LedgerProbe {
        prompt: string | null;
        prompt_source: string | null;
        builder_sha: string | null;
        base_sha: string | null;
        cost_usd: string | null;
        pr_state: string | null;
        warnings: string[];
        skills: unknown;
        refreshed_epoch: number;
      }
      const upsert = async (
        rows: Record<string, unknown>[],
      ): Promise<{ upserted: number; kept_recorded: number }> => {
        const result = await asRole(client, 'service_role', () =>
          client.query<{ upserted: number; kept_recorded: number }>(
            `select * from upsert_code_sessions($1::jsonb)`,
            [JSON.stringify(rows)],
          ),
        );
        const counts = result.rows[0];
        if (!counts) throw new Error('upsert_code_sessions returned no row');
        return counts;
      };
      const read = async (id: string): Promise<LedgerProbe> => {
        const { rows } = await client.query<LedgerProbe>(
          `select prompt, prompt_source, builder_sha, base_sha, cost_usd, pr_state, warnings,
                  skills, extract(epoch from refreshed_at)::float8 as refreshed_epoch
             from code_sessions where session_id = $1`,
          [id],
        );
        const row = rows[0];
        if (!row) throw new Error(`no ledger row for ${id}`);
        return row;
      };
      const base = { repo: 'ac3charland/alfred' };

      // A recorded row lands first — the future recording hook's write.
      const first = await upsert([
        {
          ...base,
          session_id: 'session_recorded',
          prompt: 'the prompt exactly as sent',
          prompt_source: 'recorded',
          builder_sha: 'builder-recorded',
          base_sha: 'base-recorded',
          cost_usd: 1.5,
          refreshed_at: '2000-01-01T00:00:00Z',
        },
        {
          ...base,
          session_id: 'session_reconstructed',
          prompt: 'old',
          prompt_source: 'reconstructed',
        },
      ]);
      if (first.upserted !== 2 || first.kept_recorded !== 0)
        throw new Error(`first batch counted ${JSON.stringify(first)}`);
      const before = await read('session_recorded');
      if (before.refreshed_epoch === Date.parse('2000-01-01T00:00:00Z') / 1000)
        throw new Error('refreshed_at took the caller’s value instead of now()');
      if (JSON.stringify(before.skills) !== '[]' || before.warnings.length > 0)
        throw new Error(
          `absent skills/warnings did not default: ${JSON.stringify([before.skills, before.warnings])}`,
        );

      // The backfill re-runs over both sessions.
      const second = await upsert([
        {
          ...base,
          session_id: 'session_recorded',
          prompt: 'a rebuilt guess',
          prompt_source: 'reconstructed',
          builder_sha: 'builder-rebuilt',
          base_sha: 'base-rebuilt',
          cost_usd: 2.25,
          pr_state: 'merged',
          warnings: ['builder_changed_near_start'],
        },
        {
          ...base,
          session_id: 'session_reconstructed',
          prompt: 'new',
          prompt_source: 'reconstructed',
        },
      ]);
      if (second.upserted !== 2 || second.kept_recorded !== 1)
        throw new Error(`re-run counted ${JSON.stringify(second)}`);

      const kept = await read('session_recorded');
      if (
        kept.prompt !== 'the prompt exactly as sent' ||
        kept.prompt_source !== 'recorded' ||
        kept.builder_sha !== 'builder-recorded' ||
        kept.base_sha !== 'base-recorded'
      )
        throw new Error(`recorded fields were overwritten: ${JSON.stringify(kept)}`);
      if (Number(kept.cost_usd) !== 2.25 || kept.pr_state !== 'merged')
        throw new Error(`other columns were not refreshed: ${JSON.stringify(kept)}`);
      if (kept.warnings.join(',') !== 'builder_changed_near_start')
        throw new Error(`warnings were not refreshed: ${kept.warnings.join(',')}`);
      if (!(kept.refreshed_epoch > before.refreshed_epoch))
        throw new Error('refreshed_at did not advance');

      const replaced = await read('session_reconstructed');
      if (replaced.prompt !== 'new')
        throw new Error(`a reconstructed prompt was not replaced: ${String(replaced.prompt)}`);

      // A recorded row may replace a recorded one (the hook re-records every turn).
      const third = await upsert([
        { ...base, session_id: 'session_recorded', prompt: 'turn two', prompt_source: 'recorded' },
      ]);
      const rerecorded = await read('session_recorded');
      if (third.kept_recorded !== 0 || rerecorded.prompt !== 'turn two')
        throw new Error(`recorded over recorded: ${JSON.stringify([third, rerecorded.prompt])}`);

      await client.query(`delete from code_sessions where session_id like 'session_re%'`);
      return 'kept_recorded=1 on a re-run; recorded prompt/builder/base survive, cost/state/warnings refresh';
    },
  );

  const dueTimeResult = await attempt(
    'a due time never outlives its date, rides a recurrence, claims, and is diffed (ALF-161)',
    async () => {
      /** Seed a task as `authenticated` (the browser's role) and return its id. */
      const task = async (fields: Record<string, unknown>): Promise<string> => {
        const columns = ['title', 'item_type', ...Object.keys(fields)];
        const values = ['timed', 'task', ...Object.values(fields)];
        const placeholders = values.map((_, index) => `$${String(index + 1)}`).join(', ');
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<{ id: string }>(
            `insert into items (${columns.join(', ')}) values (${placeholders}) returning id`,
            values,
          ),
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('item insert returned no id');
        return id;
      };
      /** The stored time as Postgres prints it, or the string 'none' for a null column. */
      const timeOf = async (id: string): Promise<string> => {
        const { rows } = await client.query<{ due_time: string }>(
          `select coalesce(due_time::text, 'none') as due_time from items where id = $1`,
          [id],
        );
        return rows[0]?.due_time ?? 'none';
      };

      // The CHECK: a time with no date is refused loudly, never stored or silently dropped.
      const undated = await task({});
      const refused = await asRole(client, 'authenticated', () =>
        client.query(`update items set due_time = '15:00' where id = $1`, [undated]).then(
          () => false,
          (error: unknown) => error instanceof Error && error.message.includes('items_due_time'),
        ),
      );
      if (!refused) throw new Error('a time was stored on an undated task');

      // The read path sees the column (the task_items freeze).
      const timed = await task({ due_date: '2026-10-03', due_time: '15:00' });
      const { rows: viewRows } = await client.query<{ due_time: string | null }>(
        `select due_time::text from task_items where id = $1`,
        [timed],
      );
      if (viewRows[0]?.due_time !== '15:00:00')
        throw new Error(`task_items read the time as ${String(viewRows[0]?.due_time)}`);

      // Moving the date keeps the time; clearing it clears both.
      await client.query(`update items set due_date = '2026-10-05' where id = $1`, [timed]);
      if ((await timeOf(timed)) !== '15:00:00') throw new Error('a date move dropped the time');
      await client.query(`update items set due_date = null where id = $1`, [timed]);
      if ((await timeOf(timed)) !== 'none') throw new Error('clearing the date left the time');

      // An RPC that clears the date without knowing the time exists still succeeds.
      const gated = await task({ due_date: '2026-10-03', due_time: '09:30' });
      await asRole(client, 'authenticated', () =>
        client.query(`select enter_code_module($1, $2, $3)`, [gated, PROJECT, EPIC]),
      );
      if ((await timeOf(gated)) !== 'none') throw new Error('enter_code_module left a time behind');

      // Completing a recurring timed task spawns the next occurrence at the same time; a child
      // keeps its own date and time.
      const recurring = await task({
        due_date: '2026-10-03',
        due_time: '15:00',
        recurrence: JSON.stringify({ freq: 'daily', interval: 1 }),
      });
      const { rows: childRows } = await client.query<{ id: string }>(
        `insert into items (title, item_type, parent_id, due_date, due_time)
           values ('child', 'task', $1, '2026-10-04', '08:15') returning id`,
        [recurring],
      );
      if (childRows[0]?.id === undefined) throw new Error('could not seed a child');
      const { rows: spawnRows } = await asRole(client, 'authenticated', () =>
        client.query<{ spawned: { id: string; due_time: string | null } }>(
          `select (complete_and_spawn($1, '2026-10-04', 2) -> 'spawned') as spawned`,
          [recurring],
        ),
      );
      const spawned = spawnRows[0]?.spawned;
      if (spawned?.due_time !== '15:00:00')
        throw new Error(`the spawned occurrence carries ${String(spawned?.due_time)}`);
      const { rows: spawnedChildren } = await client.query<{ due_time: string | null }>(
        `select due_time::text from items where parent_id = $1`,
        [spawned.id],
      );
      if (spawnedChildren[0]?.due_time !== '08:15:00')
        throw new Error(`the spawned child carries ${String(spawnedChildren[0]?.due_time)}`);

      // A human time edit claims an unjudged row, like a due-date edit.
      const unjudged = await task({ due_date: '2026-10-03' });
      await client.query(`update items set due_time = '10:00' where id = $1`, [unjudged]);
      const { rows: claimRows } = await client.query<{ classified_at: string | null }>(
        `select classified_at from items where id = $1`,
        [unjudged],
      );
      if (claimRows[0]?.classified_at == undefined)
        throw new Error('a due_time edit did not claim the row from the classifier');

      // Dispatch diffs the guessed time as HH:MM against the chosen one.
      const { rows: folderRows } = await client.query<{ id: string }>(
        `insert into folders (name) values ('Timed') returning id`,
      );
      const folder = folderRows[0]?.id;
      if (folder === undefined) throw new Error('could not seed a folder');
      const judged = async (guessedTime: string, chosenTime: string): Promise<string> => {
        const { rows } = await client.query<{ id: string }>(
          `insert into items (title, item_type, due_date, due_time, classified_at,
                              classified_provider, classified_model, classified_prompt_version,
                              classified_guess)
             values ('dentist tomorrow at 3pm', 'task', '2026-10-04', $1, now(),
                     'anthropic', 'claude-haiku-4-5', 5, $2)
           returning id`,
          [
            chosenTime,
            JSON.stringify({
              item_type: 'task',
              due_date: '2026-10-04',
              due_time: guessedTime,
              folder_id: folder,
            }),
          ],
        );
        const id = rows[0]?.id;
        if (id === undefined) throw new Error('could not seed a judged item');
        // Filed and dispatched in one step, as triage does — a folder on insert would already
        // count as dispatched, and the diff only fires on the transition.
        await client.query(`update items set folder_id = $1, dispatched_at = now() where id = $2`, [
          folder,
          id,
        ]);
        return id;
      };
      const correctionsOf = async (id: string): Promise<string> => {
        const { rows } = await client.query<{ described: string }>(
          `select field || ':' || direction || '(' || guessed_value || '→' || chosen_value || ')'
                    as described
             from classification_corrections where item_id = $1 order by field`,
          [id],
        );
        return rows.map((row) => row.described).join(', ');
      };
      const changed = await correctionsOf(await judged('15:00', '16:30'));
      if (changed !== 'due_time:changed(15:00→16:30)')
        throw new Error(`a changed time logged '${changed}'`);
      const agreed = await correctionsOf(await judged('15:00', '15:00'));
      if (agreed !== '') throw new Error(`an agreed time logged '${agreed}'`);

      return `CHECK refuses an undated time; date move keeps it, clear and enter_code_module drop it; spawn copies root + child times; a time edit claims; dispatch logs ${changed}`;
    },
  );

  return [
    createStoryResult,
    enterModuleResult,
    swapResult,
    swapWritesResult,
    swapLockResult,
    priorityRevResult,
    moveResult,
    projectScopedMoveResult,
    projectDefaultResult,
    inProjectRpcContractResult,
    outstandingProjectDefaultResult,
    outstandingProjectMoveResult,
    respaceOnCreateResult,
    respaceOnMoveResult,
    jumpRepliesWithRespaceResult,
    taskItemsColumnsResult,
    intendedProjectResult,
    intendedEpicResult,
    subtaskShapeResult,
    convertToEpicResult,
    convertTaskParentResult,
    codeStoryListReadResult,
    epicSpecColumnsResult,
    epicSpecViewResult,
    requiresRefinementResult,
    gateRequiresRefinementResult,
    epicRealtimeResult,
    habitSchemaResult,
    habitEntryUniqueResult,
    habitCascadeResult,
    habitGrantsResult,
    folderSortOrderResult,
    entityDescriptionResult,
    habitAnonResult,
    anonInsertResult,
    anonReadResult,
    dispatchBackfillResult,
    prRatioExclusionBackfillResult,
    prRatioExclusionDefaultResult,
    dispatchInheritanceResult,
    dispatchFolderDeleteResult,
    dispatchCheckResult,
    dispatchOnGateResult,
    classifierColumnsResult,
    classifierClaimResult,
    classifierSubtreeFolderResult,
    classifierCorrectionsResult,
    correctionsGrantsResult,
    itemsRealtimeResult,
    weeklyPlanBatchResult,
    weeklyPlanAtomicResult,
    weeklyPlanColumnResult,
    weeklyPlanGrantsResult,
    codeDoneAtResult,
    backupDriftResult,
    backupVerifierShapeResult,
    backupVerifierEmptyResult,
    commsGrantsResult,
    commsIdentityResult,
    commsReplyDrainResult,
    commsReplyDrainUnjudgedResult,
    commsThreadContextResult,
    commsThreadContextTiesResult,
    commsHandleCanonicalResult,
    commsCanonicalHandleRuleResult,
    commsExampleVersionResult,
    commsRetentionResult,
    commsInboxItemAtomicResult,
    commsInboxItemConcurrencyResult,
    commsThreadInboxItemResult,
    commsRealtimeResult,
    commsRerunAbandonResult,
    readerGrantsResult,
    readerHealthSeededResult,
    readerWorklistResult,
    readerDiscoveryResult,
    readerDoneHasSummaryResult,
    readerCountsNotNegativeResult,
    readerSweepTextResult,
    readerSweepBatchResult,
    readerCandidatesResult,
    readerPublicationsViewResult,
    readerHealthCeilingColumnsResult,
    readerSourceDefaultResult,
    readerSummaryKindsResult,
    readerKindPickResult,
    readerAutoPickReplayResult,
    readerSourceIdentityResult,
    readerInstapaperKeyResult,
    readerInstapaperHealthResult,
    readerFeedsResult,
    wikiGrantsResult,
    wikiPageChecksResult,
    wikiDispatchCheckResult,
    wikiSendItemsResult,
    wikiSendLogsCorrectionResult,
    wikiAppendIdeasResult,
    wikiAppendPicksResult,
    furtherReadingSentResult,
    wikiSearchResult,
    researchEnumResult,
    factoryStateOrderResult,
    researchSendItemsResult,
    researchSendLogsCorrectionResult,
    researchShapeResult,
    researchSweepResult,
    researchGrantsResult,
    articleEnumResult,
    articleConsumeResult,
    articleConsumeLogsCorrectionResult,
    articleGrantsResult,
    codeSessionsGrantsResult,
    codeSessionsRecordedWinsResult,
    dueTimeResult,
  ];
}
