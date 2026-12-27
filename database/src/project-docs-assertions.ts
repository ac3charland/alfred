import path from 'node:path';

import pg, { type Client } from 'pg';

import { type AssertionResult, attempt } from './assertions.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from './migrate.ts';

/**
 * The SQL half of the Reader's Specs & spikes list: how a pull request's events land on a
 * document's row (`land_project_doc`), how the tick fills in what the webhook couldn't fetch
 * (`store_project_doc_text`), sending action items to the Inbox at most once
 * (`send_doc_action_items`), and the backlog the migration seeds.
 *
 * Every check makes its own story, so none sees another's document.
 */

const PROJECT = 'd0c50000-0000-0000-0000-000000000001';
const EPIC = 'd0c50000-0000-0000-0000-000000000002';
const MIGRATION = '0064_project_docs.sql';
const PR = 'https://github.com/o/docs/pull/1';
const OTHER_PR = 'https://github.com/o/docs/pull/2';

interface Doc {
  id: string;
  kind: string;
  path: string;
  state: string;
  pr_url: string | null;
  body: string | null;
  sha: string | null;
  needs_fetch: boolean;
  session_id: string | null;
  landed_at: string | null;
  read_at: string | null;
  updated_since_seen: boolean;
  gist: string | null;
  action_items: unknown[];
  sent_action_items: string[];
  summary_state: string;
  attempts: number;
}

interface Landing {
  kind?: 'spec' | 'spike';
  state?: 'in_review' | 'merged' | 'closed';
  path?: string;
  pr?: string;
  /** Minutes past noon: the PR's updated_at, and the document's date. */
  at?: number;
  sha?: string | null;
  body?: string | null;
  gist?: string | null;
  session?: string | null;
}

/** A SQL null, which this package's lint rules won't let a literal spell. */
const NONE = JSON.parse('null') as null;

const minute = (at: number) => new Date(Date.UTC(2026, 11, 1, 12, at)).toISOString();

/** The same instant as Postgres hands it back in this suite. */
const dated = (at: number) => `2026-12-01 12:${String(at).padStart(2, '0')}:00+00`;

function expectEqual(what: string, actual: unknown, expected: unknown): void {
  const [got, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (got !== wanted) throw new Error(`${what}: expected ${wanted}, got ${got}`);
}

/** What an ignored landing, or a story with no document, reads as. */
const NOTHING = undefined;

/** Compare only the named columns, so a failure shows what matters. */
function expectDoc(what: string, doc: Doc | undefined, expected: Partial<Doc>): void {
  if (doc === undefined) throw new Error(`${what}: there is no document`);
  const actual = Object.fromEntries(
    Object.keys(expected).map((key) => [key, doc[key as keyof Doc]]),
  );
  expectEqual(what, actual, expected);
}

async function asRole<T>(client: Client, role: string, fn: () => Promise<T>): Promise<T> {
  await client.query(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await client.query('reset role');
  }
}

async function seedProject(client: Client): Promise<void> {
  await client.query(
    `insert into projects (id, key, name, repo_owner, repo_name)
       values ($1, 'DOC', 'Docs', 'o', 'docs') on conflict (id) do nothing`,
    [PROJECT],
  );
  await client.query(
    `insert into epics (id, project_id, name, ref_number, ref)
       values ($1, $2, 'Docs', 1, 'DOC-1') on conflict (id) do nothing`,
    [EPIC, PROJECT],
  );
}

/** A story of its own for one check; returns its ref. */
async function story(client: Client, title: string): Promise<string> {
  const { rows } = await client.query<{ ref: string }>(
    'select ref from create_code_story($1, $2, $3)',
    [PROJECT, EPIC, title],
  );
  const ref = rows[0]?.ref;
  if (ref === undefined) throw new Error('no story was created');
  return ref;
}

/** Land one event as the webhook does. Null when the function ignored it. */
async function land(client: Client, ref: string, landing: Landing = {}): Promise<Doc | undefined> {
  const { kind = 'spec', state = 'in_review', pr = PR, at = 0, session = NONE } = landing;
  const { sha = 'sha-1', body = sha === NONE ? NONE : `text of ${sha}`, gist = NONE } = landing;
  const { rows } = await client.query<Doc>(
    'select * from land_project_doc($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [
      ref,
      kind,
      state,
      landing.path ?? 'docs/specs/X.html',
      pr,
      minute(at),
      minute(at),
      state === 'closed' ? NONE : sha,
      state === 'closed' ? NONE : body,
      gist,
      session,
    ],
  );
  const doc = rows[0];
  // A composite-returning function that returns null reads as one row of nulls.
  return doc?.id ? doc : undefined;
}

