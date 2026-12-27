import pg, { type Client } from 'pg';

import { type AssertionResult, attempt } from './assertions.ts';

/**
 * The SQL half of the Telegram pings: what `claim_notifications` claims, what it never claims,
 * how a claim is retried or abandoned, and what deleting a subject takes with it — for the comms
 * and due-task pings and for the once-a-day morning digest — plus what `digest_facts` hands the
 * digest. Every eligibility rule lives in the RPCs, so this is where each one is pinned.
 *
 * Each check runs at its own instant, a day after the last, far from the wall clock: the rest of
 * the suite writes verdicts and tasks at `now()`, and none of them may land in a window here.
 */

const ZONE = 'America/Chicago';

interface Claim {
  id: string;
  kind: string;
  attempts: number;
  sender: string | null;
  account: string | null;
  ask: string | null;
  title: string | null;
  due_time: string | null;
}

/** A rejection handler for a failure the check expects or does not care about. */
function ignore(): undefined {
  return;
}

let dayCounter = 0;

/** A fresh UTC midnight for one check, strictly after every earlier check's. */
function nextDay(): Date {
  dayCounter += 1;
  return new Date(Date.UTC(2031, 0, 1 + dayCounter));
}

/** `base` plus `minutes`, as an ISO instant. */
function at(base: Date, minutes: number): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}

