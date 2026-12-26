import Anthropic from '@anthropic-ai/sdk';

import { type FetchInit, type FetchInput, spyOnFetch } from '../fetch-stub';
import type { NotificationClaim } from './store';
import {
  CONFIG_FAILURE,
  DIGEST_TIME_INVALID,
  MAX_ATTEMPTS,
  NOTIFY_LIMIT,
  type NotifyEnv,
  SUBREQUEST_CEILING,
  SYSTEMIC_FAILURE,
  TODAY_ALERT_TIME_INVALID,
  UNCONFIGURED,
  WORST_CASE_PER_DIGEST,
  WORST_CASE_PER_ROUND_UP,
  dailySchedule,
  runNotifyTick,
  telegramConfig,
} from './tick';

const TOKEN = ['555000111', ':', 'BBG', 'y'.repeat(32)].join('');

const env: NotifyEnv = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  TELEGRAM_BOT_TOKEN: TOKEN,
  TELEGRAM_CHAT_ID: '987654321',
  ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
};

const NOW = new Date('2031-01-15T21:00:00.000Z');

/** A JSON null, as the RPC sends the other kind's fields — parsed, since the literal is banned. */
const WIRE_NULL = JSON.parse('null') as null;

/** A console stub that swallows the line. */
function silence(): void {
  // Deliberately nothing: the test asserts on the spy's calls, not on output.
}

function asap(id: string, attempts = 0): NotificationClaim {
  return {
    id,
    kind: 'comms_asap',
    attempts,
    sender: 'Dana',
    account: 'iMessage',
    ask: 'Asks whether you can pick up the kids at 4 today.',
    title: WIRE_NULL,
    due_time: WIRE_NULL,
  };
}

function due(id: string, attempts = 0): NotificationClaim {
  return {
    id,
    kind: 'task_due',
    attempts,
    sender: WIRE_NULL,
    account: WIRE_NULL,
    ask: WIRE_NULL,
    title: 'Call the dentist about the crown',
    due_time: '15:00:00',
  };
}

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

/**
 * Route the tick's fetches: the claim RPC answers `claims`, each Telegram send takes the next
 * reply from `telegram` (repeating the last), and every PATCH succeeds.
 */
function mockWorld(claims: NotificationClaim[], telegram: (() => Response)[] = [ok]) {
  const calls: Call[] = [];
  let send = 0;
  const spy = spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
    const url = input as string;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>,
    });
    if (url.includes('/rpc/claim_notifications')) return Promise.resolve(Response.json(claims));
    if (url.includes('api.telegram.org')) {
      const reply = telegram[Math.min(send, telegram.length - 1)] ?? ok;
      send += 1;
      return Promise.resolve(reply());
    }
    return Promise.resolve(Response.json([{}]));
  });
  return { calls, spy };
}

let messageId = 100;
function ok(): Response {
  messageId += 1;
  return Response.json({ ok: true, result: { message_id: messageId } });
}
const REFUSED = { ok: false, description: 'nope' };
const status =
  (code: number, body: Record<string, unknown> = REFUSED) =>
  (): Response =>
    Response.json(body, { status: code });

const sends = (calls: Call[]): Call[] => calls.filter((call) => call.url.includes('telegram'));
const patches = (calls: Call[]): Call[] => calls.filter((call) => call.method === 'PATCH');

describe('runNotifyTick — configuration', () => {
  it.each(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'ALFRED_APP_URL'] as const)(
    'makes no RPC and no send when %s is missing',
    async (name) => {
      const { spy } = mockWorld([asap('n1')]);
      const log = jest.spyOn(console, 'log').mockImplementation(silence);
      const { [name]: _unset, ...partial } = env;

      const result = await runNotifyTick(partial, NOW);

      expect(spy).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(UNCONFIGURED);
      expect(result).toMatchObject({ claimed: 0, sent: 0, aborted: false });
    },
  );

  it('aborts and claims nothing when the zone is missing', async () => {
    const { spy } = mockWorld([asap('n1')]);
    const error = jest.spyOn(console, 'error').mockImplementation(silence);
    const { CLASSIFIER_TIMEZONE: _unset, ...noZone } = env;

    const result = await runNotifyTick(noZone, NOW);

    expect(spy).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(CONFIG_FAILURE);
    expect(result.aborted).toBe(true);
  });

  it('reads the configuration only when all three are set', () => {
    expect(telegramConfig(env)).toEqual({
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_CHAT_ID: '987654321',
      appUrl: 'https://alfred-six-gamma.vercel.app',
    });
    expect(telegramConfig({ ...env, TELEGRAM_CHAT_ID: '' })).toBeUndefined();
    expect(telegramConfig({ ...env, TELEGRAM_BOT_TOKEN: '  ' })).toBeUndefined();
  });
});

