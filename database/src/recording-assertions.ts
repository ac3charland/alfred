import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

import type { Client } from 'pg';

import { type AssertionResult, asRole, attempt } from './assertions.ts';

/**
 * The session-recording half of the ledger, asserted against real Postgres: the two write RPCs
 * (`record_code_session` for the hook, `upsert_code_sessions` for the backfill) and who owns each
 * column between them, the dated price history, and the cost computed from it. Every check clears
 * the two tables first, so none depends on what an earlier one left behind.
 */

type Role = 'authenticated' | 'service_role';
const ROLES: readonly Role[] = ['authenticated', 'service_role'];

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-4-5';
const SOURCE = 'https://example.com/pricing.md';
// SQL NULL on the wire; a sentinel because this package bans the literal.
const NONE: unknown = JSON.parse('null');

const OPUS_RATES = { name: 'Opus 5.5', in: 4, cw5m: 5, cw1h: 8, read: 0.2, out: 20 };
const HAIKU_RATES = { name: 'Haiku 4.5', in: 1, cw5m: 1.25, cw1h: 2, read: 0.1, out: 5 };
const RATES = { [OPUS]: OPUS_RATES, [HAIKU]: HAIKU_RATES };

/** Main thread on Opus, one subagent on a dated Haiku id. */
const USAGE = {
  main: {
    [OPUS]: {
      requests: 3,
      input: 1000,
      output: 2000,
      cache_read: 300_000,
      cache_write_5m: 4000,
      cache_write_1h: 5000,
      web_search: 1,
    },
  },
  subagents: {
    [`${HAIKU}-20251001`]: {
      requests: 2,
      input: 123,
      output: 456,
      cache_read: 7890,
      cache_write_5m: 111,
      cache_write_1h: 222,
      web_search: 0,
    },
  },
};

/**
 * By hand, in USD per million tokens.
 * Opus: 1000×4 + 4000×5 + 5000×8 + 300000×0.2 + 2000×20 = 164000.
 * Haiku: 123×1 + 111×1.25 + 222×2 + 7890×0.1 + 456×5 = 3774.75.
 * (164000 + 3774.75) / 1e6 = 0.16777475, stored to six places.
 */
const USAGE_COST = '0.167775';

const PROMPT = 'ALF-9: a fixture story\n\nFollow `.claude/skills/implement-spec/SKILL.md`.';
const HOOK_SKILLS = [{ path: '.claude/skills/implement-spec/SKILL.md', blob_sha: 'blob-hook' }];
const BACKFILL_SKILLS = [{ path: '.claude/skills/implement-spec/SKILL.md', blob_sha: 'blob-old' }];

type Row = Record<string, unknown>;

/** The hook's session-start write. */
function startRow(id: string, overrides: Row = {}): Row {
  return {
    event: 'session-start',
    session_id: id,
    repo: 'ac3charland/alfred',
    session_created_at: '2026-10-03T09:12:41.000Z',
    base_sha: 'base-hook',
    builder_sha: 'builder-hook',
    warnings: [],
    ...overrides,
  };
}

/** The hook's end-of-turn write. */
function stopRow(id: string, overrides: Row = {}): Row {
  return {
    event: 'stop',
    session_id: id,
    repo: 'ac3charland/alfred',
    session_created_at: '2026-10-03T09:12:40.000Z',
    prompt: PROMPT,
    skills: HOOK_SKILLS,
    ref: 'ALF-9',
    model: OPUS,
    served_model: OPUS,
    effort_level: 'high',
    input_tokens: 1123,
    output_tokens: 2456,
    cache_read_tokens: 307_890,
    cache_write_tokens: 9333,
    subagent_count: 1,
    usage_by_model: USAGE,
    warnings: [],
    ...overrides,
  };
}