/** The `YYYY-MM-DD` of a UTC instant. */
function ymd(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

async function asRole<T>(client: Client, role: string, fn: () => Promise<T>): Promise<T> {
  await client.query(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await client.query('reset role');
  }
}

/** Call the RPC as the Worker does — as `service_role`. */
async function claim(
  client: Client,
  now: string,
  options: {
    zone?: string;
    limit?: number;
    digestTime?: string;
    asapOverdue?: boolean;
    todayAlertTime?: string;
  } = {},
): Promise<Claim[]> {
  const { rows } = await asRole(client, 'service_role', () =>
    client.query<Claim>(
      `select * from claim_notifications($1::timestamptz, $2, $3, $4::time, $5, $6::time)`,
      [
        now,
        options.zone ?? ZONE,
        options.limit ?? 20,
        options.digestTime,
        options.asapOverdue ?? false,
        options.todayAlertTime,
      ],
    ),
  );
  return rows;
}

/** Claim with the digest on at 07:00. */
function claimDigest(client: Client, now: string): Promise<Claim[]> {
  return claim(client, now, { digestTime: '07:00' });
}

interface DigestRow {
  id: string;
  fire_key: string;
  claimed_at: string;
  attempts: number;
  sent_at: string | null;
  abandoned_at: string | null;
}

async function digestRows(client: Client): Promise<DigestRow[]> {
  const { rows } = await client.query<DigestRow>(
    `select id, fire_key, claimed_at, attempts, sent_at, abandoned_at
       from notifications where kind = 'morning_digest' order by claimed_at`,
  );
  return rows;
}

/** Start a check from an empty table, so no earlier check's claims are retried into it. */
async function reset(client: Client): Promise<void> {
  await client.query('delete from notifications');
  await client.query('delete from digest_pause');
}

/** Pause the digest as the route does: one row, upserted. No date = no end date (SQL NULL). */
async function pause(client: Client, resumeOn?: string): Promise<void> {
  await client.query(
    `insert into digest_pause (resume_on) values ($1::date)
       on conflict (id) do update set resume_on = excluded.resume_on, paused_at = now()`,
    [resumeOn],
  );
}

/** Resume now: the row goes. */
async function unpause(client: Client): Promise<void> {
  await client.query('delete from digest_pause');
}

let accountCounter = 0;

async function account(client: Client, label = 'iMessage'): Promise<string> {
  accountCounter += 1;
  const { rows } = await client.query<{ id: string }>(
    `insert into comm_accounts (key, kind, label, home)
       values ($1, 'imessage', $2, 'daemon') returning id`,
    [`notify-${String(accountCounter)}`, label],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('no account inserted');
  return id;
}

interface MessageOptions {
  verdictAt: string;
  tier?: string;
  judgedBy?: string;
  direction?: string;
  cleared?: boolean;
  senderName?: string;
  /** The sender has no display name, only a handle. */
  noName?: boolean;
  senderHandle?: string;
  personName?: string;
  ask?: string;
  accountLabel?: string;
  /** Another message of this one's thread: same account, same thread_key. */
  threadOf?: string;
}

let messageCounter = 0;

/** A mirrored message plus the verdict its tier came from, the way the judge writes them. */
async function message(client: Client, options: MessageOptions): Promise<string> {
  messageCounter += 1;
  const { rows: thread } = await client.query<{ account_id: string; thread_key: string }>(
    `select account_id, thread_key from comm_messages where id = $1`,
    [options.threadOf],
  );
  const accountId = thread[0]?.account_id ?? (await account(client, options.accountLabel));
  const tier = options.tier ?? 'asap';
  const { rows } = await client.query<{ id: string }>(
    `insert into comm_messages (account_id, source_id, thread_key, sender_handle, sender_name,
                                received_at, direction, tier, judged_by, cleared_at, cleared_by)
       values ($1, $2, coalesce($10, $2), $3, $4, $5, $6, $7::comm_tier, $8,
               case when $9 then now() end, case when $9 then 'reply' end)
       returning id`,
    [
      accountId,
      `notify-msg-${String(messageCounter)}`,
      options.senderHandle ?? 'dana@example.com',
      options.noName === true ? undefined : (options.senderName ?? 'Dana S.'),
      options.verdictAt,
      options.direction ?? 'inbound',
      tier,
      options.judgedBy ?? 'model',
      options.cleared ?? false,
      thread[0]?.thread_key,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('no message inserted');
  await verdict(client, id, {
    tier,
    at: options.verdictAt,
    ask: options.ask ?? 'Asks whether you can pick up the kids at 4 today.',
    ...(options.personName === undefined ? {} : { personName: options.personName }),
  });
  return id;
}

/** Write a verdict and point the message's tier at it — a judge run or a re-run. */
async function verdict(
  client: Client,
  messageId: string,
  options: { tier: string; at: string; ask?: string; personName?: string },
): Promise<void> {
  let personId: string | undefined;
  if (options.personName !== undefined) {
    const { rows } = await client.query<{ id: string }>(
      `insert into comm_people (name) values ($1) returning id`,
      [options.personName],
    );
    personId = rows[0]?.id;
  }
  const { rows } = await client.query<{ id: string }>(
    `insert into comm_verdicts (message_id, tier, owes_reply, ask, reason, provider, model,
                                prompt_version, rubric_version, example_set_version, person_id,
                                created_at)
       values ($1, $2::comm_tier, true, $3, 'r', 'anthropic', 'm', 1, 1, 1, $4, $5)
       returning id`,
    [messageId, options.tier, options.ask ?? 'An ask.', personId, options.at],
  );
  await client.query(
    `update comm_messages set verdict_id = $2, tier = $3::comm_tier, judged_by = 'model'
      where id = $1`,
    [messageId, rows[0]?.id, options.tier],
  );
}

/** An active task due on `date` at `time` (or date-only when `time` is undefined). */
async function task(
  client: Client,
  date: string,
  time?: string,
  title = 'Call the dentist about the crown',
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into items (title, item_type, due_date, due_time)
       values ($1, 'task', ($2 || 'T00:00:00Z')::timestamptz, $3::time) returning id`,
    [title, date, time],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('no task inserted');
  return id;
}

/** Stamp a claim as sent, the way the Worker does after Telegram accepts it. */
async function markSent(client: Client, id: string): Promise<void> {
  await client.query(
    `update notifications set sent_at = now(), telegram_message_id = 1, text = 'sent' where id = $1`,
    [id],
  );
}

/** Count a failed send and release the claim, the way the Worker records one. */
async function fail(client: Client, id: string, attempts: number): Promise<void> {
  await client.query(`update notifications set attempts = $2, leased_at = null where id = $1`, [
    id,
    attempts,
  ]);
}

/** Hand a claim back unsent and uncounted, as the Worker does for one it never got to. */
async function release(client: Client, id: string): Promise<void> {
  await client.query(`update notifications set leased_at = null where id = $1`, [id]);
}

async function rowsFor(
  client: Client,
  column: 'comm_message_id' | 'item_id',
  id: string,
): Promise<{ fire_key: string; abandoned_at: string | null; sent_at: string | null }[]> {
  const { rows } = await client.query<{
    fire_key: string;
    abandoned_at: string | null;
    sent_at: string | null;
  }>(`select fire_key, abandoned_at, sent_at from notifications where ${column} = $1`, [id]);
  return rows;
}

function expectIds(claims: Claim[], expected: string[], what: string): void {
  const got = claims.map((row) => row.id);
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
  }
}

function expectCount(claims: Claim[], count: number, what: string): void {
  if (claims.length !== count) {
    throw new Error(`${what}: expected ${String(count)} claims, got ${JSON.stringify(claims)}`);
  }
}

/** A Chicago wall-clock instant on `date` as UTC — winter (CST, UTC−6) for every January day. */
function chicago(date: string, time: string): Date {
  return new Date(`${date}T${time}:00-06:00`);
}

export async function runNotificationAssertions(client: Client): Promise<AssertionResult[]> {
  const results: AssertionResult[] = [
    await attempt(
      'a fresh model ASAP verdict claims one comms ping with sender, account and ask',
      async () => {
        await reset(client);
        const now = nextDay();
        const id = await message(client, {
          verdictAt: at(now, -5),
          personName: 'Dana',
          accountLabel: 'iMessage',
        });
        const claims = await claim(client, now.toISOString());
        expectCount(claims, 1, 'first tick');
        const [row] = claims;
        if (
          row?.kind !== 'comms_asap' ||
          row.sender !== 'Dana' ||
          row.account !== 'iMessage' ||
          row.ask !== 'Asks whether you can pick up the kids at 4 today.' ||
          row.attempts !== 0
        ) {
          throw new Error(`wrong claim: ${JSON.stringify(row)}`);
        }
        const keys = await rowsFor(client, 'comm_message_id', id);
        if (keys.length !== 1 || keys[0]?.fire_key !== id) {
          throw new Error(`fire_key should be the message id: ${JSON.stringify(keys)}`);
        }
        return 'one claim, keyed on the message, carrying sender + account + ask';
      },
    ),
    await attempt('the sender falls back from the person to the name to the handle', async () => {
      await reset(client);
      const now = nextDay();
      await message(client, { verdictAt: at(now, -3), senderName: 'Dana S.' });
      await message(client, {
        verdictAt: at(now, -2),
        noName: true,
        senderHandle: '+15551234567',
      });
      const claims = await claim(client, now.toISOString());
      const senders = claims.map((row) => row.sender);
      if (JSON.stringify(senders) !== JSON.stringify(['Dana S.', '+15551234567'])) {
        throw new Error(`senders: ${JSON.stringify(senders)}`);
      }
      return 'sender_name, then sender_handle, oldest verdict first';
    }),
    await attempt(
      'no comms ping for an owner ASAP, a stale verdict, a cleared or outbound row, or another tier',
      async () => {
        await reset(client);
        const now = nextDay();
        await message(client, { verdictAt: at(now, -5), judgedBy: 'owner' });
        await client.query(
          `update comm_messages set judged_by = 'owner'
            where id = (select message_id from comm_verdicts where created_at = $1 limit 1)`,
          [at(now, -5)],
        );
        await message(client, { verdictAt: at(now, -31) });
        await message(client, { verdictAt: at(now, -30) });
        await message(client, { verdictAt: at(now, -4), cleared: true });
        await message(client, { verdictAt: at(now, -3), direction: 'outbound' });
        await message(client, { verdictAt: at(now, -2), tier: 'today' });
        expectCount(await claim(client, now.toISOString()), 0, 'every excluded row');
        return 'owner-set, 30+ minutes old, cleared, outbound and non-ASAP rows never claim';
      },
    ),
    await attempt(
      'ASAP → ASAP never re-pings; Today → ASAP pings once on the fresh verdict',
      async () => {
        await reset(client);
        const now = nextDay();
        const asap = await message(client, { verdictAt: at(now, -10) });
        const today = await message(client, { verdictAt: at(now, -60), tier: 'today' });
        const first = await claim(client, now.toISOString());
        expectCount(first, 1, 'first tick');
        for (const row of first) await markSent(client, row.id);

        await verdict(client, asap, { tier: 'asap', at: at(now, 1) });
        await verdict(client, today, { tier: 'asap', at: at(now, 1) });
        const second = await claim(client, at(now, 2));
        expectCount(second, 1, 'the re-run tick');
        for (const row of second) await markSent(client, row.id);
        const keys = await rowsFor(client, 'comm_message_id', today);
        if (keys.length !== 1) throw new Error('Today → ASAP did not claim');
        expectCount(await claim(client, at(now, 3)), 0, 'the next tick');
        const asapRows = await rowsFor(client, 'comm_message_id', asap);
        if (asapRows.length !== 1) {
          throw new Error('ASAP → ASAP claimed a second row');
        }
        return 'one row per message, however often it is re-judged';
      },
    ),
    await attempt(
      'a timed task claims at its due minute in the zone, and never more than 15 minutes late',
      async () => {
        await reset(client);
        const now = nextDay();
        const date = ymd(now);
        const id = await task(client, date, '15:00');
        const due = chicago(date, '15:00');

        expectCount(await claim(client, at(due, -1)), 0, 'a minute early');
        const claims = await claim(client, due.toISOString());
        expectCount(claims, 1, 'the due minute');
        const [row] = claims;
        if (
          row?.kind !== 'task_due' ||
          row.title !== 'Call the dentist about the crown' ||
          row.due_time !== '15:00:00'
        ) {
          throw new Error(`wrong claim: ${JSON.stringify(row)}`);
        }
        const keys = await rowsFor(client, 'item_id', id);
        if (keys[0]?.fire_key !== `${id}|${date}|15:00`) {
          throw new Error(`fire_key: ${JSON.stringify(keys)}`);
        }

        await reset(client);
        expectCount(await claim(client, at(due, 14)), 1, '14 minutes late');
        await reset(client);
        expectCount(await claim(client, at(due, 15)), 0, '15 minutes late');
        return 'claimed in (due − 15 min, due], read as Chicago wall-clock';
      },
    ),
    await attempt('a 23:30 Chicago time pings on the next UTC day, at 23:30 Chicago', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      await task(client, date, '23:30');
      expectCount(await claim(client, `${date}T23:30:00Z`), 0, '23:30 UTC');
      const due = chicago(date, '23:30');
      if (ymd(due) === date) throw new Error('fixture should cross the UTC day');
      expectCount(await claim(client, due.toISOString()), 1, '23:30 Chicago');
      return `due ${due.toISOString()}`;
    }),
    await attempt('a date-only task and a completed task never claim', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      await task(client, date);
      const done = await task(client, date, '09:00');
      await client.query(
        `update items set status = 'completed', completed_at = now() where id = $1`,
        [done],
      );
      for (let minutes = 0; minutes < 24 * 60; minutes += 10) {
        expectCount(
          await claim(client, at(chicago(date, '00:00'), minutes)),
          0,
          `at +${String(minutes)}m`,
        );
      }
      return 'no claim at any minute of the day';
    }),
    await attempt(
      'rescheduling a pinged task re-arms it; moving 3:00 → 2:50 at 2:58 pings once, for 2:50',
      async () => {
        await reset(client);
        const now = nextDay();
        const date = ymd(now);
        const id = await task(client, date, '15:00');
        const pinged = await claim(client, chicago(date, '15:00').toISOString());
        for (const row of pinged) await markSent(client, row.id);
        await client.query(`update items set due_time = '16:00' where id = $1`, [id]);
        expectCount(await claim(client, chicago(date, '16:00').toISOString()), 1, 'the new time');

        const moved = await task(client, date, '20:00');
        await client.query(`update items set due_time = '19:50' where id = $1`, [moved]);
        const early = await claim(client, chicago(date, '19:58').toISOString());
        expectCount(early, 1, 'at 7:58 for 7:50');
        for (const row of early) await markSent(client, row.id);
        expectCount(await claim(client, chicago(date, '20:00').toISOString()), 0, 'at 8:00');
        const movedRows = await rowsFor(client, 'item_id', moved);
        const keys = movedRows.map((row) => row.fire_key);
        if (JSON.stringify(keys) !== JSON.stringify([`${moved}|${date}|19:50`])) {
          throw new Error(`keys: ${JSON.stringify(keys)}`);
        }
        return 'a new (date, time) is a new key; the old time never fires';
      },
    ),
    await attempt('two overlapping ticks on one due minute make one claim', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      const id = await task(client, date, '10:00');
      const due = chicago(date, '10:00').toISOString();

      const other = new pg.Client({
        host: client.host,
        port: client.port,
        user: client.user,
        database: client.database,
      });
      await other.connect();
      try {
        await client.query('begin');
        const first = await claim(client, due);
        // The second tick's insert waits on the first's uncommitted row, then yields to it.
        const second = asRole(other, 'service_role', () =>
          other.query<Claim>(`select * from claim_notifications($1::timestamptz, $2, 20)`, [
            due,
            ZONE,
          ]),
        );
        await new Promise((resolve) => setTimeout(resolve, 200));
        await client.query('commit');
        const { rows } = await second;
        expectCount(first, 1, 'the first tick');
        expectCount(rows, 0, 'the overlapping tick');
      } finally {
        await client.query('rollback').catch(ignore);
        await other.end();
      }
      const idRows = await rowsFor(client, 'item_id', id);
      if (idRows.length !== 1) throw new Error('two rows');
      return 'the unique (kind, fire_key) index arbitrates';
    }),
    await attempt(
      'a leased claim is never re-handed: released, it retries next tick; expired, it is abandoned',
      async () => {
        await reset(client);
        const now = nextDay();
        const date = ymd(now);
        const due = chicago(date, '13:00');
        const id = await task(client, date, '13:00', 'slow send');
        expectCount(await claim(client, due.toISOString()), 1, 'the first tick');
        // The first tick is still sending: the next minutes' ticks must leave the claim alone.
        expectCount(await claim(client, at(due, 1)), 0, 'a minute later');
        expectCount(await claim(client, at(due, 4)), 0, 'four minutes later');
        // The lease ran out unreleased: the first tick may have sent it and failed to record it,
        // so the claim is abandoned rather than risk a second ping.
        expectCount(await claim(client, at(due, 5)), 0, 'past the lease');
        const [expired] = await rowsFor(client, 'item_id', id);
        if (expired?.abandoned_at === null || expired?.sent_at !== null) {
          throw new Error(`expired lease: ${JSON.stringify(expired)}`);
        }

        await reset(client);
        const [claimed] = await claim(client, due.toISOString());
        if (claimed === undefined) throw new Error('nothing claimed');
        await release(client, claimed.id);
        expectIds(await claim(client, at(due, 1)), [claimed.id], 'released, the next tick');
        return 'held while leased; a released claim retries at once; an expired one is abandoned';
      },
    ),
    await attempt('an unsent claim is retried first, until it is abandoned', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      const due = chicago(date, '12:00');
      const failing = await task(client, date, '12:00', 'retried');
      const [claimed] = await claim(client, due.toISOString());
      if (claimed === undefined) throw new Error('nothing claimed');
      await fail(client, claimed.id, 2);
      const later = await task(client, date, '12:01', 'new');

      const retried = await claim(client, at(due, 5));
      if (retried[0]?.id !== claimed.id || retried[0].attempts !== 2 || retried.length !== 2) {
        throw new Error(`retries should come first: ${JSON.stringify(retried)}`);
      }
      const newerId = retried[1]?.id ?? 'missing';

      await fail(client, claimed.id, 3);
      await fail(client, newerId, 1);
      const third = await claim(client, at(due, 10));
      if (third.some((row) => row.id === claimed.id)) throw new Error('3 attempts still retried');
      const [failingRow] = await rowsFor(client, 'item_id', failing);
      if (failingRow?.abandoned_at === null) {
        throw new Error('not stamped abandoned');
      }

      const [newer] = await rowsFor(client, 'item_id', later);
      if (newer?.abandoned_at !== null) throw new Error('the newer claim was abandoned early');
      await fail(client, newerId, 2);
      const hourOn = await claim(client, at(due, 66));
      if (hourOn.length > 0) throw new Error(`a claim over an hour old was retried`);
      const [laterRow] = await rowsFor(client, 'item_id', later);
      if (laterRow?.abandoned_at === null) {
        throw new Error('the hour-old claim was not abandoned');
      }
      return 'retried while attempts < 3 and under an hour; abandoned after';
    }),
    await attempt(
      'a retry whose subject stopped being eligible is abandoned, never sent',
      async () => {
        await reset(client);
        const now = nextDay();
        const date = ymd(now);
        const done = await task(client, date, '08:00', 'completed later');
        const moved = await task(client, date, '08:00', 'moved later');
        const cleared = await message(client, { verdictAt: at(chicago(date, '08:00'), -1) });
        const retiered = await message(client, { verdictAt: at(chicago(date, '08:00'), -1) });
        expectCount(await claim(client, chicago(date, '08:00').toISOString()), 4, 'the claims');

        await client.query(
          `update items set status = 'completed', completed_at = now() where id = $1`,
          [done],
        );
        await client.query(`update items set due_time = '09:00' where id = $1`, [moved]);
        await client.query(
          `update comm_messages set cleared_at = now(), cleared_by = 'reply' where id = $1`,
          [cleared],
        );
        await verdict(client, retiered, { tier: 'today', at: at(chicago(date, '08:00'), 0) });

        expectCount(await claim(client, chicago(date, '08:01').toISOString()), 0, 'the retry tick');
        const { rows } = await client.query<{ n: string }>(
          `select count(*)::text as n from notifications where abandoned_at is not null`,
        );
        if (rows[0]?.n !== '4') throw new Error(`abandoned ${rows[0]?.n ?? '?'} of 4`);
        return 'completed, moved, cleared and retiered subjects all abandon';
      },
    ),
    await attempt('the limit caps a tick; the overflow is claimed and waits a tick', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      for (const time of ['07:00', '07:01', '07:02']) await task(client, date, time, time);
      const first = await claim(client, chicago(date, '07:05').toISOString(), { limit: 2 });
      const titles = first.map((row) => row.title);
      if (JSON.stringify(titles) !== JSON.stringify(['07:00', '07:01'])) {
        throw new Error(`oldest moment first: ${JSON.stringify(titles)}`);
      }
      for (const row of first) await markSent(client, row.id);
      const next = await claim(client, chicago(date, '07:06').toISOString(), { limit: 2 });
      expectIds(next, [next[0]?.id ?? 'missing'], 'the overflow');
      if (next[0]?.title !== '07:02') throw new Error(`overflow: ${JSON.stringify(next)}`);
      return 'two of three, then the third';
    }),
    await attempt('a missing or unknown zone claims nothing', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      await task(client, date, '06:00');
      for (const zone of ['', 'Not/AZone']) {
        const error = await claim(client, chicago(date, '06:00').toISOString(), { zone }).then(
          ignore,
          (error_: unknown) => error_,
        );
        if (!(error instanceof Error)) throw new Error(`zone '${zone}' did not raise`);
      }
      const { rows } = await client.query<{ n: string }>(
        `select count(*)::text as n from notifications`,
      );
      if (rows[0]?.n !== '0') throw new Error('a claim was written');
      return 'raises before writing';
    }),
    await attempt('deleting the message or the task deletes its notification rows', async () => {
      await reset(client);
      const now = nextDay();
      const date = ymd(now);
      const msg = await message(client, { verdictAt: at(chicago(date, '05:00'), -1) });
      const item = await task(client, date, '05:00');
      const claims = await claim(client, chicago(date, '05:00').toISOString());
      expectCount(claims, 2, 'the claims');
      for (const row of claims) await markSent(client, row.id);
      await client.query(`delete from comm_messages where id = $1`, [msg]);
      await client.query(`delete from items where id = $1`, [item]);
      const { rows } = await client.query<{ n: string }>(
        `select count(*)::text as n from notifications`,
      );
      if (rows[0]?.n !== '0') throw new Error(`${rows[0]?.n ?? '?'} rows survived`);
      return 'on delete cascade from both subjects';
    }),
    await attempt('notifications: authenticated reads its rows, anon reads none', async () => {
      await reset(client);
      const now = nextDay();
      await message(client, { verdictAt: at(now, -1) });
      expectCount(await claim(client, now.toISOString()), 1, 'the claim');
      const owner = await asRole(client, 'authenticated', () =>
        client.query(`select id from notifications`),
      );
      const anon = await asRole(client, 'anon', () => client.query(`select id from notifications`));
      if (owner.rows.length !== 1 || anon.rows.length > 0) {
        throw new Error(
          `authenticated ${String(owner.rows.length)}, anon ${String(anon.rows.length)}`,
        );
      }
      return 'RLS: the owner sees the stream; anon sees nothing';
    }),
    ...(await runDigestClaimChecks(client)),
    ...(await runDigestPauseChecks(client)),
    ...(await runAsapOverdueChecks(client)),
    ...(await runTodayOverdueChecks(client)),
    await runDigestFactsCheck(client),
  ];

  await reset(client);
  return results;
}

/** Fail unless the table holds exactly one digest, for `date`; return it. */
async function expectOneDigest(client: Client, date: string, what: string): Promise<DigestRow> {
  const rows = await digestRows(client);
  if (rows.length !== 1 || rows[0]?.fire_key !== date) {
    throw new Error(`${what}: expected one digest for ${date}, got ${JSON.stringify(rows)}`);
  }
  return rows[0];
}

/** Every minute in [from, to) as ISO instants. */
function minutes(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t < Date.parse(to); t += 60_000) {
    out.push(new Date(t).toISOString());
  }
  return out;
}

async function runDigestClaimChecks(client: Client): Promise<AssertionResult[]> {
  return [
    await attempt(
      'the morning digest claims once, inside [07:00, 08:00) Chicago, keyed on the local date',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        expectCount(await claimDigest(client, chicago(date, '06:59').toISOString()), 0, '06:59');
        const claims = await claimDigest(client, chicago(date, '07:00').toISOString());
        expectCount(claims, 1, '07:00');
        const [row] = claims;
        if (
          row?.kind !== 'morning_digest' ||
          row.attempts !== 0 ||
          [row.sender, row.account, row.ask, row.title, row.due_time].some((v) => v !== null)
        ) {
          throw new Error(`wrong claim: ${JSON.stringify(row)}`);
        }
        await expectOneDigest(client, date, 'after 07:00');

        await reset(client);
        expectCount(await claimDigest(client, chicago(date, '07:59').toISOString()), 1, '07:59');
        await reset(client);
        expectCount(await claimDigest(client, chicago(date, '08:00').toISOString()), 0, '08:00');
        return 'nothing at 06:59 or 08:00; one subject-less claim at 07:00 and at 07:59';
      },
    ),
    await attempt('a 23:30 Chicago claim keys on the Chicago date, not the UTC one', async () => {
      await reset(client);
      const date = ymd(nextDay());
      const late = chicago(date, '23:30');
      if (ymd(late) === date) throw new Error('fixture should cross the UTC day');
      expectCount(await claim(client, late.toISOString(), { digestTime: '23:15' }), 1, '23:30');
      await expectOneDigest(client, date, 'keyed');
      return `claimed at ${late.toISOString()} for ${date}`;
    }),
    await attempt(
      'one digest per local date, across overlapping ticks and every later minute',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        const first = await claimDigest(client, chicago(date, '07:00').toISOString());
        const [claimed] = first;
        if (claimed === undefined) throw new Error('nothing claimed');
        // A tick still sending it: the lease keeps the next minutes from re-handing it.
        expectCount(await claimDigest(client, chicago(date, '07:01').toISOString()), 0, '07:01');
        await markSent(client, claimed.id);
        for (const now of minutes(
          chicago(date, '07:02').toISOString(),
          chicago(date, '08:00').toISOString(),
        )) {
          expectCount(await claimDigest(client, now), 0, now);
        }
        await expectOneDigest(client, date, 'after the window');
        // The next day is a new key.
        const next = ymd(new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000));
        expectCount(await claimDigest(client, chicago(next, '07:00').toISOString()), 1, 'next day');
        return 'sent at 07:00, never re-claimed that date; the next date claims afresh';
      },
    ),
    await attempt('a NULL digest time claims no digest at any minute', async () => {
      await reset(client);
      const date = ymd(nextDay());
      for (const now of minutes(
        chicago(date, '06:00').toISOString(),
        chicago(date, '09:00').toISOString(),
      )) {
        await claim(client, now);
      }
      // The 3-argument call a Worker predating the digest makes still resolves, digest off.
      await asRole(client, 'service_role', () =>
        client.query(`select * from claim_notifications($1::timestamptz, $2, $3)`, [
          chicago(date, '07:30').toISOString(),
          ZONE,
          20,
        ]),
      );
      const rows = await digestRows(client);
      if (rows.length > 0) throw new Error(`claimed ${JSON.stringify(rows)}`);
      return 'off means off, and the old call shape still works';
    }),
    await attempt(
      'a failing digest is retried under the shared rules, then abandoned — never re-claimed',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        const start = chicago(date, '07:00');
        const [claimed] = await claimDigest(client, start.toISOString());
        if (claimed === undefined) throw new Error('nothing claimed');
        // A failed send at 07:00 is retried by the 07:01 tick.
        await fail(client, claimed.id, 1);
        const retried = await claimDigest(client, at(start, 1));
        if (retried.length !== 1 || retried[0]?.id !== claimed.id || retried[0].attempts !== 1) {
          throw new Error(`the retry: ${JSON.stringify(retried)}`);
        }
        await fail(client, claimed.id, 3);
        expectCount(await claimDigest(client, at(start, 10)), 0, 'after 3 attempts');
        const abandoned = await expectOneDigest(client, date, 'after 3 attempts');
        if (abandoned.abandoned_at === null) throw new Error('not abandoned after 3 attempts');
        expectCount(await claimDigest(client, at(start, 11)), 0, 'inside the window, abandoned');

        await reset(client);
        const [hourly] = await claimDigest(client, start.toISOString());
        if (hourly === undefined) throw new Error('nothing claimed');
        await release(client, hourly.id);
        expectCount(await claimDigest(client, at(start, 59)), 1, 'retried at 59 minutes');
        await release(client, hourly.id);
        expectCount(await claimDigest(client, at(start, 66)), 0, 'an hour on');
        const [old] = await digestRows(client);
        if (old?.abandoned_at === null) throw new Error('not abandoned after an hour');
        return '3 attempts or 60 minutes abandons; the date stays claimed';
      },
    ),
    await attempt(
      'spring forward and fall back each deliver one digest, at 07:00 local',
      async () => {
        const days = [
          // 2031-03-09: 02:00 CST jumps to 03:00 CDT, so 07:00 local is 12:00Z.
          { date: '2031-03-09', expected: '2031-03-09T12:00:00.000Z' },
          // 2031-11-02: 02:00 CDT falls back to 01:00 CST, so 07:00 local is 13:00Z.
          { date: '2031-11-02', expected: '2031-11-02T13:00:00.000Z' },
        ];
        for (const { date, expected } of days) {
          await reset(client);
          for (const now of minutes(`${date}T04:00:00Z`, `${date}T20:00:00Z`)) {
            const claims = await claimDigest(client, now);
            for (const row of claims) await markSent(client, row.id);
          }
          const row = await expectOneDigest(client, date, date);
          if (Date.parse(row.claimed_at) !== Date.parse(expected)) {
            throw new Error(`${date}: claimed at ${row.claimed_at}, want ${expected}`);
          }
        }
        return 'one claim each, at 12:00Z (CDT) and 13:00Z (CST)';
      },
    ),
  ];
}

/** The date after `date`, as `YYYY-MM-DD`. */
function dayAfter(date: string): string {
  return ymd(new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000));
}

async function runDigestPauseChecks(client: Client): Promise<AssertionResult[]> {
  return [
    await attempt('a pause with no end date claims no digest, on any date', async () => {
      await reset(client);
      await pause(client);
      const date = ymd(nextDay());
      for (const day of [date, dayAfter(date)]) {
        for (const now of minutes(
          chicago(day, '06:30').toISOString(),
          chicago(day, '08:30').toISOString(),
        )) {
          expectCount(await claimDigest(client, now), 0, now);
        }
      }
      return 'two whole windows, nothing claimed';
    }),
    await attempt(
      'a dated pause skips every date before resume_on and claims on resume_on itself',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        const resumeOn = dayAfter(date);
        await pause(client, resumeOn);
        expectCount(await claimDigest(client, chicago(date, '07:00').toISOString()), 0, date);
        expectCount(await claimDigest(client, chicago(date, '07:59').toISOString()), 0, date);
        expectCount(
          await claimDigest(client, chicago(resumeOn, '07:00').toISOString()),
          1,
          resumeOn,
        );
        await expectOneDigest(client, resumeOn, 'on resume_on');
        return `paused through ${date}; claimed on ${resumeOn} with the row still stored`;
      },
    ),
    await attempt('the pause compares resume_on with the local date, not the UTC one', async () => {
      await reset(client);
      const date = ymd(nextDay());
      const late = chicago(date, '23:30');
      if (ymd(late) === date) throw new Error('fixture should cross the UTC day');
      // The UTC date is already resume_on; the Chicago date is not, so it stays paused.
      await pause(client, ymd(late));
      expectCount(await claim(client, late.toISOString(), { digestTime: '23:15' }), 0, 'paused');
      return `${late.toISOString()} is ${date} in Chicago: still paused`;
    }),
    await attempt(
      'resuming inside the window, before the claim, sends that day’s digest',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        await pause(client);
        expectCount(await claimDigest(client, chicago(date, '07:10').toISOString()), 0, '07:10');
        await unpause(client);
        expectCount(await claimDigest(client, chicago(date, '07:11').toISOString()), 1, '07:11');
        await expectOneDigest(client, date, 'after resuming');
        return 'paused at 07:10, resumed, claimed at 07:11';
      },
    ),
    await attempt(
      'pausing after the day’s digest was claimed recalls nothing and duplicates nothing',
      async () => {
        await reset(client);
        const date = ymd(nextDay());
        const [claimed] = await claimDigest(client, chicago(date, '07:10').toISOString());
        if (claimed === undefined) throw new Error('nothing claimed');
        await pause(client);
        // A failed send is still retried: the pause stops new claims, not ones in hand.
        await fail(client, claimed.id, 1);
        const retried = await claimDigest(client, chicago(date, '07:11').toISOString());
        expectIds(retried, [claimed.id], 'the retry');
        await markSent(client, claimed.id);
        expectCount(await claimDigest(client, chicago(date, '07:12').toISOString()), 0, '07:12');
        const row = await expectOneDigest(client, date, 'after pausing');
        if (row.sent_at === null || row.abandoned_at !== null) {
          throw new Error(`the claimed digest changed: ${JSON.stringify(row)}`);
        }
        return 'the claim in hand is retried and sent; no second row';
      },
    ),
    await attempt('ASAP and due-time pings are claimed while the digest is paused', async () => {
      await reset(client);
      await pause(client);
      const date = ymd(nextDay());
      const now = chicago(date, '07:00');
      await message(client, { verdictAt: at(now, -2) });
      await task(client, date, '07:00');
      const claims = await claimDigest(client, now.toISOString());
      const kinds = claims.map((row) => row.kind);
      if (JSON.stringify(kinds) !== JSON.stringify(['comms_asap', 'task_due'])) {
        throw new Error(`claimed ${JSON.stringify(kinds)}`);
      }
      return 'both pings, no digest';
    }),
    await attempt('digest_pause holds at most one row, and only the owner reads it', async () => {
      await reset(client);
      await pause(client, '2031-06-01');
      await pause(client);
      const { rows } = await client.query<{ resume_on: string | null }>(
        `select resume_on::text from digest_pause`,
      );
      if (rows.length !== 1 || rows[0]?.resume_on !== null) {
        throw new Error(`after two upserts: ${JSON.stringify(rows)}`);
      }
      const second = await client
        .query(`insert into digest_pause (id, resume_on) values (false, null)`)
        .then(ignore, (error_: unknown) => error_);
      if (!(second instanceof Error)) throw new Error('a second row was accepted');
      const owner = await asRole(client, 'authenticated', () =>
        client.query(`select resume_on from digest_pause`),
      );
      const anon = await asRole(client, 'anon', () =>
        client.query(`select resume_on from digest_pause`),
      );
      if (owner.rows.length !== 1 || anon.rows.length > 0) {
        throw new Error(
          `authenticated ${String(owner.rows.length)}, anon ${String(anon.rows.length)}`,
        );
      }
      return 'the upsert replaces; a second id is refused; RLS hides it from anon';
    }),
  ];
}

interface DigestFacts {
  tasks: {
    id: string;
    parent_id: string | null;
    title: string;
    status: string;
    priority: string | null;
    due_date: string | null;
    due_time: string | null;
    created_at: string;
  }[];
  comms: {
    counts: Record<'asap' | 'today' | 'whenever', number>;
    asks: { tier: string; sender: string; account: string; ask: string; received_at: string }[];
    queue: {
      id: string;
      tier: string;
      account_id: string;
      account_kind: string;
      thread_key: string;
      received_at: string;
      sender: string;
      account: string;
      ask: string;
    }[];
  };
  reader_waiting: number;
  plan: { id: string; uploaded_at: string; html: string } | null;
}

async function digestFacts(client: Client): Promise<DigestFacts> {
  const { rows } = await asRole(client, 'service_role', () =>
    client.query<{ facts: DigestFacts }>(`select digest_facts($1::timestamptz, $2) as facts`, [
      '2040-01-02T13:00:00Z',
      ZONE,
    ]),
  );
  const facts = rows[0]?.facts;
  if (facts === undefined) throw new Error('digest_facts returned no row');
  return facts;
}

/** An item row for the facts check, prefixed so the check can pick its own rows out. */
async function factTask(
  client: Client,
  title: string,
  fields: { parent?: string; status?: string; date?: string; time?: string } = {},
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into items (title, item_type, parent_id, status, completed_at, due_date, due_time)
       values ($1, 'task', $2, $3::item_status, case when $3::text = 'completed' then now() end,
               ($4 || 'T00:00:00Z')::timestamptz, $5::time)
       returning id`,
    [`facts · ${title}`, fields.parent, fields.status ?? 'active', fields.date, fields.time],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('no item inserted');
  return id;
}

function runDigestFactsCheck(client: Client): Promise<AssertionResult> {
  return attempt(
    'digest_facts: active tasks (+ their hidden parents), the queue, the reader count, the newest plan',
    async () => {
      // Inside a transaction rolled back at the end, so nothing here outlives the check. The
      // counts are read as deltas over whatever the rest of the suite left behind.
      await client.query('begin');
      try {
        // Empty the queue first: ASAP sorts ahead of Today whatever its age, so another check's
        // open ASAP rows would crowd this check's asks out of the five.
        await client.query(
          `update comm_messages set cleared_at = now(), cleared_by = 'reply'
            where cleared_at is null`,
        );
        const before = await digestFacts(client);

        const root = await factTask(client, 'active root', { date: '2040-01-02', time: '15:00' });
        const done = await factTask(client, 'completed parent', { status: 'completed' });
        const orphan = await factTask(client, 'active child of done', { parent: done });
        await factTask(client, 'completed child', { parent: root, status: 'completed' });
        await factTask(client, 'completed leaf', { status: 'completed', date: '2040-01-01' });

        const hour = (h: number): string =>
          `2040-01-0${String(1 + Math.floor(h / 24))}T${String(h % 24).padStart(2, '0')}:00:00Z`;
        await message(client, { verdictAt: hour(10), personName: 'Dana', ask: 'asap old' });
        await message(client, {
          verdictAt: hour(11),
          senderName: 'Chad',
          ask: 'asap new',
          accountLabel: 'Gmail',
        });
        for (const h of [12, 13, 14, 15]) {
          await message(client, { verdictAt: hour(h), tier: 'today', ask: `today ${String(h)}` });
        }
        await message(client, { verdictAt: hour(16), tier: 'whenever', ask: 'whenever' });
        await message(client, { verdictAt: hour(17), tier: 'fyi', ask: 'fyi' });
        await message(client, { verdictAt: hour(18), cleared: true, ask: 'cleared' });
        await message(client, { verdictAt: hour(19), direction: 'outbound', ask: 'outbound' });
        const accountId = await account(client);
        await client.query(
          `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at)
             values ($1, 'facts-unjudged', 'facts-unjudged', 'x@example.com', $2)`,
          [accountId, hour(20)],
        );

        const { rows: pub } = await client.query<{ id: string }>(
          `insert into reader_publications (handle, name, source)
             values ('facts@example.com', 'Facts', 'owner') returning id`,
        );
        for (const [index, archived] of [false, false, true].entries()) {
          await client.query(
            `insert into reader_posts (publication_id, account_key, gmail_message_id, title,
                                       received_at, archived_at)
               values ($1, 'k', $2, 't', now(), case when $3 then now() end)`,
            [pub[0]?.id, `facts-${String(index)}`, archived],
          );
        }

        await client.query(
          `insert into weekly_plans (html, uploaded_at) values
             ('older', '2040-01-01T00:00:00Z'), ('newest', '2040-01-01T00:00:01Z')`,
        );

        const facts = await digestFacts(client);

        const mine = facts.tasks.filter((t) => t.title.startsWith('facts · '));
        const titles = new Set(mine.map((t) => t.title.slice('facts · '.length)));
        const want = ['active child of done', 'active root', 'completed parent'];
        if (titles.size !== want.length || !want.every((title) => titles.has(title))) {
          throw new Error(`tasks: ${JSON.stringify([...titles])}`);
        }
        const rootRow = mine.find((t) => t.id === root);
        if (rootRow?.due_date !== '2040-01-02' || rootRow.due_time !== '15:00:00') {
          throw new Error(`floating date/time: ${JSON.stringify(rootRow)}`);
        }
        if (mine.find((t) => t.id === orphan)?.parent_id !== done) {
          throw new Error('the active child lost its parent id');
        }

        const delta = {
          asap: facts.comms.counts.asap - before.comms.counts.asap,
          today: facts.comms.counts.today - before.comms.counts.today,
          whenever: facts.comms.counts.whenever - before.comms.counts.whenever,
        };
        if (JSON.stringify(delta) !== JSON.stringify({ asap: 2, today: 4, whenever: 1 })) {
          throw new Error(`counts moved by ${JSON.stringify(delta)}`);
        }
        const asks = facts.comms.asks.map((a) => `${a.tier}:${a.ask}`);
        const wantAsks = [
          'asap:asap new',
          'asap:asap old',
          'today:today 15',
          'today:today 14',
          'today:today 13',
        ];
        if (JSON.stringify(asks) !== JSON.stringify(wantAsks)) {
          throw new Error(`asks: ${JSON.stringify(asks)}`);
        }
        const [newest, older] = facts.comms.asks;
        if (newest?.sender !== 'Chad' || newest.account !== 'Gmail' || older?.sender !== 'Dana') {
          throw new Error(`sender/account: ${JSON.stringify(facts.comms.asks.slice(0, 2))}`);
        }

        // The raw queue the Worker threads: every queued row and nothing else, newest first, with
        // what grouping needs (account, kind, thread key, time) and what a line shows.
        if (before.comms.queue.length > 0) {
          throw new Error(`queue not empty after clearing: ${String(before.comms.queue.length)}`);
        }
        const queue = facts.comms.queue.map((row) => `${row.tier}:${row.ask}`);
        const wantQueue = [
          'whenever:whenever',
          'today:today 15',
          'today:today 14',
          'today:today 13',
          'today:today 12',
          'asap:asap new',
          'asap:asap old',
        ];
        if (JSON.stringify(queue) !== JSON.stringify(wantQueue)) {
          throw new Error(`queue: ${JSON.stringify(queue)}`);
        }
        const chad = facts.comms.queue.find((row) => row.ask === 'asap new');
        if (
          chad?.sender !== 'Chad' ||
          chad.account !== 'Gmail' ||
          chad.account_kind !== 'imessage' ||
          typeof chad.account_id !== 'string' ||
          typeof chad.thread_key !== 'string' ||
          typeof chad.received_at !== 'string'
        ) {
          throw new Error(`queue row: ${JSON.stringify(chad)}`);
        }

        if (facts.reader_waiting - before.reader_waiting !== 2) {
          throw new Error(
            `reader moved by ${String(facts.reader_waiting - before.reader_waiting)}`,
          );
        }
        if (facts.plan?.html !== 'newest') throw new Error(`plan: ${JSON.stringify(facts.plan)}`);
        return 'filters, order, caps and the newest plan all hold';
      } finally {
        await client.query('rollback');
      }
    },
  );
}

/** Claim with the ASAP follow-up on, and drop the first pings: only the follow-ups matter here. */
async function claimOverdue(client: Client, now: string): Promise<Claim[]> {
  const claims = await claim(client, now, { asapOverdue: true });
  return claims.filter((row) => row.kind !== 'comms_asap');
}

/** Clear a message by one of the queue's exits. */
async function clear(client: Client, id: string, exit: string): Promise<void> {
  await client.query(`update comm_messages set cleared_at = now(), cleared_by = $2 where id = $1`, [
    id,
    exit,
  ]);
}

async function runAsapOverdueChecks(client: Client): Promise<AssertionResult[]> {
  return [
    await attempt(
      'an ASAP message still unanswered an hour after its verdict is followed up once',
      async () => {
        await reset(client);
        const judged = nextDay();
        const id = await message(client, { verdictAt: at(judged, 0), personName: 'Dana' });
        expectCount(await claimOverdue(client, at(judged, 59)), 0, '59 minutes');
        const claims = await claimOverdue(client, at(judged, 60));
        expectCount(claims, 1, '60 minutes');
        const [row] = claims;
        if (
          row?.kind !== 'comms_asap_overdue' ||
          row.sender !== 'Dana' ||
          row.account !== 'iMessage' ||
          row.ask !== 'Asks whether you can pick up the kids at 4 today.'
        ) {
          throw new Error(`wrong claim: ${JSON.stringify(row)}`);
        }
        await markSent(client, row.id);
        for (let minute = 61; minute < 240; minute += 1) {
          expectCount(await claimOverdue(client, at(judged, minute)), 0, `+${String(minute)}m`);
        }
        // Judged ASAP again, a full hour goes by again: still the one follow-up.
        await verdict(client, id, { tier: 'asap', at: at(judged, 240) });
        expectCount(await claimOverdue(client, at(judged, 300)), 0, 're-judged');
        return 'nothing at 59 minutes, one claim at 60, silence after';
      },
    ),
    await attempt('an ASAP follow-up is claimed up to 90 minutes on, never later', async () => {
      const judged = nextDay();
      await reset(client);
      await message(client, { verdictAt: at(judged, 0) });
      expectCount(await claimOverdue(client, at(judged, 90)), 0, '90 minutes');
      expectCount(await claimOverdue(client, at(judged, 89)), 1, '89 minutes');
      return 'an outage or deploy day replays no backlog';
    }),
    await attempt(
      'no ASAP follow-up once cleared by any exit, retiered, owner-set or outbound, or when off',
      async () => {
        await reset(client);
        const judged = nextDay();
        for (const exit of ['reply', 'nothing_to_answer', 'not_replying', 'inbox_item']) {
          await clear(client, await message(client, { verdictAt: at(judged, 0) }), exit);
        }
        const retiered = await message(client, { verdictAt: at(judged, 0) });
        await client.query(
          `update comm_messages set tier = 'today', judged_by = 'owner' where id = $1`,
          [retiered],
        );
        const owned = await message(client, { verdictAt: at(judged, 0) });
        await client.query(`update comm_messages set judged_by = 'owner' where id = $1`, [owned]);
        await message(client, { verdictAt: at(judged, 0), direction: 'outbound' });
        await message(client, { verdictAt: at(judged, 0), tier: 'today' });
        expectCount(await claimOverdue(client, at(judged, 60)), 0, 'every excluded row');

        await message(client, { verdictAt: at(judged, 0) });
        expectCount(await claim(client, at(judged, 60)), 0, 'the old call shape');
        expectCount(await claimOverdue(client, at(judged, 60)), 1, 'switched on');
        return 'four exits, a retier, an owner ASAP, outbound and Today rows never claim';
      },
    ),
    await attempt(
      'one follow-up covers a thread; an ASAP message judged after it earns its own',
      async () => {
        await reset(client);
        const judged = nextDay();
        const first = await message(client, { verdictAt: at(judged, 0), ask: 'first' });
        await message(client, { verdictAt: at(judged, 0), ask: 'same minute', threadOf: first });
        await message(client, { verdictAt: at(judged, 30), ask: 'second', threadOf: first });
        await message(client, { verdictAt: at(judged, 30), ask: 'elsewhere' });
        await message(client, { verdictAt: at(judged, 61), ask: 'after', threadOf: first });

        const followedUp: string[] = [];
        for (let minute = 31; minute < 240; minute += 1) {
          for (const row of await claimOverdue(client, at(judged, minute))) {
            followedUp.push(`${String(minute)}:${row.ask ?? ''}`);
            await markSent(client, row.id);
          }
        }
        const [covering, ...rest] = followedUp;
        if (
          (covering !== '60:first' && covering !== '60:same minute') ||
          JSON.stringify(rest) !== JSON.stringify(['90:elsewhere', '121:after'])
        ) {
          throw new Error(`followed up ${JSON.stringify(followedUp)}`);
        }
        return 'three messages, one follow-up; another thread and a later message get theirs';
      },
    ),
    await attempt(
      'an ASAP follow-up that may have been shown covers its thread; one that was not does not',
      async () => {
        const judged = nextDay();
        for (const shown of [true, false]) {
          await reset(client);
          const first = await message(client, { verdictAt: at(judged, 0), ask: 'first' });
          await message(client, { verdictAt: at(judged, 20), ask: 'second', threadOf: first });
          const [claimed] = await claimOverdue(client, at(judged, 60));
          if (claimed === undefined) throw new Error('nothing claimed');
          // Released = definitely not shown; a lease left to run out = it may have been.
          if (!shown) await fail(client, claimed.id, 3);
          expectCount(await claimOverdue(client, at(judged, 66)), 0, 'abandoned');
          const [row] = await rowsFor(client, 'comm_message_id', first);
          if (row?.abandoned_at === null) throw new Error('not abandoned');
          const later = await claimOverdue(client, at(judged, 80));
          expectCount(later, shown ? 0 : 1, `second message, shown=${String(shown)}`);
        }
        return 'a maybe-shown one is never doubled; an undelivered one leaves the next its turn';
      },
    ),
    await attempt('a failed ASAP follow-up is abandoned once the message is answered', async () => {
      await reset(client);
      const judged = nextDay();
      const id = await message(client, { verdictAt: at(judged, 0) });
      const [claimed] = await claimOverdue(client, at(judged, 60));
      if (claimed === undefined) throw new Error('nothing claimed');
      await fail(client, claimed.id, 1);
      expectIds(await claimOverdue(client, at(judged, 61)), [claimed.id], 'the retry');
      await release(client, claimed.id);
      await clear(client, id, 'reply');
      expectCount(await claimOverdue(client, at(judged, 62)), 0, 'after the reply');
      const [row] = await rowsFor(client, 'comm_message_id', id);
      if (row?.abandoned_at === null) throw new Error('not abandoned');
      return 'retried while open, abandoned on the reply';
    }),
  ];
}

/** Claim with the evening round-up on at 20:10. */
function claimToday(client: Client, now: string): Promise<Claim[]> {
  return claim(client, now, { todayAlertTime: '20:10' });
}

/** Start from an empty queue as well: the round-up reads every open message, whoever left it. */
async function resetQueue(client: Client): Promise<void> {
  await reset(client);
  await client.query(
    `update comm_messages set cleared_at = now(), cleared_by = 'reply' where cleared_at is null`,
  );
}

/** Which round-up each queued ask belongs to, as the Worker reads it. */
async function evenings(client: Client, now: string): Promise<Record<string, string | null>> {
  const { rows } = await asRole(client, 'service_role', () =>
    client.query<{ ask: string | null; sender: string; evening: string | null }>(
      `select ask, sender, evening from today_alert_queue($1::timestamptz, $2, '20:10')`,
      [now, ZONE],
    ),
  );
  return Object.fromEntries(rows.map((row) => [row.ask ?? row.sender, row.evening]));
}

function expectEvenings(
  got: Record<string, string | null>,
  want: Record<string, string | null>,
): void {
  const keys = new Set([...Object.keys(got), ...Object.keys(want)]);
  if ([...keys].some((key) => got[key] !== want[key])) {
    throw new Error(`expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
}

async function runTodayOverdueChecks(client: Client): Promise<AssertionResult[]> {
  return [
    await attempt(
      'the Today round-up claims once, inside [20:10, 21:10) Chicago, even with the digest paused',
      async () => {
        const date = ymd(nextDay());
        const open = async (): Promise<void> => {
          await resetQueue(client);
          await pause(client);
          await message(client, { verdictAt: chicago(date, '09:00').toISOString(), tier: 'today' });
        };
        await open();
        expectCount(await claimToday(client, chicago(date, '20:09').toISOString()), 0, '20:09');
        const claims = await claimToday(client, chicago(date, '20:10').toISOString());
        expectCount(claims, 1, '20:10');
        const [row] = claims;
        if (
          row?.kind !== 'comms_today_overdue' ||
          [row.sender, row.account, row.ask, row.title, row.due_time].some((v) => v !== null)
        ) {
          throw new Error(`wrong claim: ${JSON.stringify(row)}`);
        }
        const { rows } = await client.query<{ fire_key: string }>(
          `select fire_key from notifications`,
        );
        if (rows[0]?.fire_key !== date) throw new Error(`keyed ${JSON.stringify(rows)}`);
        await markSent(client, row.id);
        for (const now of minutes(
          chicago(date, '20:11').toISOString(),
          chicago(date, '23:59').toISOString(),
        )) {
          expectCount(await claimToday(client, now), 0, now);
        }

        await open();
        expectCount(await claimToday(client, chicago(date, '21:09').toISOString()), 1, '21:09');
        await open();
        expectCount(await claimToday(client, chicago(date, '21:10').toISOString()), 0, '21:10');
        expectCount(await claim(client, chicago(date, '20:10').toISOString()), 0, 'when off');
        return 'one subject-less claim, keyed on the Chicago date';
      },
    ),
    await attempt(
      'no Today round-up when nothing new was missed: empty, cleared, older, other tiers, too late',
      async () => {
        await resetQueue(client);
        const date = ymd(nextDay());
        const morning = chicago(date, '09:00').toISOString();
        await message(client, { verdictAt: morning, tier: 'today', cleared: true });
        await message(client, { verdictAt: morning, tier: 'whenever' });
        await message(client, { verdictAt: morning, tier: 'asap' });
        // Judged before yesterday's cutoff, and just after today's.
        await message(client, {
          verdictAt: at(chicago(date, '20:10'), -24 * 60),
          tier: 'today',
        });
        await message(client, { verdictAt: at(chicago(date, '20:10'), 1), tier: 'today' });
        for (const now of minutes(
          chicago(date, '20:10').toISOString(),
          chicago(date, '21:10').toISOString(),
        )) {
          expectCount(await claimToday(client, now), 0, now);
        }
        return 'a stale backlog never triggers it, and 20:11 waits for tomorrow';
      },
    ),
    await attempt(
      'a whole thread the owner moves to Today after the cutoff waits for the next evening',
      async () => {
        await resetQueue(client);
        const date = ymd(nextDay());
        const cutoff = chicago(date, '20:10');
        const older = await message(client, {
          verdictAt: at(cutoff, -420),
          tier: 'whenever',
          ask: 'older',
        });
        const lead = await message(client, {
          verdictAt: at(cutoff, -360),
          tier: 'whenever',
          ask: 'lead',
          threadOf: older,
        });
        // The thread route's writes: every message moves, but only the lead gets a correction.
        await client.query(
          `update comm_messages set tier = 'today', judged_by = 'owner' where id = any($1::uuid[])`,
          [[older, lead]],
        );
        await client.query(
          `insert into comm_corrections (message_id, account_label, sender_handle, model_tier,
                                         chosen_tier, kind, created_at)
             values ($1, 'iMessage', 'x', 'whenever', 'today', 'tier_change', $2)`,
          [lead, at(cutoff, 20)],
        );
        expectCount(await claimToday(client, at(cutoff, 20)), 0, 'right after the move');
        expectEvenings(await evenings(client, at(cutoff, 20)), { older: 'next', lead: 'next' });
        expectCount(await claimToday(client, at(cutoff, 24 * 60)), 1, 'the next evening');
        return 'the lead’s correction dates every message the move touched';
      },
    ),
    await attempt('today_alert_queue sorts each Today message into its evening', async () => {
      await resetQueue(client);
      const date = ymd(nextDay());
      const cutoff = chicago(date, '20:10');
      const day = 24 * 60;
      await message(client, { verdictAt: at(cutoff, 1), tier: 'today', ask: 'after' });
      await message(client, { verdictAt: at(cutoff, 0), tier: 'today', ask: 'at cutoff' });
      await message(client, { verdictAt: at(cutoff, 1 - day), tier: 'today', ask: 'last night' });
      await message(client, { verdictAt: at(cutoff, -day), tier: 'today', ask: 'yesterday' });
      await message(client, { verdictAt: at(cutoff, -60), ask: 'asap' });
      await message(client, { verdictAt: at(cutoff, -60), tier: 'whenever', ask: 'whenever' });
      await message(client, { verdictAt: at(cutoff, -60), tier: 'fyi', ask: 'fyi' });

      // The owner moved an old Whenever to Today this afternoon: due this evening.
      const moved = await message(client, {
        verdictAt: at(cutoff, -3 * day),
        tier: 'whenever',
        ask: 'moved',
      });
      await client.query(
        `update comm_messages set tier = 'today', judged_by = 'owner' where id = $1`,
        [moved],
      );
      await client.query(
        `insert into comm_corrections (message_id, account_label, sender_handle, model_tier,
                                       chosen_tier, kind, created_at)
           values ($1, 'iMessage', 'x', 'whenever', 'today', 'tier_change', $2)`,
        [moved, at(cutoff, -120)],
      );
      // No verdict at all: the body failed to decode, so it landed on Today unjudged.
      await client.query(
        `insert into comm_messages (account_id, source_id, thread_key, sender_handle, received_at,
                                    tier, judged_by, classified_at)
           values ($1, $2, $2, 'unjudged', $3, 'today', 'unjudged', $3)`,
        [await account(client), `evening-unjudged-${date}`, at(cutoff, -30)],
      );

      const want = {
        after: 'next',
        'at cutoff': 'this',
        'last night': 'this',
        yesterday: 'earlier',
        // JSON null, as pg returns SQL NULL.
        asap: JSON.parse('null') as null,
        whenever: JSON.parse('null') as null,
        moved: 'this',
        unjudged: 'this',
      };
      expectEvenings(await evenings(client, at(cutoff, 0)), want);
      // A retry past midnight still reads the evening it belongs to.
      expectEvenings(await evenings(client, at(cutoff, 5 * 60)), want);
      return 'by when it became Today, with the cutoff steady past midnight';
    }),
  ];
}
