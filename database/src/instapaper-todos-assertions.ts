import pg, { type Client } from 'pg';

import { type AssertionResult, attempt } from './assertions.ts';

/**
 * The SQL half of the To Inbox leg: `capture_instapaper_todos`, which writes a highlight's ledger
 * row and its Inbox item together, and the leg's own health columns. That a highlight is captured
 * at most once, whatever later happens to its item, is decided here and nowhere else.
 *
 * Each check uses its own block of highlight ids, so none sees another's ledger rows.
 */

interface Todo {
  highlight_id: number;
  title: string;
  notes?: string;
  source_url?: string;
  raw_capture?: string;
}

interface ItemRow {
  id: string;
  title: string;
  notes: string | null;
  source_url: string | null;
  raw_capture: string | null;
  item_type: string;
  status: string;
  /** Neither dispatched nor classified: in the Inbox, and the sweep's to label. */
  untouched: boolean;
}

async function asRole<T>(client: Client, role: string, fn: () => Promise<T>): Promise<T> {
  await client.query(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await client.query('reset role');
  }
}

/** Call the RPC as whichever role the client currently is; how many items it says it created. */
async function capture(client: Client, bookmarkId: number, todos: Todo[]): Promise<number> {
  const { rows } = await client.query<{ created: number }>(
    'select capture_instapaper_todos($1, $2::jsonb) as created',
    [bookmarkId, JSON.stringify(todos)],
  );
  const created = rows[0]?.created;
  if (created === undefined) throw new Error('the RPC returned no row');
  return created;
}

/** The items the ledger links to these highlights, in the order the Inbox lists them. */
async function itemsFor(client: Client, highlightIds: number[]): Promise<ItemRow[]> {
  const { rows } = await client.query<ItemRow>(
    `select i.id, i.title, i.notes, i.source_url, i.raw_capture, i.item_type, i.status,
            i.dispatched_at is null and i.classified_at is null as untouched
       from instapaper_todos t join items i on i.id = t.item_id
      where t.highlight_id = any ($1::bigint[])
      order by i.created_at desc`,
    [highlightIds],
  );
  return rows;
}

