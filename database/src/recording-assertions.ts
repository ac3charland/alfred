import type { Client } from 'pg';

import { type AssertionResult, asRole, attempt } from './assertions.ts';

/**
 * The recording hook's half of the coding-session ledger (ALF-310): `record_code_session`, the
 * amended `upsert_code_sessions`, and the price history that costs recorded usage. These are the
 * rules no route or client can bypass, so this suite is where they are pinned.
 */

type Row = Record<string, unknown>;

/** Columns that legitimately differ between two otherwise-identical rows. */
const VOLATILE = ['session_id', 'recorded_at', 'refreshed_at'] as const;

const OPUS_RATES = { name: 'Claude Opus 5.5', in: 4, cw5m: 5, cw1h: 8, read: 0.2, out: 20 };
const HAIKU_RATES = { name: 'Claude Haiku 4.5', in: 1, cw5m: 1.25, cw1h: 2, read: 0.1, out: 5 };

/** One model's usage, every token class named. */
function usage(over: Partial<Record<string, number>> = {}): Record<string, number> {
  return {
    requests: 1,
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    web_search: 0,
    ...over,
  };
}

async function record(client: Client, row: Row, role = 'service_role'): Promise<boolean> {
  const { rows } = await asRole(client, role, () =>
    client.query<{ inserted: boolean }>(`select * from record_code_session($1::jsonb)`, [
      JSON.stringify(row),
    ]),
  );
  return rows[0]?.inserted ?? false;
}

async function upsert(client: Client, rows: Row[]): Promise<void> {
  await asRole(client, 'service_role', () =>
    client.query(`select * from upsert_code_sessions($1::jsonb)`, [JSON.stringify(rows)]),
  );
}

async function append(
  client: Client,
  rates: Row,
  role = 'service_role',
): Promise<{ appended: boolean; changed: string[]; repriced: number }> {
  const { rows } = await asRole(client, role, () =>
    client.query<{ appended: boolean; changed: string[]; repriced: number }>(
      `select * from append_model_prices($1::jsonb, 'https://example.test/pricing.md')`,
      [JSON.stringify(rates)],
    ),
  );
  const result = rows[0];
  if (!result) throw new Error('append_model_prices returned no row');
  return result;
}

/** The whole row as JSON, numerics as numbers. */
async function read(client: Client, id: string): Promise<Row> {
  const { rows } = await client.query<{ row: Row }>(
    `select to_jsonb(s) as row from code_sessions s where session_id = $1`,
    [id],
  );
  const row = rows[0]?.row;
  if (!row) throw new Error(`no ledger row for ${id}`);
  return row;
}

function stable(row: Row): string {
  const copy = { ...row };
  for (const key of VOLATILE) Reflect.deleteProperty(copy, key);
  // jsonb stores keys in one canonical order, so every row serialises its columns alike.
  return JSON.stringify(copy);
}

async function cleanup(client: Client): Promise<void> {
  await client.query(`delete from code_sessions where session_id like 'session_rec%'`);
  await client.query(`delete from model_price_history`);
}

async function seedPrices(client: Client, at: string, rates: Row): Promise<void> {
  await client.query(
    `insert into model_price_history (effective_from, fetched_at, source, rates)
     values ($1, $1, 'fixture', $2::jsonb)`,
    [at, JSON.stringify(rates)],
  );
}

function expect(condition: boolean, message: () => string): void {
  if (!condition) throw new Error(message());
}