describe('runNotifyTick — the happy path', () => {
  it('claims at the given instant in the classifier zone, sends each claim, and records it', async () => {
    const { calls } = mockWorld([asap('n1'), due('n2')]);

    const result = await runNotifyTick(env, NOW);

    expect(result).toEqual({
      claimed: 2,
      sent: 2,
      failed: 0,
      abandoned: 0,
      aborted: false,
      failures: [],
      subrequests: 5,
    });
    expect(calls[0]?.url).toBe('https://proj.supabase.co/rest/v1/rpc/claim_notifications');
    expect(calls[0]?.body).toEqual({
      p_now: '2031-01-15T21:00:00.000Z',
      p_zone: 'America/Chicago',
      p_limit: NOTIFY_LIMIT,
      p_asap_overdue: true,
    });

    const [comms, task] = sends(calls);
    expect(comms?.body['text']).toBe(
      '<b>ASAP</b> · Dana · iMessage\nAsks whether you can pick up the kids at 4 today.\n' +
        '<a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>',
    );
    expect(task?.body['text']).toBe(
      '<b>Due 3:00 PM</b>\nCall the dentist about the crown\n' +
        '<a href="https://alfred-six-gamma.vercel.app/today">Open Today</a>',
    );

    const [first] = patches(calls);
    expect(first?.url).toContain('/rest/v1/notifications?id=eq.n1');
    expect(first?.body).toEqual({
      sent_at: expect.any(String) as unknown,
      telegram_message_id: expect.any(Number) as unknown,
      text: comms?.body['text'],
    });
  });

  it('records the plain text when that is what got through', async () => {
    const { calls } = mockWorld([due('n1')], [status(400), ok]);

    await runNotifyTick(env, NOW);

    const [patch] = patches(calls);
    expect(patch?.body['text']).toBe(
      'Due 3:00 PM\nCall the dentist about the crown\nhttps://alfred-six-gamma.vercel.app/today',
    );
  });
});

