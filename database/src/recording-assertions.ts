import type { Client } from 'pg';

import { type AssertionResult, asRole, attempt } from './assertions.ts';

/**
 * Integration checks for the session recording hook's database half: who owns which
 * `code_sessions` column when the hook and the backfill both write it, and how recorded usage is
 * priced from the dated price history.
 */

type Row = Record<string, unknown>;

const REPO = 'ac3charland/alfred';
const WRITER = 'service_role';

/** One model's usage, every class set, so a cost formula that drops a class can't pass. */
function usage(overrides: Partial<Record<string, number>> = {}): Row {
  return {
    requests: 1,
    input: 1_000_000,
    output: 100_000,
    cache_read: 2_000_000,
    cache_write_5m: 40_000,
    cache_write_1h: 80_000,
    web_search: 3,
    ...overrides,
  };
}

/** The `usage` above at OPUS rates: 4 + 0.2 (5m) + 0.64 (1h) + 0.8 (read) + 2 (out). */
const OPUS = { name: 'Claude Opus 9', in: 4, cw5m: 5, cw1h: 8, read: 0.4, out: 20 };
const OPUS_COST = 7.64;
const HAIKU = { name: 'Claude Haiku 9', in: 1, cw5m: 1.25, cw1h: 2, read: 0.1, out: 5 };

/** A hook write at the end of a turn. */
function stop(id: string, overrides: Row = {}): Row {
  return {
    event: 'stop',
    session_id: id,
    repo: REPO,
    prompt: 'ALF-1: recorded',
    skills: [{ path: '.claude/skills/x/SKILL.md', blob_sha: 'blob-hook' }],
    ref: 'ALF-1',
    model: 'claude-opus-9',
    served_model: 'claude-opus-9',
    effort_level: 'high',
    session_created_at: '2030-01-02T00:00:00Z',
    base_sha: 'base-hook',
    builder_sha: 'builder-hook',
    input_tokens: 1_000_000,
    output_tokens: 100_000,
    cache_read_tokens: 2_000_000,
    cache_write_tokens: 120_000,
    subagent_count: 0,
    usage_by_model: { main: { 'claude-opus-9': usage() }, subagents: {} },
    warnings: [],
    ...overrides,
  };
}

function sessionStart(id: string, overrides: Row = {}): Row {
  return {
    event: 'session-start',
    session_id: id,
    repo: REPO,
    session_created_at: '2030-01-02T00:00:00Z',
    base_sha: 'base-hook',
    builder_sha: 'builder-hook',
    warnings: [],
    ...overrides,
  };
}

/** A backfill row for the same session: every column the CLI sends, with its own guesses. */
function backfill(id: string, overrides: Row = {}): Row {
  return {
    session_id: id,
    repo: REPO,
    title: 'ALF-1: from the session record',
    session_created_at: '2030-01-03T00:00:00Z',
    status: 'completed',
    configured_model: 'claude-opus-9',
    model: 'claude-opus-9-platform',
    served_model: 'claude-served-backfill',
    effort_level: 'medium',
    cost_usd: 99,
    input_tokens: 5,
    output_tokens: 900_000,
    cache_read_tokens: 6,
    cache_write_tokens: 7,
    ref: 'ALF-2',
    launch_lane: 'implementation',
    pr_number: 7,
    pr_state: 'merged',
    human_commits_after_open: 1,
    base_sha: 'base-backfill',
    builder_sha: 'builder-backfill',
    prompt: 'a rebuilt guess',
    prompt_source: 'reconstructed',
    spec_path: 'docs/specs/ALF-1.html',
    spec_blob_sha: 'spec-blob',
    skills: [{ path: '.claude/skills/x/SKILL.md', blob_sha: 'blob-backfill' }],
    warnings: ['builder_changed_near_start'],
    session_record: { id },
    ...overrides,
  };
}

async function record(client: Client, row: Row, role = WRITER): Promise<boolean> {
  const { rows } = await asRole(client, role, () =>
    client.query<{ inserted: boolean }>(`select * from record_code_session($1::jsonb)`, [
      JSON.stringify(row),
    ]),
  );
  const result = rows[0];
  if (!result) throw new Error('record_code_session returned no row');
  return result.inserted;
}

async function upsert(client: Client, row: Row): Promise<void> {
  await asRole(client, WRITER, () =>
    client.query(`select * from upsert_code_sessions($1::jsonb)`, [JSON.stringify([row])]),
  );
}