/** A backfill row: every column the session-ledger CLI sends. */
function backfillRow(id: string, overrides: Row = {}): Row {
  return {
    session_id: id,
    repo: 'ac3charland/alfred',
    title: 'ALF-9: a fixture story',
    session_created_at: '2026-10-03T09:12:00.000Z',
    status: 'completed',
    configured_model: OPUS,
    model: 'claude-platform-model',
    served_model: 'claude-platform-served',
    effort_level: 'medium',
    cost_usd: 99,
    input_tokens: 1,
    output_tokens: 999_999,
    cache_read_tokens: 3,
    cache_write_tokens: 4,
    ref: 'ALF-9',
    launch_lane: 'implementation',
    pr_number: 7,
    pr_state: 'merged',
    pr_opened_at: '2026-10-03T10:00:00.000Z',
    pr_merged_at: '2026-10-03T11:00:00.000Z',
    pr_closed_at: '2026-10-03T11:00:00.000Z',
    human_commits_after_open: 0,
    base_sha: 'base-backfill',
    builder_sha: 'builder-backfill',
    prompt: 'a rebuilt guess',
    prompt_source: 'reconstructed',
    spec_path: 'docs/specs/ALF-9.html',
    spec_blob_sha: 'spec-blob',
    skills: BACKFILL_SKILLS,
    warnings: ['builder_changed_near_start'],
    session_record: { id },
    ...overrides,
  };
}

async function clear(client: Client): Promise<void> {
  await client.query('delete from code_sessions');
  await client.query('delete from model_price_history');
}

async function record(client: Client, role: Role, row: Row): Promise<boolean> {
  const { rows } = await asRole(client, role, () =>
    client.query<{ inserted: boolean }>('select * from record_code_session($1::jsonb)', [
      JSON.stringify(row),
    ]),
  );
  const result = rows[0];
  if (!result) throw new Error('record_code_session returned no row');
  return result.inserted;
}

async function backfill(client: Client, role: Role, row: Row): Promise<void> {
  await asRole(client, role, () =>
    client.query('select * from upsert_code_sessions($1::jsonb)', [JSON.stringify([row])]),
  );
}

interface Appended {
  appended: boolean;
  changed: string[];
  repriced: number;
}

async function append(client: Client, role: Role, rates: Row): Promise<Appended> {
  const { rows } = await asRole(client, role, () =>
    client.query<Appended>('select * from append_model_prices($1::jsonb, $2)', [
      JSON.stringify(rates),
      SOURCE,
    ]),
  );
  const result = rows[0];
  if (!result) throw new Error('append_model_prices returned no row');
  return result;
}

/** Put a price table into the history at a chosen instant, to judge lookups by date. */
async function historyEntry(client: Client, effectiveFrom: string, rates: Row): Promise<void> {
  await client.query(
    'insert into model_price_history (effective_from, fetched_at, source, rates) values ($1, $1, $2, $3::jsonb)',
    [effectiveFrom, SOURCE, JSON.stringify(rates)],
  );
}

/** The whole row as JSON, minus the two write stamps that legitimately differ run to run. */
async function stored(client: Client, id: string): Promise<Row> {
  const { rows } = await client.query<{ row: Row }>(
    `select to_jsonb(s) - 'recorded_at' - 'refreshed_at' as row
       from code_sessions s where session_id = $1`,
    [id],
  );
  const row = rows[0]?.row;
  if (!row) throw new Error(`no ledger row for ${id}`);
  return row;
}

function expectColumns(row: Row, expected: Row, label: string): void {
  for (const [column, value] of Object.entries(expected)) {
    // Structural: jsonb hands object keys back in its own order.
    if (!isDeepStrictEqual(row[column], value)) {
      throw new Error(
        `${label}: ${column} is ${JSON.stringify(row[column])}, expected ${JSON.stringify(value)}`,
      );
    }
  }
}

/** `cost_usd` as the column renders it, so six decimal places are compared as text. */
async function costOf(client: Client, id: string): Promise<string | undefined> {
  const { rows } = await client.query<{ cost: string | null }>(
    'select cost_usd::text as cost from code_sessions where session_id = $1',
    [id],
  );
  return rows[0]?.cost ?? undefined;
}