describe('runNotifyTick — failures', () => {
  it('stops at a 429 without counting an attempt, leaving the rest for the next tick', async () => {
    const { calls } = mockWorld(
      [asap('n1'), asap('n2'), asap('n3')],
      [ok, status(429, { ok: false, parameters: { retry_after: 3 } })],
    );

    const result = await runNotifyTick(env, NOW);

    expect(sends(calls)).toHaveLength(2);
    // n1's sent stamp, then one release of the rate-limited claim and the one never reached.
    const [, released] = patches(calls);
    expect(patches(calls)).toHaveLength(2);
    expect(decodeURIComponent(released?.url ?? '')).toContain('id=in.(n2,n3)');
    expect(released?.body).toEqual({ leased_at: WIRE_NULL });
    expect(result).toMatchObject({ sent: 1, failed: 0, aborted: false });
    expect(result.failures).toEqual([
      'rate limited (retry after 3s) — the rest wait for the next tick',
    ]);
  });

  it.each([
    ['a 5xx', status(502), 'HTTP 502: nope'],
    [
      'a timeout',
      (): Response => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
      'TimeoutError: The operation was aborted due to timeout',
    ],
  ])(
    'keeps the lease on a send that may have been shown (%s), and stops the tick',
    async (_label, reply, error) => {
      const { calls } = mockWorld([asap('n1', 1), asap('n2')], [reply, ok]);

      const result = await runNotifyTick(env, NOW);

      // Telegram is struggling: nothing more is sent this tick.
      expect(sends(calls)).toHaveLength(1);
      const [attempt, released] = patches(calls);
      expect(attempt?.url).toContain('id=eq.n1');
      // Counted but still leased, so the RPC abandons it rather than resend it.
      expect(attempt?.body).toEqual({ attempts: 2, last_error: error });
      // Only the claim never tried goes back for the next tick.
      expect(decodeURIComponent(released?.url ?? '')).toContain('id=in.(n2)');
      expect(patches(calls)).toHaveLength(2);
      expect(result).toMatchObject({ sent: 0, failed: 1, abandoned: 1, aborted: false });
      expect(result.failures).toEqual([
        `comms_asap n1: ${error} — may have been shown, so it is not resent`,
      ]);
    },
  );

  it('reports a failure on a claim’s last attempt as abandoned', async () => {
    mockWorld([asap('n1', MAX_ATTEMPTS - 1)], [status(400)]);

    await expect(runNotifyTick(env, NOW)).resolves.toMatchObject({ failed: 1, abandoned: 1 });
    expect(MAX_ATTEMPTS).toBe(3);
  });

  it('counts a 400 that survived the plain-text resend as an attempt', async () => {
    const { calls } = mockWorld([asap('n1')], [status(400)]);

    const result = await runNotifyTick(env, NOW);

    expect(sends(calls)).toHaveLength(2);
    expect(patches(calls)[0]?.body).toEqual({
      attempts: 1,
      last_error: 'HTTP 400: nope',
      leased_at: WIRE_NULL,
    });
    expect(result.failed).toBe(1);
  });

  it.each([401, 403])('aborts on a %i with a banner and counts no attempt', async (code) => {
    const { calls } = mockWorld([asap('n1'), asap('n2')], [status(code)]);
    const error = jest.spyOn(console, 'error').mockImplementation(silence);

    const result = await runNotifyTick(env, NOW);

    expect(sends(calls)).toHaveLength(1);
    // No attempt counted: the only write releases both claims for the next tick.
    expect(patches(calls).map((call) => [decodeURIComponent(call.url), call.body])).toEqual([
      [expect.stringContaining('id=in.(n1,n2)') as unknown, { leased_at: WIRE_NULL }],
    ]);
    expect(result.aborted).toBe(true);
    expect(error).toHaveBeenCalledWith(`${SYSTEMIC_FAILURE}: HTTP ${String(code)}: nope`);
  });

  it('counts a claim that came back without its fields rather than sending a blank ping', async () => {
    const { calls } = mockWorld([{ ...asap('n1'), ask: WIRE_NULL }]);

    const result = await runNotifyTick(env, NOW);

    expect(sends(calls)).toHaveLength(0);
    expect(result.failed).toBe(1);
  });

  it('never releases a ping Telegram accepted but that failed to record, so it is never resent', async () => {
    const calls: Call[] = [];
    spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
      const url = input as string;
      calls.push({
        url: decodeURIComponent(url),
        method: init?.method ?? 'GET',
        body: JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>,
      });
      if (url.includes('/rpc/')) return Promise.resolve(Response.json([asap('n1'), asap('n2')]));
      if (url.includes('telegram')) return Promise.resolve(ok());
      // The sent stamp for n1 fails; the release that follows succeeds.
      if (url.includes('id=eq.n1')) return Promise.resolve(new Response('down', { status: 503 }));
      return Promise.resolve(Response.json([{}]));
    });

    const result = await runNotifyTick(env, NOW);

    expect(result.aborted).toBe(true);
    expect(result.failures[0]).toContain('record failed');
    const released = patches(calls).filter((call) => 'leased_at' in call.body);
    expect(released.map((call) => call.url)).toEqual([expect.stringContaining('id=in.(n2)')]);
  });

  it('never releases an uncertain send whose attempt failed to record, so it is never resent', async () => {
    const calls: Call[] = [];
    spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
      const url = decodeURIComponent(input as string);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>,
      });
      if (url.includes('/rpc/')) return Promise.resolve(Response.json([asap('n1'), asap('n2')]));
      if (url.includes('telegram')) return Promise.resolve(status(502)());
      // Counting n1's uncertain attempt fails; the release that follows succeeds.
      if (url.includes('id=eq.n1')) return Promise.resolve(new Response('down', { status: 503 }));
      return Promise.resolve(Response.json([{}]));
    });

    const result = await runNotifyTick(env, NOW);

    expect(result.aborted).toBe(true);
    const released = patches(calls).filter((call) => 'leased_at' in call.body);
    expect(released.map((call) => call.url)).toEqual([expect.stringContaining('id=in.(n2)')]);
  });

  it('reports a release that fails without throwing', async () => {
    spyOnFetch().mockImplementation((input: FetchInput) => {
      const url = input as string;
      if (url.includes('/rpc/')) return Promise.resolve(Response.json([asap('n1'), asap('n2')]));
      if (url.includes('telegram')) return Promise.resolve(status(401)());
      return Promise.resolve(new Response('down', { status: 503 }));
    });
    jest.spyOn(console, 'error').mockImplementation(silence);

    const result = await runNotifyTick(env, NOW);

    expect(result.failures.at(-1)).toMatch(/^release failed: Supabase PATCH notifications/);
  });

  it('reports a failed claim RPC as an aborted tick, not a throw', async () => {
    spyOnFetch().mockResolvedValue(new Response('down', { status: 503 }));

    const result = await runNotifyTick(env, NOW);

    expect(result.aborted).toBe(true);
    expect(result.failures[0]).toContain('claim failed');
  });

  it('never logs or reports the bot token', async () => {
    spyOnFetch().mockImplementation((input: FetchInput) =>
      (input as string).includes('telegram')
        ? Promise.reject(new TypeError(`fetch failed: ${input as string}`))
        : Promise.resolve(Response.json([asap('n1')])),
    );
    const logged: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }

    const result = await runNotifyTick(env, NOW);

    expect(result.failed).toBe(1);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(logged.join('\n')).not.toContain(TOKEN);
  });
});

