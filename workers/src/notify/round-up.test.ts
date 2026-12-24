import { type FetchInit, type FetchInput, spyOnFetch } from '../fetch-stub';
import {
  ROUND_UP_ROWS,
  type TodayAlertRow,
  buildTodayOverdue,
  composeTodayOverdue,
  prepareRoundUp,
} from './round-up';

const APP = 'https://alfred-six-gamma.vercel.app';
const WIRE_NULL = JSON.parse('null') as null;

let counter = 0;
/** One queued message; by default its own thread, on Today, due this evening. */
function row(fields: Partial<TodayAlertRow> = {}): TodayAlertRow {
  counter += 1;
  const id = `m${String(counter).padStart(3, '0')}`;
  const tier = fields.tier ?? 'today';
  return {
    id,
    tier,
    account_id: 'a1',
    account_kind: 'gmail',
    thread_key: id,
    received_at: '2031-01-15T15:00:00Z',
    sender: 'Dana',
    account: 'Gmail',
    ask: 'Wants the invoice.',
    evening: tier === 'today' ? 'this' : WIRE_NULL,
    ...fields,
  };
}

describe('prepareRoundUp', () => {
  it('lists each thread once, by its lead, newest first', () => {
    const roundUp = prepareRoundUp([
      row({ thread_key: 't1', received_at: '2031-01-15T15:00:00Z', ask: 'old ask' }),
      row({ thread_key: 't1', received_at: '2031-01-15T16:00:00Z', ask: 'newest ask' }),
      row({ sender: 'Chad', received_at: '2031-01-15T17:00:00Z' }),
    ]);

    expect(roundUp.missed.map(({ sender, ask }) => [sender, ask])).toEqual([
      ['Chad', 'Wants the invoice.'],
      ['Dana', 'newest ask'],
    ]);
    expect(roundUp.older).toBe(0);
  });

  it('leaves out a thread an ASAP message leads, and Whenever threads', () => {
    const roundUp = prepareRoundUp([
      row({ thread_key: 't1' }),
      row({ thread_key: 't1', tier: 'asap' }),
      row({ tier: 'whenever' }),
    ]);

    expect(roundUp).toEqual({ missed: [], older: 0 });
  });

  it('counts a thread whose Today messages are all from earlier evenings', () => {
    const roundUp = prepareRoundUp([
      row(),
      row({ evening: 'earlier' }),
      row({ evening: 'earlier' }),
    ]);

    expect(roundUp.missed).toHaveLength(1);
    expect(roundUp.older).toBe(2);
  });

  it('lists an old thread again when a new Today message lands in it', () => {
    const roundUp = prepareRoundUp([
      row({ thread_key: 't1', evening: 'earlier', received_at: '2031-01-13T15:00:00Z' }),
      row({ thread_key: 't1', evening: 'this', ask: 'asks again' }),
    ]);

    expect(roundUp.missed.map((lead) => lead.ask)).toEqual(['asks again']);
    expect(roundUp.older).toBe(0);
  });

  it('neither lists nor counts a thread that only became Today after the cutoff', () => {
    expect(prepareRoundUp([row({ evening: 'next' })])).toEqual({ missed: [], older: 0 });
  });
});

describe('buildTodayOverdue', () => {
  it('renders the round-up verbatim', () => {
    const roundUp = prepareRoundUp([
      row({ received_at: '2031-01-15T17:00:00Z' }),
      row({ sender: 'A & B', account: 'Work', ask: 'Is <b> ok?' }),
      row({ evening: 'earlier' }),
      row({ evening: 'earlier' }),
      row({ evening: 'earlier' }),
    ]);

    expect(buildTodayOverdue(roundUp, APP)).toEqual({
      html:
        '<b>Due today, unanswered · 2</b>\n' +
        '• Dana · Gmail — Wants the invoice.\n' +
        '• A &amp; B · Work — Is &lt;b&gt; ok?\n' +
        '+3 older still waiting\n' +
        '<a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>',
      plain:
        'Due today, unanswered · 2\n' +
        '• Dana · Gmail — Wants the invoice.\n' +
        '• A & B · Work — Is <b> ok?\n' +
        '+3 older still waiting\n' +
        'https://alfred-six-gamma.vercel.app/comms',
    });
  });

  it('still lists a message with no ask, sender or account', () => {
    const roundUp = prepareRoundUp([
      row({ sender: WIRE_NULL, account: WIRE_NULL, ask: WIRE_NULL }),
    ]);

    expect(buildTodayOverdue(roundUp, APP).plain).toBe(
      `Due today, unanswered · 1\n• Someone\n${APP}/comms`,
    );
  });

  it('caps the rows and every field, staying under Telegram’s 4096 characters', () => {
    const long = 'x'.repeat(1000);
    const rows = Array.from({ length: ROUND_UP_ROWS + 4 }, () =>
      row({ sender: long, account: long, ask: long }),
    );

    const { plain } = buildTodayOverdue(prepareRoundUp(rows), APP);

    expect(plain.split('\n').filter((line) => line.startsWith('• '))).toHaveLength(ROUND_UP_ROWS);
    expect(plain).toContain(`Due today, unanswered · ${String(ROUND_UP_ROWS + 4)}`);
    expect(plain).toContain('\n+4 more\n');
    expect(plain.length).toBeLessThan(4096);
  });
});

describe('composeTodayOverdue', () => {
  const env = {
    SUPABASE_URL: 'https://proj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  };
  const NOW = new Date('2031-01-16T02:10:00.000Z');

  it('reads the queue at the tick’s instant, zone and alert time', async () => {
    const calls: { url: string; body: unknown }[] = [];
    spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
      calls.push({ url: input as string, body: JSON.parse(init?.body as string) as unknown });
      return Promise.resolve(Response.json([row()]));
    });

    const text = await composeTodayOverdue(env, NOW, 'America/Chicago', '20:10', APP);

    expect(calls).toEqual([
      {
        url: 'https://proj.supabase.co/rest/v1/rpc/today_alert_queue',
        body: { p_now: NOW.toISOString(), p_zone: 'America/Chicago', p_alert_time: '20:10' },
      },
    ]);
    expect(text?.plain).toContain('Due today, unanswered · 1');
  });

  it('answers undefined when nothing new is unanswered, whatever is older', async () => {
    spyOnFetch().mockResolvedValue(Response.json([row({ evening: 'earlier' })]));

    await expect(
      composeTodayOverdue(env, NOW, 'America/Chicago', '20:10', APP),
    ).resolves.toBeUndefined();
  });
});