async function docOf(client: Client, ref: string): Promise<Doc | undefined> {
  const { rows } = await client.query<Doc>(
    'select d.* from project_docs d join code_items c using (item_id) where c.ref = $1',
    [ref],
  );
  return rows[0];
}

/** Mark a document read, as the route does; or only opened. */
async function look(client: Client, ref: string, read: boolean): Promise<void> {
  await client.query(
    `update project_docs d set seen_at = now(), updated_since_seen = false,
            read_at = case when $2 then now() else d.read_at end
       from code_items c where c.item_id = d.item_id and c.ref = $1`,
    [ref, read],
  );
}

async function isRead(client: Client, ref: string): Promise<boolean> {
  const doc = await docOf(client, ref);
  return doc?.read_at != undefined;
}

/** A second connection to the same database, for the checks that need two at once. */
async function secondClient(client: Client): Promise<Client> {
  const other = new pg.Client({
    host: client.host,
    port: client.port,
    user: client.user ?? 'postgres',
    database: client.database ?? 'postgres',
  });
  await other.connect();
  return other;
}

/**
 * Run `first` in an open transaction, start `second` on another connection, and commit only once
 * the second is waiting on the first; otherwise this would only test one after the other.
 */
async function raced<A, B>(
  client: Client,
  first: (client: Client) => Promise<A>,
  second: (client: Client) => Promise<B>,
): Promise<[A, B]> {
  const other = await secondClient(client);
  try {
    const { rows: pids } = await other.query<{ pid: number }>('select pg_backend_pid() as pid');
    await client.query('begin');
    const a = await first(client);
    const pending = second(other);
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
    const b = await pending;
    expectEqual('the second call waited', waiting, true);
    return [a, b];
  } finally {
    await client.query('rollback');
    await other.end();
  }
}

/** The titles of the Inbox items made for a title prefix, in the order the Inbox lists them. */
async function inboxTitles(client: Client, titles: string[]): Promise<string[]> {
  const { rows } = await client.query<{ title: string }>(
    'select title from items where title = any ($1) order by created_at desc',
    [titles],
  );
  return rows.map((row) => row.title);
}

async function send(
  client: Client,
  id: string,
  titles: string[],
): Promise<{ doc: Doc; items: Record<string, unknown>[] } | null> {
  const { rows } = await client.query<{
    sent: { doc: Doc; items: Record<string, unknown>[] } | null;
  }>('select send_doc_action_items($1, $2) as sent', [id, titles]);
  return rows[0]?.sent ?? NONE;
}

/** Build a database with everything before this migration, fill it, apply the migration, read it. */
async function seededBacklog(client: Client): Promise<string[]> {
  const name = 'project_docs_backlog';
  await client.query(`drop database if exists ${name}`);
  await client.query(`create database ${name}`);
  const probe = new pg.Client({
    host: client.host,
    port: client.port,
    user: client.user ?? 'postgres',
    database: name,
  });
  await probe.connect();
  try {
    await bootstrapSupabase(probe);
    await applyMigrations(probe, MIGRATIONS_DIR, (file) => path.basename(file) < MIGRATION);
    await seedProject(probe);
    await probe.query(
      `insert into projects (key, name, repo_owner, repo_name)
         values ('ALF', 'Alfred', 'ac3charland', 'alfred')`,
    );
    const stories: [title: string, state: string, from: string | null, path: string | null][] = [
      ['Spike: finished', 'done', NONE, 'docs/spikes/a.html'],
      ['  SPIKE: finished, oddly typed', 'done', NONE, 'docs/spikes/b.html'],
      ['Spike: still in review', 'ready_for_review', NONE, NONE],
      ['Spike: finished without findings', 'done', NONE, NONE],
      ['Unbuilt spec', 'ready_for_dev', NONE, 'docs/specs/c.html'],
      ['Blocked before building', 'blocked', 'ready_for_dev', 'docs/specs/d.html'],
      ['Blocked while building', 'blocked', 'in_development', 'docs/specs/e.html'],
      ['Being built', 'in_development', NONE, 'docs/specs/f.html'],
      ['Built', 'done', NONE, 'docs/specs/g.html'],
      ['Skipped refinement', 'ready_for_dev', NONE, NONE],
    ];
    for (const [title, state, from, specPath] of stories) {
      const ref = await story(probe, title);
      await probe.query(
        `update code_items set factory_state = $2::code_factory_state,
                blocked_from = $3::code_factory_state, spec_path = $4,
                spec_sha = case when $4::text is null then null else 'sha' end,
                spec_markdown = case when $5 then null else 'text' end
          where ref = $1`,
        [ref, state, from, specPath, title === 'Unbuilt spec'],
      );
    }
    await applyMigrations(probe, MIGRATIONS_DIR, (file) => path.basename(file) === MIGRATION);
    const { rows } = await probe.query<{ line: string }>(
      `select concat_ws(' | ', p.key, d.kind, coalesce(trim(i.title), d.title), d.summary_state,
                        case when d.needs_fetch then 'fetch' end) as line
         from project_docs d join projects p on p.id = d.project_id
         left join items i on i.id = d.item_id
        where d.read_at is null and d.landed_at is null and d.state = 'merged'
        order by p.key desc, d.kind, d.path`,
    );
    return rows.map((row) => row.line);
  } finally {
    await probe.end();
    await client.query(`drop database if exists ${name}`);
  }
}