describe('the subrequest budget', () => {
  it('holds a full tick of sends inside the ceiling: 1 + 2 × NOTIFY_LIMIT', async () => {
    const claims = Array.from({ length: NOTIFY_LIMIT }, (_unused, index) =>
      asap(`n${String(index)}`),
    );
    const { spy } = mockWorld(claims);

    const result = await runNotifyTick(env, NOW);

    expect(result.sent).toBe(NOTIFY_LIMIT);
    expect(spy).toHaveBeenCalledTimes(1 + 2 * NOTIFY_LIMIT);
    expect(1 + 2 * NOTIFY_LIMIT).toBeLessThanOrEqual(SUBREQUEST_CEILING);
  });

  it('stops before the ceiling when every send needs the plain-text resend', async () => {
    // Every first send 400s and every resend succeeds: three subrequests a claim.
    const claims = Array.from({ length: NOTIFY_LIMIT }, (_unused, index) =>
      asap(`n${String(index)}`),
    );
    let sent = 0;
    const spy = spyOnFetch().mockImplementation((input: FetchInput) => {
      const url = input as string;
      if (url.includes('/rpc/')) return Promise.resolve(Response.json(claims));
      if (url.includes('telegram')) {
        sent += 1;
        return Promise.resolve(sent % 2 === 1 ? status(400)() : ok());
      }
      return Promise.resolve(Response.json([{}]));
    });

    const result = await runNotifyTick(env, NOW);

    expect(spy.mock.calls.length).toBeLessThanOrEqual(SUBREQUEST_CEILING);
    expect(result.sent).toBe(Math.floor((SUBREQUEST_CEILING - 1) / 3));
    expect(result.aborted).toBe(false);
  });
});

const down = () => new Response('down', { status: 503 });