function expectEqual(what: string, actual: unknown, expected: unknown): void {
  const [got, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (got !== wanted) throw new Error(`${what}: expected ${wanted}, got ${got}`);
}

/** The SQLSTATE a call was refused with. */
async function refusal(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
  return 'accepted';
}

export async function runInstapaperTodoAssertions(client: Client): Promise<AssertionResult[]> {
  const createsResult = await attempt(
    'capture_instapaper_todos creates one unclassified Inbox item per TODO, first on top, and ' +
      'records each (ALF-347)',
    async () => {
      const created = await asRole(client, 'service_role', () =>
        capture(client, 7001, [
          {
            highlight_id: 71_001,
            title: 'Email Sam',
            notes: '“A cue.”',
            source_url: 'https://example.com/habits',
            raw_capture: 'TODO email Sam',
          },
          { highlight_id: 71_002, title: 'Audit reminders', raw_capture: 'TODO' },
          { highlight_id: 71_003, title: 'Third' },
        ]),
      );
      expectEqual('items created', created, 3);

      const items = await itemsFor(client, [71_001, 71_002, 71_003]);
      expectEqual(
        'titles, newest first',
        items.map((item) => item.title),
        ['Email Sam', 'Audit reminders', 'Third'],
      );
      const [first, second] = items;
      expectEqual(
        'the first item',
        { ...first, id: undefined },
        {
          title: 'Email Sam',
          notes: '“A cue.”',
          source_url: 'https://example.com/habits',
          raw_capture: 'TODO email Sam',
          item_type: 'unclassified',
          status: 'active',
          untouched: true,
        },
      );
      const { rows: unlinked } = await client.query(
        'select 1 from items where id = $1 and source_url is null and notes is null',
        [second?.id],
      );
      expectEqual('items with an absent link and notes', unlinked.length, 1);

      const { rows: ledger } = await client.query<{ bookmark_id: number }>(
        `select bookmark_id from instapaper_todos where highlight_id = any ($1::bigint[])`,
        [[71_001, 71_002, 71_003]],
      );
      expectEqual(
        'the ledger rows’ bookmark',
        ledger.map((row) => row.bookmark_id),
        [7001, 7001, 7001],
      );
      return 'three items, unclassified and active, in the order given';
    },
  );

  const repeatResult = await attempt(
    'a recorded highlight is never captured again, even once its item is completed or deleted ' +
      '(ALF-347)',
    async () => {
      const todos = [
        { highlight_id: 72_001, title: 'Completed later' },
        { highlight_id: 72_002, title: 'Deleted later' },
      ];
      await capture(client, 7002, todos);
      const items = await itemsFor(client, [72_001, 72_002]);
      await client.query(
        `update items set item_type = 'task', status = 'completed', completed_at = now()
          where id = $1`,
        [items[0]?.id],
      );
      await client.query('delete from items where id = $1', [items[1]?.id]);

      const { rows: ledger } = await client.query(
        'select 1 from instapaper_todos where highlight_id = 72002 and item_id is null',
      );
      expectEqual('the deleted item’s ledger rows', ledger.length, 1);

      const created = await capture(client, 7002, [
        ...todos,
        { highlight_id: 72_003, title: 'The new one' },
      ]);
      expectEqual('items created on the second pass', created, 1);
      const { rows } = await client.query<{ title: string }>(
        `select title from items where title in ('Completed later', 'Deleted later', 'The new one')
          order by title`,
      );
      expectEqual(
        'the items left',
        rows.map((row) => row.title),
        ['Completed later', 'The new one'],
      );
      return 'only the new highlight became an item; the deleted one stayed deleted';
    },
  );

  const concurrentResult = await attempt(
    'two overlapping captures of one highlight make one item (ALF-347)',
    async () => {
      const other = new pg.Client({
        host: client.host,
        port: client.port,
        user: client.user ?? 'postgres',
        database: client.database ?? 'postgres',
      });
      await other.connect();
      const todos = [{ highlight_id: 73_001, title: 'Raced' }];
      try {
        await client.query('begin');
        const first = await capture(client, 7003, todos);

        // The second session must be WAITING on the first's uncommitted ledger row before the
        // first commits — otherwise this only tests two captures in a row.
        const { rows: pids } = await other.query<{ pid: number }>('select pg_backend_pid() as pid');
        const second = capture(other, 7003, todos);
        let waiting = false;
        for (let tries = 0; tries < 200 && !waiting; tries += 1) {
          const { rows } = await client.query<{ waiting: boolean }>(
            'select cardinality(pg_blocking_pids($1)) > 0 as waiting',
            [pids[0]?.pid],
          );
          waiting = rows[0]?.waiting === true;
          if (!waiting) await client.query('select pg_sleep(0.01)');
        }
        await client.query('commit');

        expectEqual('the second capture waited', waiting, true);
        expectEqual('items created by each', [first, await second], [1, 0]);
      } finally {
        await client.query('rollback');
        await other.end();
      }
      const { rows } = await client.query(`select id from items where title = 'Raced'`);
      expectEqual('items', rows.length, 1);
      return 'the second session waited on the first, then created nothing';
    },
  );

  const atomicResult = await attempt(
    'a capture that fails part-way leaves neither an item nor a record behind (ALF-347)',
    async () => {
      // The second element has no title, which `items` refuses.
      const code = await refusal(() =>
        client.query('select capture_instapaper_todos(7004, $1::jsonb)', [
          JSON.stringify([{ highlight_id: 74_001, title: 'Half done' }, { highlight_id: 74_002 }]),
        ]),
      );
      expectEqual('the refusal', code, '23502');
      const { rows } = await client.query(
        `select 1 from instapaper_todos where bookmark_id = 7004
         union all select 1 from items where title = 'Half done'`,
      );
      expectEqual('rows left behind', rows.length, 0);
      return 'both the item and its ledger row rolled back';
    },
  );

  const accessResult = await attempt(
    'instapaper_todos is the owner’s alone: anon and a role without grants are refused (ALF-347)',
    async () => {
      const created = await asRole(client, 'authenticated', () =>
        capture(client, 7005, [{ highlight_id: 75_001, title: 'As the owner' }]),
      );
      expectEqual('items the owner created', created, 1);

      const anon = await refusal(() =>
        asRole(client, 'anon', () =>
          capture(client, 7005, [{ highlight_id: 75_002, title: 'Refused' }]),
        ),
      );
      expectEqual('anon’s refusal', anon, '42501');
      const seen = await asRole(client, 'anon', () =>
        client.query('select 1 from instapaper_todos'),
      );
      expectEqual('ledger rows anon can read', seen.rows.length, 0);

      await client.query('create role todo_stranger nologin');
      try {
        const stranger = await refusal(() =>
          asRole(client, 'todo_stranger', () =>
            capture(client, 7005, [{ highlight_id: 75_003, title: 'Refused' }]),
          ),
        );
        expectEqual('the stranger’s refusal', stranger, '42501');
      } finally {
        await client.query('drop role todo_stranger');
      }
      return 'authenticated captured; anon and an ungranted role were both refused';
    },
  );

  const healthResult = await attempt(
    'reader_health carries the To Inbox leg’s own nullable health columns (ALF-347)',
    async () => {
      const { rows: columns } = await client.query<{ column_name: string; is_nullable: string }>(
        `select column_name, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'reader_health'
            and column_name like 'to_inbox_%'
          order by column_name`,
      );
      expectEqual(
        'the columns',
        columns.map((row) => `${row.column_name}:${row.is_nullable}`),
        ['to_inbox_last_error:YES', 'to_inbox_last_error_at:YES', 'to_inbox_last_success_at:YES'],
      );
      return 'three nullable columns';
    },
  );

  return [createsResult, repeatResult, concurrentResult, atomicResult, accessResult, healthResult];
}