export async function runProjectDocAssertions(client: Client): Promise<AssertionResult[]> {
  await seedProject(client);
  const results: AssertionResult[] = [];
  const check = async (name: string, fn: () => Promise<string>) => {
    results.push(await attempt(`${name} (ALF-379)`, fn));
  };

  await check('a spec lands in review with its own text, and never touches its story', async () => {
    const ref = await story(client, 'Lands in review');
    const doc = await asRole(client, 'service_role', () =>
      land(client, ref, { gist: 'What changes.', session: 'session_a' }),
    );
    expectDoc('the document', doc, {
      kind: 'spec',
      state: 'in_review',
      body: 'text of sha-1',
      sha: 'sha-1',
      needs_fetch: false,
      session_id: 'session_a',
      gist: 'What changes.',
      summary_state: 'none',
      landed_at: dated(0),
    });
    const { rows } = await client.query(
      'select spec_markdown, spec_sha, spec_path from code_items where ref = $1',
      [ref],
    );
    expectEqual('the story', rows[0], { spec_markdown: NONE, spec_sha: NONE, spec_path: NONE });
    expectEqual('an unknown ref', await land(client, 'DOC-9999'), NOTHING);
    return 'readable at once; the approved copy on the story is untouched';
  });

  await check(
    'merging the reviewed text keeps a read spec read and hands over the body',
    async () => {
      const ref = await story(client, 'Merged as reviewed');
      await land(client, ref, { gist: 'Same.' });
      await look(client, ref, true);
      const doc = await land(client, ref, { state: 'merged', at: 5, gist: 'Same.' });
      expectDoc('the document', doc, {
        state: 'merged',
        body: NONE,
        updated_since_seen: false,
        landed_at: dated(5),
      });
      expectEqual('still read', await isRead(client, ref), true);
      return 'dated by the merge, still read';
    },
  );

  await check(
    'a changed document comes back unread, marked Updated only if it was seen',
    async () => {
      const [unseen, opened, read] = [
        await story(client, 'Never opened'),
        await story(client, 'Opened'),
        await story(client, 'Marked read'),
      ];
      for (const ref of [unseen, opened, read]) await land(client, ref);
      await look(client, opened, false);
      await look(client, read, true);
      for (const ref of [unseen, opened, read]) {
        const doc = await land(client, ref, { at: 3, sha: 'sha-2', gist: 'New.' });
        expectDoc('the new version', doc, {
          body: 'text of sha-2',
          gist: 'New.',
          read_at: NONE,
          landed_at: dated(3),
          updated_since_seen: ref !== unseen,
        });
      }
      await look(client, read, true);
      const same = await land(client, read, { at: 4, sha: 'sha-2', gist: 'New.' });
      expectDoc('a push that leaves the spec alone', same, {
        updated_since_seen: false,
        landed_at: dated(3),
      });
      expectEqual('still read', await isRead(client, read), true);
      return 'the sha decides, and seen_at decides the badge';
    },
  );

  await check('the same delivery twice leaves one row, still read', async () => {
    const ref = await story(client, 'Spike: delivered twice');
    const merge: Landing = { kind: 'spike', state: 'merged', path: 'docs/spikes/x.html', at: 1 };
    await land(client, ref, merge);
    await look(client, ref, true);
    await land(client, ref, merge);
    expectEqual('still read', await isRead(client, ref), true);
    expectDoc('the row', await docOf(client, ref), { summary_state: 'pending', body: NONE });
    return 'one row, by the unique item_id';
  });

  await check('two first deliveries at once leave one row', async () => {
    const ref = await story(client, 'Raced landing');
    const [first, second] = await raced(
      client,
      (one) => land(one, ref),
      (two) => land(two, ref, { at: 2, sha: 'sha-2' }),
    );
    expectEqual('the same row', second?.id, first?.id);
    expectDoc('the later one won', await docOf(client, ref), { sha: 'sha-2' });
    return 'the second waited, then applied on top';
  });

  await check(
    'corrected findings return unread for a new summary, keeping the old one',
    async () => {
      const ref = await story(client, 'Spike: corrected');
      const merge: Landing = { kind: 'spike', state: 'merged', path: 'docs/spikes/y.html' };
      const landed = await land(client, ref, merge);
      await client.query(
        `update project_docs set summary_state = 'done', gist = 'Old gist', attempts = 2,
              action_items = '[{"title":"Old","notes":"n"}]', sent_action_items = '{Old}',
              summarizing_since = now()
        where id = $1`,
        [landed?.id],
      );
      await look(client, ref, true);
      const doc = await land(client, ref, { ...merge, pr: OTHER_PR, at: 9, sha: 'sha-2' });
      expectDoc('the row', doc, {
        summary_state: 'pending',
        gist: 'Old gist',
        action_items: [{ notes: 'n', title: 'Old' }],
        sent_action_items: ['Old'],
        attempts: 0,
        read_at: NONE,
        updated_since_seen: true,
      });
      const { rows } = await client.query(
        'select summarizing_since is null as free from project_docs where id = $1',
        [doc?.id],
      );
      expectEqual('the lease', rows[0], { free: true });
      return 'pending, Updated, with the old gist and sent marks kept';
    },
  );

  await check(
    'closing a spec PR unmerged drops the row, and reopening brings it back',
    async () => {
      const ref = await story(client, 'Closed and reopened');
      expectEqual('nothing to close', await land(client, ref, { state: 'closed' }), NOTHING);
      expectEqual('no row made', await docOf(client, ref), NOTHING);
      await land(client, ref);
      expectDoc('closed', await land(client, ref, { state: 'closed', at: 1 }), {
        state: 'closed',
        body: NONE,
        needs_fetch: false,
      });
      expectDoc('reopened', await land(client, ref, { at: 2 }), {
        state: 'in_review',
        body: 'text of sha-1',
      });
      return 'closed keeps the row, unlisted, until the PR reopens';
    },
  );

  await check(
    'closing a revision falls back to the merged spec, and its PR can reopen',
    async () => {
      const ref = await story(client, 'Revised, then dropped');
      await land(client, ref, { state: 'merged', path: 'docs/specs/old.html' });
      await client.query(`update code_items set spec_path = 'docs/specs/old.html' where ref = $1`, [
        ref,
      ]);
      const revision: Landing = { pr: OTHER_PR, sha: 'sha-2', path: 'docs/specs/new.html' };
      await land(client, ref, { ...revision, at: 5 });
      expectDoc('closed', await land(client, ref, { ...revision, state: 'closed', at: 6 }), {
        state: 'merged',
        path: 'docs/specs/old.html',
        body: NONE,
        needs_fetch: true,
        landed_at: NONE,
      });
      expectDoc('reopened', await land(client, ref, { ...revision, at: 7 }), {
        state: 'in_review',
        body: 'text of sha-2',
        path: 'docs/specs/new.html',
      });
      return 'back to the approved text, for the tick to fetch';
    },
  );

  await check('closing a superseded PR leaves the newer review listed', async () => {
    const ref = await story(client, 'Superseded');
    await land(client, ref);
    await land(client, ref, { pr: OTHER_PR, at: 1, sha: 'sha-2' });
    expectEqual('ignored', await land(client, ref, { state: 'closed', at: 2 }), NOTHING);
    expectDoc('the row', await docOf(client, ref), { state: 'in_review', pr_url: OTHER_PR });
    return 'only the PR a row follows can close it';
  });

  await check('events out of order keep the later state and text', async () => {
    const ref = await story(client, 'Out of order');
    await land(client, ref, { at: 1 });
    await land(client, ref, { at: 5, sha: 'sha-3' });
    expectEqual('an older push', await land(client, ref, { at: 4, sha: 'sha-2' }), NOTHING);
    await land(client, ref, { state: 'merged', at: 6, sha: 'sha-3' });
    // Same second as the merge, so its timestamp alone can't tell the two apart.
    expectEqual('a push after its merge', await land(client, ref, { at: 6, sha: 'x' }), NOTHING);
    expectDoc('the row', await docOf(client, ref), { state: 'merged', sha: 'sha-3', body: NONE });
    expectDoc('a later PR', await land(client, ref, { pr: OTHER_PR, at: 8, sha: 'sha-4' }), {
      state: 'in_review',
      sha: 'sha-4',
    });
    return 'late events are ignored; a new PR on the same ticket is not';
  });

  await check('a failed fetch lands the row and keeps the text it had', async () => {
    const fresh = await story(client, 'Never fetched');
    expectDoc('a first landing', await land(client, fresh, { sha: NONE }), {
      state: 'in_review',
      needs_fetch: true,
      sha: NONE,
      body: NONE,
    });
    const ref = await story(client, 'Fetched, then not');
    await land(client, ref);
    await look(client, ref, true);
    const merged = await land(client, ref, { state: 'merged', at: 2, sha: NONE });
    expectDoc('the merge', merged, {
      state: 'merged',
      needs_fetch: true,
      body: 'text of sha-1',
      sha: 'sha-1',
    });
    expectEqual('still read', await isRead(client, ref), true);
    return 'listed either way, for the tick to fetch';
  });

  const store = async (doc: Doc | undefined, sha: string | null, at: number | null = NONE) => {
    const { rows } = await client.query<Doc>(
      `select * from store_project_doc_text($1, $2,
         (select pr_updated_at from project_docs where id = $1), $3, $4, $5, $6)`,
      [
        doc?.id,
        doc?.state,
        sha,
        sha === NONE ? NONE : `text of ${sha}`,
        'Gist.',
        at === NONE ? NONE : minute(at),
      ],
    );
    return rows[0]?.id ? rows[0] : undefined;
  };

  await check(
    'the tick stores a merged text on its story, and a review text on the row',
    async () => {
      const merged = await story(client, 'Stored after merging');
      const review = await story(client, 'Stored in review');
      const landed = await land(client, merged, { state: 'merged', sha: NONE });
      await look(client, merged, true);
      expectDoc('merged', await store(landed, 'sha-9'), {
        sha: 'sha-9',
        body: NONE,
        needs_fetch: false,
        gist: 'Gist.',
        updated_since_seen: false,
      });
      expectEqual('a first text is not a change', await isRead(client, merged), true);
      const { rows } = await client.query(
        'select spec_markdown, spec_sha from code_items where ref = $1',
        [merged],
      );
      expectEqual('its story', rows[0], { spec_markdown: 'text of sha-9', spec_sha: 'sha-9' });

      const open = await land(client, review, { sha: NONE });
      expectDoc('in review', await store(open, 'sha-9'), { body: 'text of sha-9', sha: 'sha-9' });
      return 'one copy each, in the right place';
    },
  );

  await check('the tick loses to a webhook that landed since it read the row', async () => {
    const ref = await story(client, 'Landed mid-tick');
    const read = await land(client, ref, { sha: NONE });
    await land(client, ref, { at: 3, sha: 'sha-2' });
    const { rows } = await client.query<Doc>(
      'select * from store_project_doc_text($1, $2, $3, $4, $5, null, null)',
      [read?.id, 'in_review', minute(0), 'sha-1', 'older text'],
    );
    expectEqual('the call', rows[0]?.id ?? NONE, NONE);
    expectDoc('the row', await docOf(client, ref), { sha: 'sha-2', body: 'text of sha-2' });
    return 'nothing stored over the newer text';
  });

  await check('a changed text the tick fetched moves the date to its push', async () => {
    const ref = await story(client, 'Pushed while GitHub was down');
    await land(client, ref, { at: 1 });
    await land(client, ref, { at: 5, sha: NONE });
    const doc = await docOf(client, ref);
    expectDoc('changed', await store(doc, 'sha-2'), { sha: 'sha-2', landed_at: dated(5) });

    const same = await story(client, 'Edited while GitHub was down');
    const first = await land(client, same, { at: 1 });
    await land(client, same, { at: 5, sha: NONE });
    expectDoc('unchanged', await store(await docOf(client, same), 'sha-1'), {
      landed_at: first?.landed_at ?? NONE,
    });
    return 'the push, not the first landing, and only when the text differs';
  });

  await check('the tick dates an undated document without touching its text', async () => {
    const ref = await story(client, 'Undated');
    const doc = await land(client, ref, { state: 'merged' });
    await client.query('update project_docs set landed_at = null where id = $1', [doc?.id]);
    expectDoc('dated', await store(doc, NONE, 7), {
      landed_at: dated(7),
      sha: 'sha-1',
      gist: 'Gist.',
    });
    expectDoc('never re-dated', await store(doc, NONE, 9), { landed_at: dated(7) });
    return 'dated once';
  });

  const spikeWithActions = async (title: string, titles: string[]) => {
    const ref = await story(client, title);
    const doc = await land(client, ref, {
      kind: 'spike',
      state: 'merged',
      path: 'docs/spikes/my findings.html',
    });
    if (doc === undefined) throw new Error('the spike did not land');
    await client.query('update project_docs set action_items = $2 where id = $1', [
      doc.id,
      JSON.stringify(titles.map((item) => ({ title: item, notes: `Notes for ${item}` }))),
    ]);
    return { ref, id: doc.id };
  };

  await check(
    'sending action items makes one code item each, ready for the classifier',
    async () => {
      const { ref, id } = await spikeWithActions('Spike: which queue?', ['A1', 'A2', 'A3']);
      const sent = await asRole(client, 'authenticated', () =>
        send(client, id, ['A3', 'A1', 'Nope']),
      );
      expectEqual('sent', sent?.doc.sent_action_items, ['A1', 'A3']);
      expectEqual('the reply leaves out the body', 'body' in (sent?.doc ?? {}), false);
      expectEqual('Inbox order', await inboxTitles(client, ['A1', 'A2', 'A3', 'Nope']), [
        'A1',
        'A3',
      ]);
      const first = sent?.items[0] ?? {};
      expectEqual(
        'the item',
        {
          item_type: first['item_type'],
          status: first['status'],
          project: first['intended_project_id'],
          notes: first['notes'],
          url: first['source_url'],
          open: first['dispatched_at'] === NONE && first['classified_at'] === NONE,
        },
        {
          item_type: 'code',
          status: 'active',
          project: PROJECT,
          notes: `Notes for A1\n\nFrom the findings: “which queue?” — ${ref}`,
          url: 'https://github.com/o/docs/blob/main/docs/spikes/my%20findings.html',
          open: true,
        },
      );
      const again = await send(client, id, ['A1', 'A2']);
      expectEqual(
        'only the unsent one',
        again?.items.map((item) => item['title']),
        ['A2'],
      );
      return 'two items, then only the one not yet sent';
    },
  );

  await check('the same action item sent from two tabs at once makes one item', async () => {
    const { id } = await spikeWithActions('Spike: two tabs', ['Raced action']);
    const [first, second] = await raced(
      client,
      (one) => send(one, id, ['Raced action']),
      (two) => send(two, id, ['Raced action']),
    );
    expectEqual('items made by each', [first?.items.length, second?.items.length], [1, 0]);
    expectEqual('sent in both replies', second?.doc.sent_action_items, ['Raced action']);
    expectEqual('the Inbox', await inboxTitles(client, ['Raced action']), ['Raced action']);
    return 'the second waited on the first, then made nothing';
  });

  await check('project_docs is the owner’s alone', async () => {
    const seen = await asRole(client, 'authenticated', () =>
      client.query('select 1 from project_docs limit 1'),
    );
    expectEqual('rows the owner reads', seen.rows.length, 1);
    const anon = await asRole(client, 'anon', () => client.query('select 1 from project_docs'));
    expectEqual('rows anon reads', anon.rows.length, 0);
    return 'authenticated reads; anon sees nothing';
  });

  await check(
    'the backlog is finished spikes, unbuilt specs and the six old findings',
    async () => {
      expectEqual('the seeded rows', await seededBacklog(client), [
        'DOC | spec | Unbuilt spec | none | fetch',
        'DOC | spec | Blocked before building | none',
        'DOC | spike | Spike: finished | pending',
        'DOC | spike | SPIKE: finished, oddly typed | pending',
        'ALF | spike | Composable shared skills across repos | pending | fetch',
        'ALF | spike | Building a local iMessage triage firewall on macOS | pending | fetch',
        'ALF | spike | LLM wiki: architecture and location | pending | fetch',
        'ALF | spike | Outbound notifications via Telegram | pending | fetch',
        'ALF | spike | Home Screen badge and push for Comms | pending | fetch',
        'ALF | spike | Scheduled cloud backups of the Supabase database | pending | fetch',
      ]);
      return 'all unread and undated; built specs and unfinished spikes left out';
    },
  );

  return results;
}