async function expectCost(client: Client, id: string, expected: string | undefined): Promise<void> {
  const cost = await costOf(client, id);
  if (cost !== expected)
    throw new Error(`${id}: cost ${String(cost)}, expected ${String(expected)}`);
}

/** The body the hook's own tests require it to send, and the route's tests require it to take. */
const CONTRACT = JSON.parse(
  readFileSync(
    new URL('../../tools/session-ledger/src/hook/__fixtures__/recorded-row.json', import.meta.url),
    'utf8',
  ),
) as Row;

export async function runRecordingAssertions(client: Client): Promise<AssertionResult[]> {
  const grants = await attempt(
    'the recording and pricing functions are security invoker and executable by authenticated ' +
      'and service_role, and anon reads no prices and records nothing (ALF-310)',
    async () => {
      const functions = [
        'record_code_session',
        'upsert_code_sessions',
        'append_model_prices',
        'model_rates',
        'code_session_cost',
        'code_session_hook_warnings',
        'code_session_warning_set',
        'price_code_sessions',
      ];
      const { rows } = await client.query<{
        name: string;
        secdef: boolean;
        auth_exec: boolean;
        sr_exec: boolean;
      }>(
        `select p.proname as name, p.prosecdef as secdef,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = any($1)`,
        [functions],
      );
      if (rows.length !== functions.length)
        throw new Error(
          `expected ${String(functions.length)} functions, found ${String(rows.length)}`,
        );
      const bad = rows.filter((fn) => fn.secdef || !fn.auth_exec || !fn.sr_exec);
      if (bad.length > 0) throw new Error(`wrong security or grants: ${JSON.stringify(bad)}`);

      await clear(client);
      await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
      const anon = await asRole(client, 'anon', () =>
        client.query('select effective_from from model_price_history'),
      );
      if (anon.rows.length > 0) throw new Error('anon can read the price history');
      let refused = false;
      try {
        await asRole(client, 'anon', () =>
          client.query('select * from record_code_session($1::jsonb)', [
            JSON.stringify(startRow('session_anon')),
          ]),
        );
      } catch {
        refused = true;
      }
      if (!refused) throw new Error('anon recorded a session');
      return 'all invoker and granted; anon sees no prices and cannot record';
    },
  );

  const lookup = await attempt(
    'model_rates reads the entry in effect, gives a later model its launch price, strips only a ' +
      'date suffix, and code_session_cost matches a hand-computed figure (ALF-310)',
    async () => {
      await clear(client);
      await historyEntry(client, '2026-09-01T00:00:00Z', { [OPUS]: OPUS_RATES });
      await historyEntry(client, '2026-10-01T00:00:00Z', {
        [OPUS]: { ...OPUS_RATES, out: 30 },
        [HAIKU]: HAIKU_RATES,
      });

      const out = async (model: string, at: string): Promise<number | undefined> => {
        const { rows } = await client.query<{ rates: { out: number } | null }>(
          'select model_rates($1, $2::timestamptz) as rates',
          [model, at],
        );
        return rows[0]?.rates?.out;
      };
      const cases: [string, string, number | undefined][] = [
        [OPUS, '2026-09-15T00:00:00Z', 20],
        [OPUS, '2026-10-01T00:00:00Z', 30],
        [OPUS, '2026-01-01T00:00:00Z', 20], // before the first fetch: the earliest price
        [HAIKU, '2026-09-15T00:00:00Z', 5], // first priced later: its launch price
        [`${HAIKU}-20251001`, '2026-10-02T00:00:00Z', 5],
        ['claude-opus-5-9', '2026-10-02T00:00:00Z', undefined],
        ['claude-opus-5', '2026-10-02T00:00:00Z', undefined],
        [`${OPUS}/fast`, '2026-10-02T00:00:00Z', undefined],
      ];
      for (const [model, at, expected] of cases) {
        const actual = await out(model, at);
        if (actual !== expected)
          throw new Error(`${model} at ${at}: ${String(actual)}, expected ${String(expected)}`);
      }

      await clear(client);
      await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
      const cost = async (usage?: unknown): Promise<string | null | undefined> => {
        const { rows } = await client.query<{ cost: string | null }>(
          'select code_session_cost($1::jsonb, now())::text as cost',
          [usage === undefined ? NONE : JSON.stringify(usage)],
        );
        return rows[0]?.cost;
      };
      const whole = await cost(USAGE);
      if (whole !== USAGE_COST) throw new Error(`cost ${String(whole)}, expected ${USAGE_COST}`);
      const unpriced = await cost({
        main: USAGE.main,
        subagents: { 'claude-mystery-1': USAGE.main[OPUS] },
      });
      if (unpriced !== null) throw new Error(`an unpriced model gave ${String(unpriced)}`);
      const none = await cost();
      if (none !== null) throw new Error(`no usage gave ${String(none)}`);
      const empty = await cost({ main: {}, subagents: {} });
      if (Number(empty) !== 0) throw new Error(`empty usage gave ${String(empty)}`);
      return `8 lookups; cost ${USAGE_COST} across five token classes, null when unpriced`;
    },
  );

  const appending = await attempt(
    'append_model_prices appends only on a rate change, keeps a missing model, and re-prices ' +
      'recorded rows only (ALF-310)',
    async () => {
      for (const role of ROLES) {
        await clear(client);
        await record(client, role, stopRow('session_priced'));
        await backfill(client, role, backfillRow('session_backfillonly', { cost_usd: 42 }));
        const unpriced = await stored(client, 'session_priced');
        expectColumns(
          unpriced,
          { cost_usd: NONE, warnings: ['price_unknown'] },
          `${role} unpriced`,
        );

        const first = await append(client, role, { [OPUS]: OPUS_RATES });
        if (!first.appended || first.changed.join(',') !== OPUS || first.repriced !== 0)
          throw new Error(`${role} first append: ${JSON.stringify(first)}`);

        const second = await append(client, role, RATES);
        if (!second.appended || second.changed.join(',') !== HAIKU || second.repriced !== 1)
          throw new Error(`${role} second append: ${JSON.stringify(second)}`);
        await expectCost(client, 'session_priced', USAGE_COST);
        expectColumns(await stored(client, 'session_priced'), { warnings: [] }, `${role} priced`);
        await expectCost(client, 'session_backfillonly', '42.000000');

        // Same numbers, spelled with a trailing zero and a new display name: nothing changed.
        const same = await append(client, role, {
          [OPUS]: { ...OPUS_RATES, name: 'Claude Opus 5.5', read: 0.2 },
        });
        if (same.appended || same.changed.length > 0 || same.repriced !== 0)
          throw new Error(`${role} identical rates: ${JSON.stringify(same)}`);

        const moved = await append(client, role, { [OPUS]: { ...OPUS_RATES, out: 30 } });
        if (!moved.appended || moved.changed.join(',') !== OPUS)
          throw new Error(`${role} changed price: ${JSON.stringify(moved)}`);
        const { rows } = await client.query<{ entries: number; haiku: number; source: string }>(
          `select (select count(*) from model_price_history)::int as entries,
                  (rates -> $1 ->> 'out')::float8 as haiku, source
             from model_price_history order by effective_from desc limit 1`,
          [HAIKU],
        );
        const latest = rows[0];
        if (latest?.entries !== 3 || latest.haiku !== 5 || latest.source !== SOURCE)
          throw new Error(`${role} history: ${JSON.stringify(latest)}`);
      }
      return 'appended on change only; absent model kept; only recorded rows re-priced';
    },
  );

  const recording = await attempt(
    'record_code_session writes a row per turn: cost priced server-side, prompt and skills frozen ' +
      'after the first write, base only from session-start (ALF-310)',
    async () => {
      for (const role of ROLES) {
        await clear(client);
        await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
        const id = 'session_turns';

        if (!(await record(client, role, startRow(id))))
          throw new Error(`${role}: the first write did not report an insert`);
        const started = await stored(client, id);
        expectColumns(
          started,
          {
            base_sha: 'base-hook',
            builder_sha: 'builder-hook',
            prompt: NONE,
            prompt_source: NONE,
            cost_usd: NONE,
            warnings: [],
          },
          `${role} start`,
        );

        // A stop repeats the starting commit, and can never move the recorded one.
        const again = await record(
          client,
          role,
          stopRow(id, { base_sha: 'base-later', cost_usd: 1234 }),
        );
        if (again) throw new Error(`${role}: the second write reported an insert`);
        const first = await stored(client, id);
        expectColumns(
          first,
          {
            base_sha: 'base-hook',
            prompt: PROMPT,
            prompt_source: 'recorded',
            skills: HOOK_SKILLS,
            ref: 'ALF-9',
            model: OPUS,
            served_model: OPUS,
            effort_level: 'high',
            input_tokens: 1123,
            output_tokens: 2456,
            cache_read_tokens: 307_890,
            cache_write_tokens: 9333,
            subagent_count: 1,
            usage_by_model: USAGE,
            session_created_at: started['session_created_at'],
            warnings: [],
          },
          `${role} first stop`,
        );
        await expectCost(client, id, USAGE_COST);

        await record(
          client,
          role,
          stopRow(id, {
            prompt: 'a later message',
            skills: [],
            ref: 'ALF-10',
            model: HAIKU,
            effort_level: 'low',
            served_model: HAIKU,
            output_tokens: 3000,
            subagent_count: 2,
          }),
        );
        expectColumns(
          await stored(client, id),
          {
            prompt: PROMPT,
            skills: HOOK_SKILLS,
            ref: 'ALF-9',
            model: OPUS,
            effort_level: 'high',
            served_model: HAIKU,
            output_tokens: 3000,
            subagent_count: 2,
          },
          `${role} second stop`,
        );

        // A shorter transcript keeps the stored usage, and the warning sticks.
        await record(client, role, stopRow(id, { output_tokens: 10, input_tokens: 1 }));
        await record(client, role, stopRow(id, { output_tokens: 4000 }));
        expectColumns(
          await stored(client, id),
          { output_tokens: 4000, warnings: ['transcript_regressed'] },
          `${role} after growth`,
        );
        await record(client, role, stopRow(id, { output_tokens: 5, input_tokens: 1 }));
        expectColumns(
          await stored(client, id),
          { output_tokens: 4000, input_tokens: 1123, warnings: ['transcript_regressed'] },
          `${role} regressed`,
        );
        await expectCost(client, id, USAGE_COST);

        // A start firing again on a recorded row must not move the starting commit.
        await record(client, role, startRow(id, { base_sha: 'base-reprovisioned' }));
        expectColumns(
          await stored(client, id),
          { base_sha: 'base-hook', output_tokens: 4000 },
          `${role} restart`,
        );
        await expectCost(client, id, USAGE_COST);

        // An unpriced model: NONE cost, the warning, tokens intact.
        await record(
          client,
          role,
          stopRow('session_mystery', {
            usage_by_model: { main: { 'claude-mystery-1': USAGE.main[OPUS] }, subagents: {} },
          }),
        );
        expectColumns(
          await stored(client, 'session_mystery'),
          { cost_usd: NONE, output_tokens: 2456, warnings: ['price_unknown'] },
          `${role} unpriced`,
        );
      }
      return 'insert flag, frozen prompt, server-side cost, regression guard and price_unknown hold';
    },
  );

  const orderings = await attempt(
    'the final row is the same whether the backfill runs before, between or after the hook’s ' +
      'writes, and neither RPC drops the other’s warnings (ALF-310)',
    async () => {
      const scenarios: { name: string; start: Row | undefined; stop: Row; expected: Row }[] = [
        {
          name: 'a recorded start',
          start: startRow('session_order'),
          stop: stopRow('session_order', { warnings: ['subagents_unreadable'] }),
          expected: {
            base_sha: 'base-hook',
            builder_sha: 'builder-hook',
            skills: HOOK_SKILLS,
            warnings: ['builder_changed_near_start', 'subagents_unreadable'],
          },
        },
        {
          name: 'no builder in the history',
          start: startRow('session_order', { builder_sha: NONE }),
          stop: stopRow('session_order'),
          expected: { base_sha: 'base-hook', builder_sha: 'builder-backfill' },
        },
        {
          name: 'an unrecorded start',
          start: undefined,
          stop: {
            ...stopRow('session_order', { warnings: ['start_unrecorded'] }),
            skills: undefined,
          },
          expected: {
            base_sha: 'base-backfill',
            builder_sha: 'builder-backfill',
            skills: BACKFILL_SKILLS,
            warnings: ['builder_changed_near_start', 'start_unrecorded'],
          },
        },
      ];

      for (const role of ROLES) {
        for (const scenario of scenarios) {
          const hook = [scenario.start, scenario.stop].filter((row) => row !== undefined);
          const finals: Row[] = [];
          for (let position = 0; position <= hook.length; position += 1) {
            await clear(client);
            await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
            for (const [index, row] of hook.entries()) {
              if (index === position) {
                await backfill(client, role, backfillRow('session_order'));
              }
              await record(client, role, row);
            }
            if (position === hook.length) {
              await backfill(client, role, backfillRow('session_order'));
            }
            finals.push(await stored(client, 'session_order'));
          }

          const label = `${role}, ${scenario.name}`;
          const [before] = finals;
          if (!before) throw new Error(`${label}: no orderings ran`);
          for (const [position, final] of finals.entries()) {
            expectColumns(final, before, `${label}, backfill at ${String(position)}`);
          }
          expectColumns(
            before,
            {
              // Class 1: the hook's.
              input_tokens: 1123,
              output_tokens: 2456,
              cache_read_tokens: 307_890,
              cache_write_tokens: 9333,
              served_model: OPUS,
              subagent_count: 1,
              usage_by_model: USAGE,
              // Class 2: recorded wins.
              prompt: PROMPT,
              prompt_source: 'recorded',
              // Class 3: the platform's.
              model: 'claude-platform-model',
              effort_level: 'medium',
              ref: 'ALF-9',
              // Class 4: the backfill's.
              title: 'ALF-9: a fixture story',
              pr_number: 7,
              pr_state: 'merged',
              launch_lane: 'implementation',
              spec_blob_sha: 'spec-blob',
              ...scenario.expected,
            },
            label,
          );
          await expectCost(client, 'session_order', USAGE_COST);
        }
      }
      return 'three scenarios, every ordering, both roles: identical rows';
    },
  );

  const gaps = await attempt(
    'on a recorded row the backfill fills what the hook never saw and never erases with a null ' +
      '(ALF-310)',
    async () => {
      for (const role of ROLES) {
        await clear(client);
        await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
        // A session that only ever started: the backfill's usage and cost are all there is.
        await record(client, role, startRow('session_startonly'));
        await backfill(client, role, backfillRow('session_startonly'));
        expectColumns(
          await stored(client, 'session_startonly'),
          { output_tokens: 999_999, served_model: 'claude-platform-served', base_sha: 'base-hook' },
          `${role} start only`,
        );
        await append(client, role, { [OPUS]: { ...OPUS_RATES, out: 30 } });
        await expectCost(client, 'session_startonly', '99.000000');

        // A backfill that couldn't read the session record sends nulls for the platform columns.
        await record(client, role, stopRow('session_nulls'));
        await backfill(
          client,
          role,
          backfillRow('session_nulls', {
            session_created_at: NONE,
            model: NONE,
            effort_level: NONE,
            ref: NONE,
            prompt: NONE,
            prompt_source: NONE,
            base_sha: NONE,
            builder_sha: NONE,
            skills: [],
          }),
        );
        expectColumns(
          await stored(client, 'session_nulls'),
          {
            model: OPUS,
            effort_level: 'high',
            ref: 'ALF-9',
            prompt: PROMPT,
            skills: HOOK_SKILLS,
            subagent_count: 1,
          },
          `${role} nulls`,
        );
        const { rows } = await client.query<{ created: boolean }>(
          `select session_created_at is not null as created from code_sessions
            where session_id = 'session_nulls'`,
        );
        if (rows[0]?.created !== true) throw new Error(`${role}: session_created_at was erased`);
      }
      for (const role of ROLES) {
        await clear(client);
        await historyEntry(client, '2026-09-01T00:00:00Z', RATES);

        // A stop whose transcript it couldn't read carries no usage: the backfill's stands.
        const {
          input_tokens: _in,
          output_tokens: _out,
          cache_read_tokens: _read,
          cache_write_tokens: _write,
          subagent_count: _agents,
          usage_by_model: _usage,
          served_model: _served,
          ...unreadable
        } = stopRow('session_unreadable');
        await record(client, role, unreadable);
        await backfill(client, role, backfillRow('session_unreadable'));
        expectColumns(
          await stored(client, 'session_unreadable'),
          { output_tokens: 999_999, served_model: 'claude-platform-served', usage_by_model: NONE },
          `${role} usage-less stop`,
        );
        await expectCost(client, 'session_unreadable', '99.000000');

        // The session-start write never arrived; the stop repeats what it saw, and that beats a
        // reconstruction whichever lands first.
        for (const id of ['session_healed_before', 'session_healed_after']) {
          const stop = stopRow(id, { base_sha: 'base-hook', builder_sha: 'builder-hook' });
          if (id === 'session_healed_before') await backfill(client, role, backfillRow(id));
          await record(client, role, stop);
          if (id === 'session_healed_after') await backfill(client, role, backfillRow(id));
          expectColumns(
            await stored(client, id),
            { base_sha: 'base-hook', builder_sha: 'builder-hook' },
            `${role} ${id}`,
          );
        }

        // Start state lost mid-session: the prompt was already recorded with a start, so its
        // empty skills list is what the session saw and no backfill may fill it.
        await record(client, role, startRow('session_moved'));
        await record(client, role, stopRow('session_moved', { skills: [] }));
        const { skills: _skills, ...later } = stopRow('session_moved', {
          warnings: ['start_unrecorded'],
        });
        await record(client, role, later);
        await backfill(client, role, backfillRow('session_moved'));
        expectColumns(
          await stored(client, 'session_moved'),
          { skills: [], warnings: ['builder_changed_near_start'] },
          `${role} start state lost`,
        );

        // A price change between the two clocks' start times: the backfill moves
        // session_created_at, so the cost must follow it in either order.
        await clear(client);
        await historyEntry(client, '2026-09-01T00:00:00Z', RATES);
        await historyEntry(client, '2026-10-03T09:12:20Z', {
          ...RATES,
          [OPUS]: { ...OPUS_RATES, out: 30 },
        });
        const costs: (string | undefined)[] = [];
        for (const id of ['session_priced_before', 'session_priced_after']) {
          if (id === 'session_priced_before') await backfill(client, role, backfillRow(id));
          await record(client, role, stopRow(id));
          if (id === 'session_priced_after') await backfill(client, role, backfillRow(id));
          costs.push(await costOf(client, id));
        }
        if (costs[0] !== USAGE_COST || costs[1] !== USAGE_COST) {
          throw new Error(`${role}: cost depends on write order: ${costs.join(' vs ')}`);
        }
      }
      await clear(client);
      return 'backfill fills only what the hook never saw; null platform values erase nothing';
    },
  );

  const contract = await attempt(
    'record_code_session stores every field of the hook’s contract body (ALF-310)',
    async () => {
      await clear(client);
      await record(client, 'service_role', CONTRACT);
      const { event: _event, session_created_at: _at, warnings: _none, ...columns } = CONTRACT;
      const row = await stored(client, String(CONTRACT['session_id']));
      expectColumns(row, columns, 'contract');
      await clear(client);
      return `${String(Object.keys(columns).length)} columns stored as sent`;
    },
  );

  return [grants, lookup, appending, recording, orderings, gaps, contract];
}