export async function runRecordingAssertions(client: Client): Promise<AssertionResult[]> {
  const grants = await attempt(
    'the recording and pricing functions are security invoker and executable by authenticated ' +
      'and service_role, and anon reads no price history (ALF-310)',
    async () => {
      const names = [
        'record_code_session',
        'append_model_prices',
        'model_rates',
        'code_session_cost',
        'upsert_code_sessions',
      ];
      const { rows } = await client.query<{
        proname: string;
        secdef: boolean;
        auth_exec: boolean;
        sr_exec: boolean;
      }>(
        `select p.proname, p.prosecdef as secdef,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = any($1)`,
        [names],
      );
      expect(
        rows.length === names.length,
        () => `found ${JSON.stringify(rows.map((r) => r.proname))}`,
      );
      for (const fn of rows) {
        expect(!fn.secdef, () => `${fn.proname} is security definer`);
        expect(
          fn.auth_exec && fn.sr_exec,
          () => `${fn.proname} lacks EXECUTE: ${JSON.stringify(fn)}`,
        );
      }
      try {
        await seedPrices(client, '2026-01-01T00:00:00Z', { 'claude-opus-5-5': OPUS_RATES });
        const anon = await asRole(client, 'anon', () =>
          client.query(`select * from model_price_history`),
        );
        expect(anon.rows.length === 0, () => 'anon can read model_price_history');
        // The owner's session can drive both writes end to end.
        await record(
          client,
          { event: 'session-start', session_id: 'session_rec_grant', repo: 'a/b', warnings: [] },
          'authenticated',
        );
        await append(client, { 'claude-opus-5-5': { ...OPUS_RATES, out: 21 } }, 'authenticated');
      } finally {
        await cleanup(client);
      }
      return `${String(rows.length)} functions invoker-run and granted; anon sees no price rows`;
    },
  );

  const lookup = await attempt(
    'model_rates reads the entry in effect, applies a launch price back, strips only a snapshot ' +
      'date, and code_session_cost matches a hand-computed total to 6 decimals (ALF-310)',
    async () => {
      try {
        const early = { 'claude-opus-5-5': OPUS_RATES, 'claude-opus-5': { ...OPUS_RATES, in: 5 } };
        const later = {
          ...early,
          'claude-opus-5-5': { ...OPUS_RATES, in: 3 },
          'claude-haiku-4-5': HAIKU_RATES,
        };
        await seedPrices(client, '2026-01-01T00:00:00Z', early);
        await seedPrices(client, '2026-06-01T00:00:00Z', later);
        const rate = async (model: string, at?: string): Promise<unknown> => {
          const { rows } = await asRole(client, 'authenticated', () =>
            client.query<{ r: Row | null }>(`select model_rates($1, $2) as r`, [model, at]),
          );
          return rows[0]?.r?.['in'];
        };
        const cases: [string, string | undefined, unknown][] = [
          ['claude-opus-5-5', '2026-03-01T00:00:00Z', 4],
          ['claude-opus-5-5', '2026-07-01T00:00:00Z', 3],
          ['claude-opus-5-5', undefined, 3],
          ['claude-haiku-4-5-20251001', '2026-03-01T00:00:00Z', 1],
          ['claude-opus-5-9', '2026-07-01T00:00:00Z', undefined],
          ['claude-opus-5-5/fast', '2026-07-01T00:00:00Z', undefined],
        ];
        for (const [model, at, want] of cases) {
          const got = await rate(model, at);
          expect(
            got === want,
            () => `model_rates(${model}, ${String(at)}) = ${String(got)}, want ${String(want)}`,
          );
        }

        const cost = async (value?: Row): Promise<string | undefined> => {
          const { rows } = await client.query<{ c: string | null }>(
            `select code_session_cost($1::jsonb, '2026-03-01T00:00:00Z') as c`,
            [value === undefined ? undefined : JSON.stringify(value)],
          );
          return rows[0]?.c ?? undefined;
        };
        // (4·1234 + 5·5678 + 8·910 + 0.2·1000003 + 20·4321 + 1·100 + 5·1000 + 0.1·10000) / 10⁶
        //   = 333126.6 / 10⁶ → 0.333127
        const priced = await cost({
          main: {
            'claude-opus-5-5': usage({
              input: 1234,
              cache_write_5m: 5678,
              cache_write_1h: 910,
              cache_read: 1_000_003,
              output: 4321,
            }),
          },
          subagents: {
            'claude-haiku-4-5-20251001': usage({ input: 100, output: 1000, cache_read: 10_000 }),
          },
        });
        expect(priced === '0.333127', () => `cost was ${String(priced)}, want 0.333127`);
        const unpriced = await cost({
          main: { 'claude-opus-5-5': usage({ output: 10 }) },
          subagents: { 'claude-opus-5-5/fast': usage({ output: 10 }) },
        });
        expect(unpriced === undefined, () => `an unpriced model still cost ${String(unpriced)}`);
        expect((await cost()) === undefined, () => 'null usage was priced');
      } finally {
        await cleanup(client);
      }
      return 'six lookups and three costs as specified';
    },
  );

  const appendResult = await attempt(
    'append_model_prices appends only on a change, keeps an absent model, and re-prices only ' +
      'recorded rows, dropping price_unknown once a model is priced (ALF-310)',
    async () => {
      try {
        const first = await append(client, { 'claude-opus-5-5': OPUS_RATES });
        expect(first.appended && first.changed.join(',') === 'claude-opus-5-5', () =>
          JSON.stringify(first),
        );
        const same = await append(client, {
          'claude-opus-5-5': { ...OPUS_RATES, name: 'renamed' },
        });
        expect(
          !same.appended && same.repriced === 0,
          () => `identical rates appended: ${JSON.stringify(same)}`,
        );

        // A recorded session using a model the history lacks: tokens kept, cost null, warned.
        await record(client, {
          event: 'stop',
          session_id: 'session_rec_price',
          repo: 'a/b',
          session_created_at: '2026-01-02T00:00:00Z',
          output_tokens: 1_000_000,
          usage_by_model: {
            main: { 'claude-opus-5-5': usage({ output: 1_000_000 }) },
            subagents: { 'claude-haiku-4-5-20251001': usage({ output: 1_000_000 }) },
          },
          warnings: [],
        });
        const unknown = await read(client, 'session_rec_price');
        expect(
          unknown['cost_usd'] === null &&
            JSON.stringify(unknown['warnings']) === '["price_unknown"]' &&
            unknown['output_tokens'] === 1_000_000,
          () => `unpriced row: ${JSON.stringify(unknown)}`,
        );
        // A backfill-only row is never re-priced.
        await upsert(client, [{ session_id: 'session_rec_backfill', repo: 'a/b', cost_usd: 5.5 }]);

        const added = await append(client, { 'claude-haiku-4-5': HAIKU_RATES });
        expect(
          added.appended && added.repriced === 1,
          () => `adding a model: ${JSON.stringify(added)}`,
        );
        const priced = await read(client, 'session_rec_price');
        expect(
          priced['cost_usd'] === 25 && JSON.stringify(priced['warnings']) === '[]',
          () => `re-priced row: ${JSON.stringify(priced)}`,
        );
        const backfill = await read(client, 'session_rec_backfill');
        expect(
          backfill['cost_usd'] === 5.5,
          () => `backfill row re-priced: ${JSON.stringify(backfill)}`,
        );

        const { rows } = await client.query<{ n: number; latest: Row }>(
          `select count(*)::int as n,
                  (select rates from model_price_history order by effective_from desc limit 1) as latest
             from model_price_history`,
        );
        const history = rows[0];
        expect(
          history?.n === 2 && history.latest['claude-opus-5-5'] !== undefined,
          () => `history after a fetch without opus: ${JSON.stringify(history)}`,
        );
        const changedPrice = await append(client, {
          'claude-opus-5-5': { ...OPUS_RATES, out: 10 },
        });
        expect(
          changedPrice.appended && changedPrice.changed.join(',') === 'claude-opus-5-5',
          () => `one changed price: ${JSON.stringify(changedPrice)}`,
        );
        // The session ran before the change, so it keeps the rates in effect when it happened.
        const repriced = await read(client, 'session_rec_price');
        expect(
          repriced['cost_usd'] === 25,
          () => `after a price change: ${JSON.stringify(repriced)}`,
        );
      } finally {
        await cleanup(client);
      }
      return 'identical → no entry; a new model → one entry and the row priced; backfill row untouched';
    },
  );

  const hookRules = await attempt(
    'record_code_session freezes the first prompt, fills platform columns only while null, ' +
      'guards usage monotonically, ignores class-4 and cost keys, and merges warnings (ALF-310)',
    async () => {
      try {
        await seedPrices(client, '2026-01-01T00:00:00Z', { 'claude-opus-5-5': OPUS_RATES });
        const id = 'session_rec_rules';
        const stop = (over: Row): Row => ({
          event: 'stop',
          session_id: id,
          repo: 'a/b',
          warnings: [],
          ...over,
        });
        await upsert(client, [
          {
            session_id: id,
            repo: 'a/b',
            title: 'Backfilled',
            pr_state: 'open',
            model: 'claude-opus-5',
            warnings: ['no_pr'],
          },
        ]);
        const inserted = await record(
          client,
          stop({
            prompt: 'ALF-9: first',
            skills: [{ path: '.claude/skills/jest/SKILL.md', blob_sha: 'x' }],
            ref: 'ALF-9',
            model: 'claude-opus-5-5',
            effort_level: 'medium',
            output_tokens: 1_000_000,
            usage_by_model: {
              main: { 'claude-opus-5-5': usage({ output: 1_000_000 }) },
              subagents: {},
            },
            title: 'hook title',
            pr_state: 'merged',
            cost_usd: 999,
            prompt_source: 'reconstructed',
            warnings: ['start_unrecorded'],
          }),
        );
        expect(!inserted, () => 'an existing row reported inserted');
        const one = await read(client, id);
        expect(
          one['prompt'] === 'ALF-9: first' &&
            one['prompt_source'] === 'recorded' &&
            one['model'] === 'claude-opus-5' &&
            one['effort_level'] === 'medium' &&
            one['title'] === 'Backfilled' &&
            one['pr_state'] === 'open' &&
            one['cost_usd'] === 20 &&
            JSON.stringify(one['warnings']) === '["no_pr","start_unrecorded"]',
          () => `after the first stop: ${JSON.stringify(one)}`,
        );

        // A later stop: a different first message and fewer output tokens.
        await record(
          client,
          stop({
            prompt: 'something else',
            skills: [],
            output_tokens: 10,
            usage_by_model: { main: { 'claude-opus-5-5': usage({ output: 10 }) }, subagents: {} },
          }),
        );
        const two = await read(client, id);
        expect(
          two['prompt'] === 'ALF-9: first' &&
            JSON.stringify(two['skills']) === JSON.stringify(one['skills']) &&
            two['output_tokens'] === 1_000_000 &&
            two['cost_usd'] === 20 &&
            JSON.stringify(two['warnings']) === '["no_pr","transcript_regressed"]',
          () => `after a regressed stop: ${JSON.stringify(two)}`,
        );

        // The backfill replaces its own codes and keeps recording's; regressed sticks.
        await upsert(client, [{ session_id: id, repo: 'a/b', warnings: ['extra_prs'] }]);
        await record(
          client,
          stop({
            output_tokens: 2_000_000,
            usage_by_model: {
              main: { 'claude-opus-5-5': usage({ output: 2_000_000 }) },
              subagents: {},
            },
          }),
        );
        const three = await read(client, id);
        expect(
          three['output_tokens'] === 2_000_000 &&
            three['cost_usd'] === 40 &&
            JSON.stringify(three['warnings']) === '["extra_prs","transcript_regressed"]',
          () => `after a growing stop: ${JSON.stringify(three)}`,
        );
      } finally {
        await cleanup(client);
      }
      return 'prompt frozen; class 3 kept; regressed usage kept and flagged; warnings merged both ways';
    },
  );

  const orders = await attempt(
    'the final ledger row is identical whether the backfill runs before, between or after the ' +
      "hook's writes (ALF-310)",
    async () => {
      try {
        await seedPrices(client, '2026-01-01T00:00:00Z', {
          'claude-opus-5-5': OPUS_RATES,
          'claude-haiku-4-5': HAIKU_RATES,
        });
        const backfill: Row = {
          repo: 'ac3charland/alfred',
          title: 'ALF-1: a story',
          session_created_at: '2026-10-03T09:12:40Z',
          status: 'SESSION_STATUS_BUCKET_COMPLETED',
          configured_model: 'claude-opus-5-5',
          model: 'claude-opus-5-5',
          served_model: 'claude-opus-5-5',
          effort_level: 'high',
          cost_usd: 99,
          input_tokens: 9,
          output_tokens: 999_999,
          cache_read_tokens: 9,
          cache_write_tokens: 9,
          ref: 'ALF-1',
          launch_lane: 'implementation',
          pr_number: 7,
          pr_state: 'merged',
          base_sha: 'base-rebuilt',
          builder_sha: 'builder-rebuilt',
          prompt: 'a rebuilt guess',
          prompt_source: 'reconstructed',
          skills: [{ path: '.claude/skills/rebuilt/SKILL.md', blob_sha: 'r' }],
          warnings: ['builder_changed_near_start'],
          session_record: { id: 'x' },
        };
        const start: Row = {
          event: 'session-start',
          repo: 'ac3charland/alfred',
          base_sha: 'base-hook',
          // builder_sha absent: the commit is outside the shallow clone's history.
          session_created_at: '2026-10-03T09:13:00Z',
          warnings: [],
        };
        const turn = (output: number, prompt: string, warnings: string[]): Row => ({
          event: 'stop',
          repo: 'ac3charland/alfred',
          prompt,
          skills: [{ path: '.claude/skills/hook/SKILL.md', blob_sha: 'h' }],
          ref: 'ALF-1',
          model: 'claude-opus-5-5',
          served_model: 'claude-opus-5-5',
          effort_level: 'medium',
          input_tokens: output,
          output_tokens: output,
          cache_read_tokens: output,
          cache_write_tokens: output,
          subagent_count: 1,
          usage_by_model: {
            main: { 'claude-opus-5-5': usage({ input: output, output }) },
            subagents: { 'claude-haiku-4-5-20251001': usage({ output }) },
          },
          warnings,
        });
        const steps = {
          B: (id: string) => upsert(client, [{ ...backfill, session_id: id }]),
          S: (id: string) => record(client, { ...start, session_id: id }),
          T1: (id: string) =>
            record(client, { ...turn(100, 'ALF-1: as sent', []), session_id: id }),
          T2: (id: string) =>
            record(client, {
              ...turn(200, 'a later message', ['subagents_unreadable']),
              session_id: id,
            }),
        };
        const sequences = {
          session_rec_before: ['B', 'S', 'T1', 'T2'],
          session_rec_between: ['S', 'T1', 'B', 'T2'],
          session_rec_after: ['S', 'T1', 'T2', 'B'],
        } as const;
        for (const [id, sequence] of Object.entries(sequences)) {
          for (const step of sequence) await steps[step](id);
        }
        const finals = await Promise.all(Object.keys(sequences).map((id) => read(client, id)));
        const [first] = finals;
        if (!first) throw new Error('no rows');
        for (const row of finals) {
          expect(
            stable(row) === stable(first),
            () => `rows differ:\n${stable(first)}\n${stable(row)}`,
          );
        }
        expect(
          first['prompt'] === 'ALF-1: as sent' &&
            first['prompt_source'] === 'recorded' &&
            first['base_sha'] === 'base-hook' &&
            first['builder_sha'] === 'builder-rebuilt' &&
            first['effort_level'] === 'high' &&
            first['session_created_at'] === '2026-10-03T09:12:40+00:00' &&
            first['output_tokens'] === 200 &&
            first['pr_state'] === 'merged' &&
            JSON.stringify(first['warnings']) ===
              '["builder_changed_near_start","subagents_unreadable"]',
          () => `unexpected final row: ${JSON.stringify(first)}`,
        );
        // 4·200 + 20·200 + 5·200 = 5800 → 0.0058
        expect(first['cost_usd'] === 0.0058, () => `cost ${String(first['cost_usd'])}`);
      } finally {
        await cleanup(client);
      }
      return 'three orderings converge on one row; recorded classes 1–2 kept, PR fields filled';
    },
  );

  const startOnly = await attempt(
    "a session whose turns were never recorded keeps the backfill's tokens and cost, and a " +
      'second session-start never moves the recorded start commit (ALF-310)',
    async () => {
      try {
        await seedPrices(client, '2026-01-01T00:00:00Z', { 'claude-opus-5-5': OPUS_RATES });
        const start = (id: string, base: string): Row => ({
          event: 'session-start',
          session_id: id,
          repo: 'a/b',
          base_sha: base,
          session_created_at: '2026-10-03T09:13:00Z',
          warnings: [],
        });
        const backfill = (id: string): Row => ({
          session_id: id,
          repo: 'a/b',
          session_created_at: '2026-10-03T09:12:40Z',
          output_tokens: 100,
          served_model: 'x',
          cost_usd: 7.5,
        });
        // Start recorded, every Stop lost: the backfill's usage fills in, whichever came first.
        await record(client, start('session_rec_s1', 'base-1'));
        await upsert(client, [backfill('session_rec_s1')]);
        await upsert(client, [backfill('session_rec_s2')]);
        await record(client, start('session_rec_s2', 'base-1'));
        for (const id of ['session_rec_s1', 'session_rec_s2']) {
          const row = await read(client, id);
          expect(
            row['output_tokens'] === 100 && row['cost_usd'] === 7.5 && row['served_model'] === 'x',
            () => `${id} lost the backfill's usage: ${JSON.stringify(row)}`,
          );
        }
        // A re-provisioned container firing startup again sees a later HEAD; the first start wins.
        await record(client, start('session_rec_s1', 'base-2'));
        const again = await read(client, 'session_rec_s1');
        expect(again['base_sha'] === 'base-1', () => `base moved: ${String(again['base_sha'])}`);
        // A price appended later leaves a backfill cost on an unrecorded-usage row alone.
        await append(client, { 'claude-opus-5-5': { ...OPUS_RATES, out: 30 } });
        const after = await read(client, 'session_rec_s2');
        expect(after['cost_usd'] === 7.5, () => `re-priced: ${JSON.stringify(after)}`);
      } finally {
        await cleanup(client);
      }
      return 'backfill usage kept both orders; base kept on a second start; no re-price without usage';
    },
  );

  const repriceOnDate = await attempt(
    'a backfill that moves session_created_at re-prices the recorded usage at the new date (ALF-310)',
    async () => {
      try {
        await seedPrices(client, '2026-01-01T00:00:00Z', { 'claude-opus-5-5': OPUS_RATES });
        await seedPrices(client, '2026-10-03T09:12:50Z', {
          'claude-opus-5-5': { ...OPUS_RATES, out: 40 },
        });
        await record(client, {
          event: 'stop',
          session_id: 'session_rec_date',
          repo: 'a/b',
          session_created_at: '2026-10-03T09:13:00Z',
          output_tokens: 1_000_000,
          usage_by_model: {
            main: { 'claude-opus-5-5': usage({ output: 1_000_000 }) },
            subagents: {},
          },
          warnings: [],
        });
        const before = await read(client, 'session_rec_date');
        expect(before['cost_usd'] === 40, () => `hook cost ${String(before['cost_usd'])}`);
        await upsert(client, [
          {
            session_id: 'session_rec_date',
            repo: 'a/b',
            session_created_at: '2026-10-03T09:12:40Z',
          },
        ]);
        const after = await read(client, 'session_rec_date');
        expect(
          after['cost_usd'] === 20,
          () => `after the date moved: ${String(after['cost_usd'])}`,
        );
      } finally {
        await cleanup(client);
      }
      return "priced at the backfill's earlier start, under the rates then in effect";
    },
  );

  return [grants, lookup, appendResult, hookRules, orders, startOnly, repriceOnDate];
}