/**
 * The stored row minus the two write stamps, so rows written in different orders compare. Null
 * columns are stripped, so an expected `undefined` means "the column is null".
 */
async function read(client: Client, id: string): Promise<Row> {
  const { rows } = await client.query<{ row: Row }>(
    `select jsonb_strip_nulls(to_jsonb(s) - 'refreshed_at' - 'recorded_at') as row
       from code_sessions s where session_id = $1`,
    [id],
  );
  const found = rows[0]?.row;
  if (!found) throw new Error(`no ledger row for ${id}`);
  return found;
}

function expectFields(actual: Row, expected: Row, label: string): void {
  for (const [key, value] of Object.entries(expected)) {
    const got = JSON.stringify(actual[key]);
    const want = JSON.stringify(value);
    if (got !== want) throw new Error(`${label}: ${key} is ${got}, expected ${want}`);
  }
}

interface Appended {
  appended: boolean;
  changed: string[];
  repriced: number;
}

async function append(
  client: Client,
  rates: Row,
  role = WRITER,
  tiered: string[] = [],
): Promise<Appended> {
  const { rows } = await asRole(client, role, () =>
    client.query<Appended>(`select * from append_model_prices($1::jsonb, $2, $3::text[])`, [
      JSON.stringify(rates),
      'https://example.test/pricing.md',
      tiered,
    ]),
  );
  const result = rows[0];
  if (!result) throw new Error('append_model_prices returned no row');
  return result;
}

/** The session's cost, or undefined where SQL answers null (unpriced). */
async function cost(client: Client, byModel: Row, at: string): Promise<number | undefined> {
  const { rows } = await client.query<{ cost: string }>(
    `select coalesce(code_session_cost($1::jsonb, $2::timestamptz)::text, '') as cost`,
    [JSON.stringify(byModel), at],
  );
  const value = rows[0]?.cost ?? '';
  return value === '' ? undefined : Number(value);
}

async function reset(client: Client): Promise<void> {
  await client.query(`delete from code_sessions where session_id like 'session_rec%'`);
  await client.query(`delete from model_price_history`);
}

/** Seed one price entry at a chosen instant, for the lookup cases. */
async function price(client: Client, at: string, rates: Row): Promise<void> {
  await client.query(
    `insert into model_price_history (effective_from, fetched_at, source, rates)
       values ($1, $1, 'test', $2::jsonb)`,
    [at, JSON.stringify(rates)],
  );
}