describe('the subrequests a tick reports', () => {
  const noFields = { ...asap('n1'), ask: WIRE_NULL };

  it.each<[string, NotificationClaim[], (() => Response)[], number]>([
    ['nothing due', [], [ok], 1],
    ['two sends', [asap('n1'), due('n2')], [ok], 5],
    ['a plain-text resend', [asap('n1')], [status(400), ok], 4],
    ['a counted rejection', [asap('n1')], [status(400)], 4],
    ['a claim missing its fields', [noFields], [ok], 2],
    ['an uncertain send, the rest released', [asap('n1'), asap('n2')], [status(502)], 4],
    ['a rate limit, all released', [asap('n1'), asap('n2')], [status(429)], 3],
    ['a systemic stop, all released', [asap('n1')], [status(401)], 3],
  ])('are the fetches it made: %s', async (_label, claims, telegram, expected) => {
    const { spy } = mockWorld(claims, telegram);
    jest.spyOn(console, 'error').mockImplementation(silence);

    const result = await runNotifyTick(env, NOW);

    expect(result.subrequests).toBe(expected);
    expect(spy).toHaveBeenCalledTimes(expected);
  });

  it('count a claim RPC that failed, and a recording and a release that failed', async () => {
    spyOnFetch().mockImplementation(() => Promise.resolve(down()));
    await expect(runNotifyTick(env, NOW)).resolves.toMatchObject({ subrequests: 1 });

    const spy = spyOnFetch().mockImplementation((input: FetchInput) => {
      const url = input as string;
      if (url.includes('/rpc/')) return Promise.resolve(Response.json([asap('n1'), asap('n2')]));
      return Promise.resolve(url.includes('telegram') ? ok() : down());
    });
    spy.mockClear();
    const result = await runNotifyTick(env, NOW);
    // The claim, one send, its failed recording, the failed release of the other.
    expect(result.subrequests).toBe(4);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it('are none at all while the tick is off or misconfigured', async () => {
    jest.spyOn(console, 'log').mockImplementation(silence);
    jest.spyOn(console, 'error').mockImplementation(silence);
    const { TELEGRAM_BOT_TOKEN: _token, ...off } = env;
    const { CLASSIFIER_TIMEZONE: _zone, ...noZone } = env;
    await expect(runNotifyTick(off, NOW)).resolves.toMatchObject({ subrequests: 0 });
    await expect(runNotifyTick(noZone, NOW)).resolves.toMatchObject({ subrequests: 0 });
  });
});

/** A model reply carrying `text` as the opener — only the fields the opener reads. */
function opener(text: string): Anthropic.Message {
  return {
    content: [{ type: 'text', text: JSON.stringify({ opener: text }) }],
    stop_reason: 'end_turn',
  } as unknown as Anthropic.Message;
}

function mockModel(): jest.SpyInstance {
  return jest.spyOn(Anthropic.Messages.prototype, 'create');
}

describe('runNotifyTick — the morning digest', () => {
  const digestEnv: NotifyEnv = {
    ...env,
    DIGEST_TIME: '07:00',
    DIGEST_MODEL: 'claude-sonnet-5',
    ANTHROPIC_API_KEY: 'sk-ant-test-key',
  };

  function digest(id: string, attempts = 0): NotificationClaim {
    return {
      id,
      kind: 'morning_digest',
      attempts,
      sender: WIRE_NULL,
      account: WIRE_NULL,
      ask: WIRE_NULL,
      title: WIRE_NULL,
      due_time: WIRE_NULL,
    };
  }

  const FACTS = {
    tasks: [
      {
        id: 't1',
        parent_id: WIRE_NULL,
        title: 'Send RealPlay October invoice',
        status: 'active',
        priority: WIRE_NULL,
        due_date: '2031-01-13',
        due_time: WIRE_NULL,
        created_at: '2031-01-01T00:00:00Z',
      },
    ],
    comms: { counts: { asap: 0, today: 0, whenever: 2 }, asks: [] },
    reader_waiting: 4,
    plan: WIRE_NULL,
  };

  /** Like `mockWorld`, plus the facts RPC; `facts` answers it (a thrower fails it). */
  function digestWorld(
    claims: NotificationClaim[],
    options: { facts?: () => Response; telegram?: (() => Response)[] } = {},
  ) {
    const calls: Call[] = [];
    let send = 0;
    const telegram = options.telegram ?? [ok];
    const spy = spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
      const url = input as string;
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>,
      });
      if (url.includes('/rpc/claim_notifications')) return Promise.resolve(Response.json(claims));
      if (url.includes('/rpc/digest_facts')) {
        return Promise.resolve((options.facts ?? (() => Response.json(FACTS)))());
      }
      if (url.includes('api.telegram.org')) {
        const reply = telegram[Math.min(send, telegram.length - 1)] ?? ok;
        send += 1;
        return Promise.resolve(reply());
      }
      return Promise.resolve(Response.json([{}]));
    });
    return { calls, spy };
  }

  it('passes DIGEST_TIME to the claim, and leaves it out when blank', async () => {
    const { calls } = digestWorld([]);
    await runNotifyTick(digestEnv, NOW);
    expect(calls[0]?.body['p_digest_time']).toBe('07:00');

    const blank = digestWorld([]);
    await runNotifyTick({ ...digestEnv, DIGEST_TIME: '' }, NOW);
    expect(blank.calls[0]?.body).not.toHaveProperty('p_digest_time');
  });

  it.each(['7:00', '24:00', '07:60', '07:00:00', 'seven'])(
    'logs a malformed DIGEST_TIME (%s), turns the digest off, and still sends the other pings',
    async (value) => {
      const { calls } = digestWorld([asap('n1')]);
      const error = jest.spyOn(console, 'error').mockImplementation(silence);

      const result = await runNotifyTick({ ...digestEnv, DIGEST_TIME: value }, NOW);

      expect(error).toHaveBeenCalledWith(DIGEST_TIME_INVALID);
      expect(calls[0]?.body).not.toHaveProperty('p_digest_time');
      expect(result.sent).toBe(1);
    },
  );

  it('reads DIGEST_TIME as HH:MM on a 24-hour clock', () => {
    expect(dailySchedule('07:00')).toEqual({ time: '07:00' });
    expect(dailySchedule(' 23:59 ')).toEqual({ time: '23:59' });
    expect(dailySchedule()).toEqual({ off: 'unset' });
    expect(dailySchedule('  ')).toEqual({ off: 'unset' });
    expect(dailySchedule('7:00')).toEqual({ off: 'invalid' });
  });

  it('builds the digest from the facts and the opener, sends it, and records what was sent', async () => {
    mockModel().mockResolvedValue(opener('The invoice is late — start there.'));
    const { calls } = digestWorld([digest('d1')]);

    const result = await runNotifyTick(digestEnv, NOW);

    // The claim, the digest's build at its worst case (3), the send and its recording.
    expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0, subrequests: 6 });
    const facts = calls.find((call) => call.url.includes('/rpc/digest_facts'));
    expect(facts?.body).toEqual({ p_now: NOW.toISOString(), p_zone: 'America/Chicago' });
    const [send] = sends(calls);
    const html = send?.body['text'] as string;
    expect(html).toMatch(/^<b>Good morning · Wednesday, Jan 15<\/b>\n<i>The invoice is late/);
    expect(html).toContain('• Send RealPlay October invoice — <i>2 days late</i>');
    expect(html).toContain('<b>Comms · 0 ASAP · 0 today · 2 whenever</b>');
    expect(html).toContain('<b>Reader · 4 waiting</b>');
    const [patch] = patches(calls);
    expect(patch?.body['text']).toBe(html);
  });

  it('sends the no-model form on the same tick when the opener fails, counting nothing', async () => {
    mockModel().mockRejectedValue(new Anthropic.APIConnectionTimeoutError());
    const warn = jest.spyOn(console, 'warn').mockImplementation(silence);
    const { calls } = digestWorld([digest('d1')]);

    const result = await runNotifyTick(digestEnv, NOW);

    expect(result).toMatchObject({ sent: 1, failed: 0 });
    expect(warn).toHaveBeenCalledWith('digest: opener unavailable — Request timed out.');
    expect(sends(calls)[0]?.body['text']).toMatch(
      /^<b>Good morning · Wednesday, Jan 15<\/b>\n\n<b>Due · 1<\/b>/,
    );
    expect(patches(calls).some((call) => 'attempts' in call.body)).toBe(false);
  });

  it('logs an unreadable plan and still sends, as if no plan covered today', async () => {
    mockModel().mockRejectedValue(new Anthropic.APIConnectionTimeoutError());
    const warn = jest.spyOn(console, 'warn').mockImplementation(silence);
    const { calls } = digestWorld([digest('d1')], {
      facts: () =>
        Response.json({ ...FACTS, plan: { id: 'plan-9', uploaded_at: 'x', html: '<html>' } }),
    });

    const result = await runNotifyTick(digestEnv, NOW);

    expect(result.sent).toBe(1);
    expect(warn).toHaveBeenCalledWith('digest: plan unreadable (plan-9)');
    expect(sends(calls)[0]?.body['text']).not.toContain('Plan for today');
  });

  it('counts a failed facts read as an attempt and sends nothing for it', async () => {
    const model = mockModel();
    const { calls } = digestWorld([digest('d1', 1), due('n2')], {
      facts: () => Response.json({ message: 'boom' }, { status: 500 }),
    });

    const result = await runNotifyTick(digestEnv, NOW);

    expect(model).not.toHaveBeenCalled();
    // The claim, the facts and the count for the digest, a send and its recording for the ping.
    expect(result).toMatchObject({ failed: 1, sent: 1, subrequests: 5 });
    expect(result.failures[0]).toMatch(/^morning_digest d1: digest facts failed: Supabase/);
    const [counted] = patches(calls);
    expect(counted?.body).toMatchObject({ attempts: 2 });
    expect(sends(calls)).toHaveLength(1);
  });

  it('rebuilds on a retry, so the recorded text is the one that finally went out', async () => {
    mockModel()
      .mockResolvedValueOnce(opener('First try.'))
      .mockResolvedValueOnce(opener('Second try.'));
    // A 400 even as plain text: Telegram definitely showed nothing, so the next tick retries.
    const first = digestWorld([digest('d1')], { telegram: [status(400)] });
    const failed = await runNotifyTick(digestEnv, NOW);
    expect(failed.failed).toBe(1);
    expect(patches(first.calls)[0]?.body).toMatchObject({ attempts: 1, leased_at: WIRE_NULL });

    const second = digestWorld([digest('d1', 1)]);
    const sent = await runNotifyTick(digestEnv, new Date(NOW.getTime() + 60_000));
    expect(sent.sent).toBe(1);
    expect(patches(second.calls)[0]?.body['text']).toContain('<i>Second try.</i>');
  });

  it('keeps a timed-out digest leased, so the 07:01 tick cannot send a second one', async () => {
    // ALF-345: Telegram delivered the 07:00 send, but the reply never made it back. The tick read
    // that as a failure, released the claim, and 07:01 rebuilt and sent the digest again.
    mockModel().mockResolvedValue(opener('First try.'));
    const { calls } = digestWorld([digest('d1')], {
      telegram: [
        (): Response => {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
      ],
    });

    const result = await runNotifyTick(digestEnv, NOW);

    expect(sends(calls)).toHaveLength(1);
    // The one write counts the attempt and leaves the lease: no later tick may resend it.
    expect(patches(calls).map((call) => call.body)).toEqual([
      { attempts: 1, last_error: 'TimeoutError: The operation was aborted due to timeout' },
    ]);
    expect(result).toMatchObject({ sent: 0, failed: 1, abandoned: 1 });
  });

  it('starts a digest only when its own worst case (6) still fits the budget', async () => {
    mockModel().mockResolvedValue(opener('x'));
    // Fifteen resends cost 1 + 15 × 3 = 46: a 3-request ping still fits, a digest does not.
    const fill = Array.from({ length: 15 }, (_unused, index) => asap(`n${String(index)}`));
    let sent = 0;
    const route = (claims: NotificationClaim[]) =>
      spyOnFetch().mockImplementation((input: FetchInput) => {
        const url = input as string;
        if (url.includes('/rpc/claim_notifications')) return Promise.resolve(Response.json(claims));
        if (url.includes('/rpc/digest_facts')) return Promise.resolve(Response.json(FACTS));
        if (url.includes('telegram')) {
          sent += 1;
          return Promise.resolve(sent % 2 === 1 ? status(400)() : ok());
        }
        return Promise.resolve(Response.json([{}]));
      });

    const withPing = route([...fill, due('last')]);
    const pinged = await runNotifyTick(digestEnv, NOW);
    expect(pinged.sent).toBe(16);
    expect(withPing.mock.calls.length).toBeLessThanOrEqual(SUBREQUEST_CEILING);
    withPing.mockRestore();

    sent = 0;
    const withDigest = route([...fill, digest('d1')]);
    const stopped = await runNotifyTick(digestEnv, NOW);
    expect(stopped.sent).toBe(15);
    const urls = withDigest.mock.calls.map(([input]) => input as string);
    expect(urls.some((url) => url.includes('digest_facts'))).toBe(false);
    expect(WORST_CASE_PER_DIGEST).toBe(6);
  });
});