export async function runRecordingAssertions(client: Client): Promise<AssertionResult[]> {
  const results: AssertionResult[] = [];
  const check = async (name: string, fn: () => Promise<string>): Promise<void> => {
    await reset(client);
    results.push(await attempt(name, fn));
  };

  await check(
    'record_code_session inserts then updates, as authenticated and service_role',
    async () => {
      for (const role of ['authenticated', 'service_role']) {
        const id = `session_rec_${role}`;
        const first = await record(client, sessionStart(id), role);
        const second = await record(client, stop(id), role);
        if (!first || second) throw new Error(`${role}: inserted flags ${String([first, second])}`);
        await append(client, { 'claude-opus-9': OPUS }, role);
      }
      const { rows } = await client.query<{ stamped: boolean }>(
        `select recorded_at is not null and refreshed_at is not null as stamped
           from code_sessions where session_id like 'session_rec%'`,
      );
      if (rows.length !== 2 || rows.some((row) => !row.stamped)) throw new Error('not stamped');
      return 'insert then update under both roles, both stamps set';
    },
  );

  await check('the final row is the same whenever the backfill runs', async () => {
    await price(client, '2029-01-01T00:00:00Z', { 'claude-opus-9': OPUS });
    const finals: Row[] = [];
    for (const [index, order] of (['before', 'between', 'after'] as const).entries()) {
      const id = `session_rec_order${String(index)}`;
      if (order === 'before') await upsert(client, backfill(id));
      await record(client, sessionStart(id));
      if (order === 'between') await upsert(client, backfill(id));
      await record(client, stop(id));
      if (order === 'after') await upsert(client, backfill(id));
      const row = await read(client, id);
      finals.push({ ...row, session_id: 'x', session_record: {} });
    }
    const [before, between, after] = finals;
    if (!before || !between || !after) throw new Error('missing rows');
    expectFields(between, before, 'backfill between');
    expectFields(after, before, 'backfill after');
    expectFields(
      before,
      {
        // hook-owned
        input_tokens: 1_000_000,
        output_tokens: 100_000,
        cache_read_tokens: 2_000_000,
        cache_write_tokens: 120_000,
        served_model: 'claude-opus-9',
        subagent_count: 0,
        cost_usd: OPUS_COST,
        // recorded-wins
        prompt: 'ALF-1: recorded',
        prompt_source: 'recorded',
        base_sha: 'base-hook',
        builder_sha: 'builder-hook',
        skills: [{ path: '.claude/skills/x/SKILL.md', blob_sha: 'blob-hook' }],
        // platform-owned
        model: 'claude-opus-9-platform',
        effort_level: 'medium',
        ref: 'ALF-2',
        // backfill-only
        pr_number: 7,
        launch_lane: 'implementation',
        title: 'ALF-1: from the session record',
        warnings: ['builder_changed_near_start'],
      },
      'final row',
    );
    return 'before, between and after agree, with each class owned as specified';
  });

  await check('a backfill with no session record does not erase what the hook filled', async () => {
    await record(client, stop('session_rec_nulls'));
    const unread = backfill('session_rec_nulls');
    delete unread['session_created_at'];
    delete unread['model'];
    delete unread['effort_level'];
    delete unread['ref'];
    await upsert(client, unread);
    expectFields(
      await read(client, 'session_rec_nulls'),
      {
        session_created_at: '2030-01-02T00:00:00+00:00',
        model: 'claude-opus-9',
        effort_level: 'high',
        ref: 'ALF-1',
      },
      'platform columns',
    );
    return 'null platform values leave the recorded ones';
  });

  await check('a session that only started keeps the usage the backfill sends', async () => {
    await record(client, sessionStart('session_rec_startonly'));
    await upsert(client, backfill('session_rec_startonly'));
    expectFields(
      await read(client, 'session_rec_startonly'),
      { cost_usd: 99, output_tokens: 900_000, base_sha: 'base-hook' },
      'no turn recorded',
    );
    await append(client, { 'claude-opus-9': OPUS });
    expectFields(await read(client, 'session_rec_startonly'), { cost_usd: 99 }, 'after re-price');
    return 'backfilled usage and cost survive until a turn is recorded, and are not re-priced';
  });

  await check('the hook fills platform columns only while null', async () => {
    const partial = backfill('session_rec_fill');
    delete partial['model'];
    delete partial['ref'];
    await upsert(client, partial);
    await record(client, stop('session_rec_fill'));
    await record(client, stop('session_rec_fill', { model: 'later', effort_level: 'max' }));
    expectFields(
      await read(client, 'session_rec_fill'),
      { model: 'claude-opus-9', ref: 'ALF-1', effort_level: 'medium', pr_number: 7 },
      'class 3 and 4',
    );
    return 'nulls filled once; stored platform and backfill values untouched';
  });

  await check('the first recorded prompt and skills are frozen', async () => {
    await record(client, stop('session_rec_frozen'));
    await record(client, stop('session_rec_frozen', { prompt: 'a different first', skills: [] }));
    expectFields(
      await read(client, 'session_rec_frozen'),
      {
        prompt: 'ALF-1: recorded',
        skills: [{ path: '.claude/skills/x/SKILL.md', blob_sha: 'blob-hook' }],
      },
      'second stop',
    );
    return 'a later prompt and skills are ignored';
  });

  await check('a later session-start does not move the recorded base', async () => {
    await record(client, sessionStart('session_rec_resumed'));
    await record(client, sessionStart('session_rec_resumed', { base_sha: 'base-later' }));
    expectFields(await read(client, 'session_rec_resumed'), { base_sha: 'base-hook' }, 'base');
    return 'base_sha stays the first one recorded';
  });

  await check('a lost start state leaves base and skills for the backfill', async () => {
    const lost = stop('session_rec_lost', { warnings: ['start_unrecorded'] });
    delete lost['base_sha'];
    delete lost['builder_sha'];
    delete lost['skills'];
    const finals: Row[] = [];
    for (const [index, order] of (['before', 'after'] as const).entries()) {
      const id = `session_rec_lost${String(index)}`;
      if (order === 'before') await upsert(client, backfill(id));
      await record(client, { ...lost, session_id: id });
      if (order === 'after') await upsert(client, backfill(id));
      finals.push({ ...(await read(client, id)), session_id: 'x', session_record: {} });
    }
    const [before, after] = finals;
    if (!before || !after) throw new Error('missing rows');
    expectFields(after, before, 'backfill after');
    expectFields(
      before,
      {
        base_sha: 'base-backfill',
        builder_sha: 'builder-backfill',
        skills: [{ path: '.claude/skills/x/SKILL.md', blob_sha: 'blob-backfill' }],
        prompt: 'ALF-1: recorded',
      },
      'reconstructed fill',
    );
    return 'backfill fills base and skills the hook never saw, in either order';
  });

  await check('a recorded prompt that names no skill keeps its empty list', async () => {
    for (const [index, order] of (['before', 'after'] as const).entries()) {
      const id = `session_rec_noskill${String(index)}`;
      if (order === 'before') await upsert(client, backfill(id));
      await record(client, stop(id, { skills: [] }));
      if (order === 'after') await upsert(client, backfill(id));
      expectFields(await read(client, id), { skills: [] }, `backfill ${order}`);
    }
    return 'the backfill’s guessed skills never replace a recorded empty list';
  });

  await check('a model that turns tiered stops being priced from then on', async () => {
    await append(client, { 'claude-opus-9': OPUS, 'claude-haiku-9': HAIKU });
    const before = await client.query<{ at: string }>(`select clock_timestamp()::text as at`);
    const result = await append(client, { 'claude-opus-9': OPUS }, WRITER, ['claude-haiku-9']);
    if (!result.appended || result.changed.join(',') !== 'claude-haiku-9')
      throw new Error(JSON.stringify(result));
    const byModel = { main: { 'claude-haiku-9': usage() }, subagents: {} };
    const then = await cost(client, byModel, before.rows[0]?.at ?? '');
    const now = await cost(client, byModel, '2999-01-01T00:00:00Z');
    if (then !== 1.91 || now !== undefined)
      throw new Error(`then ${String(then)}, now ${String(now)}`);
    const again = await append(client, { 'claude-opus-9': OPUS }, WRITER, ['claude-haiku-9']);
    if (again.appended) throw new Error('an already-removed model appended again');
    return 'earlier sessions keep the flat price; later ones are unpriced';
  });

  await check('a shorter transcript never lowers recorded usage', async () => {
    await price(client, '2029-01-01T00:00:00Z', { 'claude-opus-9': OPUS });
    await record(client, stop('session_rec_regress'));
    await record(
      client,
      stop('session_rec_regress', {
        output_tokens: 10,
        input_tokens: 1,
        served_model: 'other',
        usage_by_model: { main: {}, subagents: {} },
      }),
    );
    await record(client, stop('session_rec_regress'));
    expectFields(
      await read(client, 'session_rec_regress'),
      {
        output_tokens: 100_000,
        input_tokens: 1_000_000,
        served_model: 'claude-opus-9',
        cost_usd: OPUS_COST,
        warnings: ['transcript_regressed'],
      },
      'after regression',
    );
    return 'stored group and cost kept, warning sticks';
  });

  await check('neither writer drops the other’s warnings', async () => {
    await upsert(client, backfill('session_rec_warn'));
    await record(client, stop('session_rec_warn', { warnings: ['subagents_unreadable'] }));
    expectFields(
      await read(client, 'session_rec_warn'),
      {
        warnings: ['builder_changed_near_start', 'price_unknown', 'subagents_unreadable'],
        cost_usd: undefined,
      },
      'hook write',
    );
    await upsert(client, backfill('session_rec_warn', { warnings: ['story_missing'] }));
    expectFields(
      await read(client, 'session_rec_warn'),
      { warnings: ['price_unknown', 'story_missing', 'subagents_unreadable'] },
      'backfill write',
    );
    await record(client, stop('session_rec_warn'));
    expectFields(
      await read(client, 'session_rec_warn'),
      { warnings: ['price_unknown', 'story_missing'] },
      'clean hook write',
    );
    return 'each writer replaces only its own codes';
  });

  await check('cost uses the rates in effect, or the model’s launch price', async () => {
    const byModel = (model: string): Row => ({ main: { [model]: usage() }, subagents: {} });
    await price(client, '2030-01-01T00:00:00Z', { 'claude-opus-9': OPUS });
    await price(client, '2030-02-01T00:00:00Z', {
      'claude-opus-9': { ...OPUS, out: 40 },
      'claude-haiku-9': HAIKU,
    });
    const cases: [string, string, number | undefined][] = [
      ['claude-opus-9', '2030-01-15T00:00:00Z', OPUS_COST],
      ['claude-opus-9', '2030-02-15T00:00:00Z', OPUS_COST + 2],
      ['claude-opus-9', '2029-06-01T00:00:00Z', OPUS_COST],
      ['claude-haiku-9', '2030-01-15T00:00:00Z', 1.91],
      ['claude-haiku-9-20251001', '2030-02-15T00:00:00Z', 1.91],
      ['claude-opus-9-9', '2030-02-15T00:00:00Z', undefined],
      ['claude-opus-9/fast', '2030-02-15T00:00:00Z', undefined],
    ];
    for (const [model, at, expected] of cases) {
      const got = await cost(client, byModel(model), at);
      if (got !== expected)
        throw new Error(`${model} at ${at}: ${String(got)}, expected ${String(expected)}`);
    }
    const mixed = {
      main: { 'claude-opus-9': usage() },
      subagents: { 'claude-haiku-9': usage() },
    };
    const total = await cost(client, mixed, '2030-01-15T00:00:00Z');
    if (total !== 9.55) throw new Error(`main + subagents cost ${String(total)}`);
    const unpriced = { ...mixed, subagents: { mystery: usage() } };
    if ((await cost(client, unpriced, '2030-01-15T00:00:00Z')) !== undefined)
      throw new Error('a partly unpriced session got a cost');
    return 'in-effect, launch-price, dated-suffix and unpriced cases match by hand';
  });

  await check('append adds an entry only when a rate changed, and keeps old models', async () => {
    const first = await append(client, { 'claude-opus-9': OPUS, 'claude-haiku-9': HAIKU });
    const same = await append(client, {
      'claude-opus-9': { ...OPUS, name: 'Opus, renamed' },
      'claude-haiku-9': HAIKU,
    });
    const changed = await append(client, { 'claude-opus-9': { ...OPUS, out: 25 } });
    if (!first.appended || same.appended || !changed.appended)
      throw new Error(`appended: ${JSON.stringify([first, same, changed])}`);
    if (changed.changed.join(',') !== 'claude-opus-9')
      throw new Error(`changed: ${changed.changed.join(',')}`);
    const { rows } = await client.query<{ n: number; haiku: number }>(
      `select (select count(*)::int from model_price_history) as n,
              (rates->'claude-haiku-9'->>'out')::float8 as haiku
         from model_price_history order by effective_from desc limit 1`,
    );
    if (rows[0]?.n !== 2 || rows[0].haiku !== 5) throw new Error(JSON.stringify(rows[0]));
    return 'two entries; a model absent from a fetch keeps its rates';
  });

  await check('a new price re-prices recorded rows and leaves backfilled ones', async () => {
    await record(client, stop('session_rec_reprice'));
    await upsert(client, backfill('session_rec_backfillonly'));
    expectFields(
      await read(client, 'session_rec_reprice'),
      { cost_usd: undefined, warnings: ['price_unknown'], output_tokens: 100_000 },
      'unpriced',
    );
    const priced = await append(client, { 'claude-opus-9': OPUS });
    if (priced.repriced !== 1) throw new Error(`repriced ${String(priced.repriced)}`);
    expectFields(
      await read(client, 'session_rec_reprice'),
      { cost_usd: OPUS_COST, warnings: [] },
      'priced',
    );
    expectFields(await read(client, 'session_rec_backfillonly'), { cost_usd: 99 }, 'untouched');
    const again = await append(client, { 'claude-opus-9': OPUS });
    if (again.repriced !== 0) throw new Error(`a no-op run re-priced ${String(again.repriced)}`);
    return 'one recorded row priced, the backfill-only row untouched';
  });

  await check('anon reads no price history', async () => {
    await append(client, { 'claude-opus-9': OPUS });
    const { rows } = await asRole(client, 'anon', () =>
      client.query(`select effective_from from model_price_history`),
    );
    if (rows.length > 0) throw new Error('anon can read prices');
    return 'RLS hides the table from anon';
  });

  await reset(client);
  return results;
}