const roundUp = (id: string, attempts = 0): NotificationClaim => ({
  ...due(id, attempts),
  kind: 'comms_today_overdue',
  title: WIRE_NULL,
  due_time: WIRE_NULL,
});

/** Like `mockWorld`, with `queue` answering the round-up's read. */
function alertWorld(claims: NotificationClaim[], queue: () => Response) {
  const calls: Call[] = [];
  spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
    const url = input as string;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>,
    });
    if (url.includes('/rpc/claim_notifications')) return Promise.resolve(Response.json(claims));
    if (url.includes('/rpc/today_alert_queue')) return Promise.resolve(queue());
    return Promise.resolve(url.includes('telegram') ? ok() : Response.json([{}]));
  });
  return calls;
}

describe('runNotifyTick — unanswered messages', () => {
  const alertEnv: NotifyEnv = { ...env, TODAY_ALERT_TIME: '20:10' };
  const queued = {
    id: 'm1',
    tier: 'today',
    account_id: 'a1',
    account_kind: 'gmail',
    thread_key: 't1',
    received_at: '2031-01-15T15:00:00Z',
    sender: 'Chad',
    account: 'Gmail',
    ask: 'Wants your read on the release notes.',
    evening: 'this',
  };

  it('follows up an ASAP message with its own text', async () => {
    const { calls } = mockWorld([{ ...asap('n1'), kind: 'comms_asap_overdue' }]);

    await runNotifyTick(env, NOW);

    expect(sends(calls)[0]?.body['text']).toBe(
      '<b>ASAP, unanswered for an hour</b> · Dana · iMessage\n' +
        'Asks whether you can pick up the kids at 4 today.\n' +
        '<a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>',
    );
  });

  it('passes TODAY_ALERT_TIME to the claim, and leaves it out when blank or malformed', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(silence);
    const { calls } = mockWorld([]);

    await runNotifyTick(alertEnv, NOW);
    expect(calls[0]?.body['p_today_alert_time']).toBe('20:10');
    await runNotifyTick({ ...alertEnv, TODAY_ALERT_TIME: '' }, NOW);
    expect(calls[1]?.body).not.toHaveProperty('p_today_alert_time');
    expect(error).not.toHaveBeenCalled();
    await runNotifyTick({ ...alertEnv, TODAY_ALERT_TIME: '8pm', DIGEST_TIME: '07:10' }, NOW);
    expect(calls[2]?.body).not.toHaveProperty('p_today_alert_time');
    expect(calls[2]?.body['p_digest_time']).toBe('07:10');
    expect(error).toHaveBeenCalledWith(TODAY_ALERT_TIME_INVALID);
  });

  it('builds the round-up from the queue, sends it, and records what was sent', async () => {
    const calls = alertWorld([roundUp('r1')], () => Response.json([queued]));

    const result = await runNotifyTick(alertEnv, NOW);

    expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0 });
    expect(result.subrequests).toBe(calls.length);
    const html = sends(calls)[0]?.body['text'];
    expect(html).toBe(
      '<b>Due today, unanswered · 1</b>\n' +
        '• Chad · Gmail — Wants your read on the release notes.\n' +
        '<a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>',
    );
    expect(patches(calls)[0]?.body['text']).toBe(html);
  });

  it('abandons a round-up with nothing left to say, sending nothing', async () => {
    const calls = alertWorld([roundUp('r1'), due('n2')], () => Response.json([]));

    const result = await runNotifyTick(alertEnv, NOW);

    expect(result).toMatchObject({ claimed: 2, sent: 1, failed: 0, failures: [] });
    expect(result.subrequests).toBe(calls.length);
    expect(sends(calls)).toHaveLength(1);
    expect(patches(calls)[0]?.url).toContain('id=eq.r1');
    expect(patches(calls)[0]?.body).toEqual({ abandoned_at: NOW.toISOString() });
    expect(patches(calls)).toHaveLength(2);
  });

  it('counts a failed queue read as an attempt and still sends the rest', async () => {
    const calls = alertWorld([roundUp('r1', 1), due('n2')], () =>
      Response.json({ message: 'boom' }, { status: 500 }),
    );

    const result = await runNotifyTick(alertEnv, NOW);

    expect(result).toMatchObject({ failed: 1, sent: 1 });
    expect(result.subrequests).toBe(calls.length);
    expect(result.failures[0]).toMatch(/^comms_today_overdue r1: round-up read failed: Supabase/);
    expect(patches(calls)[0]?.body).toMatchObject({ attempts: 2, leased_at: WIRE_NULL });
  });

  it('starts a round-up only when its own worst case (4) still fits the budget', async () => {
    // Fifteen resends cost 1 + 15 × 3 = 46: a 3-request ping still fits, a round-up does not.
    const fill = Array.from({ length: 15 }, (_unused, index) => asap(`n${String(index)}`));
    let sent = 0;
    const spy = spyOnFetch().mockImplementation((input: FetchInput) => {
      const url = input as string;
      if (url.includes('/rpc/claim_notifications')) {
        return Promise.resolve(Response.json([...fill, roundUp('r1')]));
      }
      if (url.includes('telegram')) {
        sent += 1;
        return Promise.resolve(sent % 2 === 1 ? status(400)() : ok());
      }
      return Promise.resolve(Response.json([{}]));
    });

    const result = await runNotifyTick(alertEnv, NOW);

    expect(result.sent).toBe(15);
    const urls = spy.mock.calls.map(([input]) => input as string);
    expect(urls.some((url) => url.includes('today_alert_queue'))).toBe(false);
    expect(WORST_CASE_PER_ROUND_UP).toBe(4);
  });
});
