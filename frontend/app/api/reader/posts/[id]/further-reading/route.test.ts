/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  type MockResult,
  makeChain,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { READER_POST_LIST_COLUMNS, type ReaderPostFurtherReadingRow } from '@/lib/data/reader';
import type { Json } from '@/lib/database.types';
import { pinClock, setClockNow } from '@/lib/pin-clock';
import {
  FURTHER_READING_FIXTURE,
  makeReaderOverview,
  makeReaderPost,
  makeReaderPublication,
} from '@/lib/reader/fixtures';
import { createClient } from '@/lib/supabase/server';
import type { ReaderPostListItem } from '@/lib/types';

import { POST } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

pinClock('2026-10-05T12:00:00.000Z');

const PUBLICATION = makeReaderPublication('Import AI');
const POST_ID = '7a1c2b3a-0000-4000-8000-000000000002';
const [PAPER, ESSAY, NOTES, REPLY] = FURTHER_READING_FIXTURE.map((item) => item.url) as [
  string,
  string,
  string,
  string,
];

const CREDENTIALS = {
  INSTAPAPER_CONSUMER_KEY: 'ck-value',
  INSTAPAPER_CONSUMER_SECRET: 'cs-value',
  INSTAPAPER_ACCESS_TOKEN: 'tk-value',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts-value',
};
const originalEnvironment = { ...process.env };

function configure(configured: boolean): void {
  process.env = Object.fromEntries(
    Object.entries(originalEnvironment).filter(([name]) => !name.startsWith('INSTAPAPER_')),
  ) as NodeJS.ProcessEnv;
  if (configured) Object.assign(process.env, CREDENTIALS);
}

/** The pre-read: the overview and both sent lists. */
function stored(overrides: Partial<ReaderPostFurtherReadingRow> = {}): ReaderPostFurtherReadingRow {
  return {
    overview: makeReaderOverview({ further_reading: FURTHER_READING_FIXTURE }) as unknown as Json,
    further_sent_reader: [],
    further_sent_instapaper: [],
    ...overrides,
  };
}

/** A list row, as the append and the plain read answer it. */
function listRow(overrides: Parameters<typeof makeReaderPost>[1] = {}): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost(PUBLICATION.id, { id: POST_ID, ...overrides });
  return row;
}

function signedIn(row: ReaderPostFurtherReadingRow | null = stored(), appended?: MockResult) {
  const supabase = makeSupabaseDouble({});
  supabase
    .table('reader_posts')
    .maybeSingle.mockResolvedValueOnce({ data: row, error: null })
    .mockResolvedValueOnce({ data: listRow(), error: null });
  supabase.rpc.mockReturnValue(
    makeChain({ single: appended ?? { data: listRow({ further_sent_reader: [PAPER] }) } }),
  );
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

const FOLDERS = [
  { type: 'folder', folder_id: 12, title: 'To Wiki' },
  { type: 'folder', folder_id: 77, title: 'To Reader' },
];

/** Instapaper's answers, in order: one per outbound call. */
function instapaper(...answers: { body: unknown; status?: number }[]) {
  const spy = jest.spyOn(globalThis, 'fetch');
  for (const { body, status = 200 } of answers) {
    spy.mockResolvedValueOnce(Response.json(body, { status }));
  }
  return spy;
}

const saved = (id: number) => ({ body: [{ type: 'bookmark', bookmark_id: id }] });
const failed = (code: number, status = 400) => ({
  body: [{ type: 'error', error_code: code }],
  status,
});

/** Each outbound call, as the path it went to and the form it carried. */
function calls(spy: jest.SpiedFunction<typeof fetch>): [string, Record<string, string>][] {
  return spy.mock.calls.map(([input, init]) => [
    (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(
      'https://www.instapaper.com',
      '',
    ),
    Object.fromEntries(new URLSearchParams(typeof init?.body === 'string' ? init.body : '')),
  ]);
}

function send(body: unknown, id: string = POST_ID): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/reader/posts/${id}/further-reading`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  configure(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('POST /api/reader/posts/[id]/further-reading — sending to the Reader', () => {
  it('saves each link into the To Reader folder by URL, then records them in one append', async () => {
    const supabase = signedIn(stored(), {
      data: listRow({ further_sent_reader: [PAPER, NOTES] }),
    });
    const spy = instapaper({ body: FOLDERS }, saved(1), saved(2));

    const response = await send({ destination: 'reader', urls: [PAPER, NOTES] });

    expect(response.status).toBe(200);
    expect(calls(spy)).toEqual([
      ['/api/1.1/folders/list', {}],
      [
        '/api/1/bookmarks/add',
        {
          url: PAPER,
          title: 'The sim-to-real gap in dexterous manipulation',
          description:
            'The paper behind the lead item — per-task numbers for the folding benchmark.',
          folder_id: '77',
        },
      ],
      [
        '/api/1/bookmarks/add',
        {
          url: NOTES,
          title: 'FoldBench v2 release notes',
          description: 'The eval itself; skim it for the task list.',
          folder_id: '77',
        },
      ],
    ]);
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'reader',
      p_urls: [PAPER, NOTES],
    });
    const body = (await response.json()) as { post: ReaderPostListItem; unsent: string[] };
    expect(body.unsent).toEqual([]);
    expect(body).toMatchObject({ attempted: 2 });
    expect(body).not.toHaveProperty('reason');
    expect(body.post.further_sent_reader).toEqual([PAPER, NOTES]);
  });

  it('answers 409 when Instapaper has no To Reader folder, and saves nothing', async () => {
    const supabase = signedIn();
    const spy = instapaper({ body: [{ type: 'folder', folder_id: 12, title: 'to reader' }] });

    const response = await send({ destination: 'reader', urls: [PAPER] });

    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe(
      'There is no “To Reader” folder in Instapaper',
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers a failed folder list with its mapped status and sentence', async () => {
    signedIn();
    instapaper(failed(1040));

    const response = await send({ destination: 'reader', urls: [PAPER] });

    expect(response.status).toBe(429);
  });
});

describe('POST /api/reader/posts/[id]/further-reading — sending to Instapaper', () => {
  it('saves to Unread — no folder, no folder list — with no content and no tags', async () => {
    const supabase = signedIn(stored(), { data: listRow({ further_sent_instapaper: [ESSAY] }) });
    const spy = instapaper(saved(5));

    const response = await send({ destination: 'instapaper', urls: [ESSAY] });

    expect(response.status).toBe(200);
    expect(calls(spy)).toEqual([
      [
        '/api/1/bookmarks/add',
        {
          url: ESSAY,
          title: 'Why most robotics evals don’t transfer',
          description: 'An essay arguing the suite measures the simulator, not the policy.',
        },
      ],
    ]);
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'instapaper',
      p_urls: [ESSAY],
    });
  });
});

describe('POST /api/reader/posts/[id]/further-reading — partial and failed sends', () => {
  it('marks only what landed, and answers the rest with the failure’s reason', async () => {
    const supabase = signedIn(stored(), { data: listRow({ further_sent_reader: [PAPER] }) });
    instapaper({ body: FOLDERS }, saved(1), { body: 'nope', status: 503 });

    const response = await send({ destination: 'reader', urls: [PAPER, NOTES] });

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'reader',
      p_urls: [PAPER],
    });
    expect(await response.json()).toMatchObject({
      attempted: 2,
      unsent: [NOTES],
      reason: "Instapaper didn't answer",
    });
  });

  it('answers the first failure’s status and sentence when nothing landed, and marks nothing', async () => {
    const supabase = signedIn();
    instapaper(failed(1240), failed(1040));

    const response = await send({ destination: 'instapaper', urls: [PAPER, ESSAY] });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe(
      "Instapaper didn't accept that link",
    );
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('stops starting saves once its time budget is spent, and reports the rest unsent', async () => {
    signedIn(stored(), { data: listRow({ further_sent_instapaper: [PAPER] }) });
    const spy = jest.spyOn(globalThis, 'fetch').mockImplementationOnce(() => {
      // The first save takes the budget: 25 s pass before Instapaper answers.
      setClockNow('2026-10-05T12:00:25.000Z');
      return Promise.resolve(Response.json([{ type: 'bookmark', bookmark_id: 9 }]));
    });

    const response = await send({ destination: 'instapaper', urls: [PAPER, ESSAY, REPLY] });

    expect(response.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({
      attempted: 3,
      unsent: [ESSAY, REPLY],
      reason: 'alfred ran out of time',
    });
  });

  it('answers 500 when the saves landed but the marks could not be written', async () => {
    signedIn(stored(), { data: null, error: { message: 'boom', code: '500' } });
    instapaper(saved(1));

    const response = await send({ destination: 'instapaper', urls: [PAPER] });

    expect(response.status).toBe(500);
  });
});

describe('POST /api/reader/posts/[id]/further-reading — what it will send', () => {
  it('answers the row unchanged when every URL is already sent to either destination', async () => {
    const supabase = signedIn(
      stored({ further_sent_reader: [PAPER], further_sent_instapaper: [ESSAY] }),
    );
    const spy = jest.spyOn(globalThis, 'fetch');

    const response = await send({ destination: 'reader', urls: [PAPER, ESSAY] });

    expect(response.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(supabase.table('reader_posts').select).toHaveBeenCalledWith(READER_POST_LIST_COLUMNS);
    expect(await response.json()).toMatchObject({ post: { id: POST_ID }, unsent: [] });
  });

  it('sends nothing for a URL the current overview no longer lists', async () => {
    const supabase = signedIn();
    const spy = jest.spyOn(globalThis, 'fetch');

    const response = await send({
      destination: 'instapaper',
      urls: ['https://elsewhere.example/x'],
    });

    expect(response.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('sends only the listed, unsent URLs of a mixed request, each once', async () => {
    signedIn(stored({ further_sent_instapaper: [PAPER] }));
    const spy = instapaper(saved(3));

    await send({
      destination: 'instapaper',
      urls: [PAPER, REPLY, 'https://elsewhere.example/x', REPLY],
    });

    expect(calls(spy).map(([, form]) => form['url'])).toEqual([REPLY]);
  });

  it('counts only the links it tried, not ones dropped as sent or no longer listed', async () => {
    signedIn(stored({ further_sent_instapaper: [PAPER] }));
    instapaper(saved(3), { body: 'nope', status: 503 });

    const response = await send({
      destination: 'instapaper',
      urls: [PAPER, REPLY, NOTES, 'https://elsewhere.example/x'],
    });

    expect(await response.json()).toMatchObject({ attempted: 2, unsent: [NOTES] });
  });

  it('sends nothing from a v1 overview with no further reading', async () => {
    signedIn(stored({ overview: makeReaderOverview() as unknown as Json }));
    const spy = jest.spyOn(globalThis, 'fetch');

    const response = await send({ destination: 'instapaper', urls: [PAPER] });

    expect(response.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('POST /api/reader/posts/[id]/further-reading — the function limit', () => {
  it('sets maxDuration above the folder list plus a save started at the budget’s edge', async () => {
    const route = await import('./route');
    expect(route.maxDuration).toBeGreaterThanOrEqual(35);
  });
});

describe('POST /api/reader/posts/[id]/further-reading — refusals', () => {
  it('answers 501 on a deployment with no Instapaper, before reading anything', async () => {
    configure(false);
    const supabase = signedIn();

    const response = await send({ destination: 'reader', urls: [PAPER] });

    expect(response.status).toBe(501);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('answers 404 for a post that is not there', async () => {
    signedIn(null);
    const response = await send({ destination: 'reader', urls: [PAPER] });
    expect(response.status).toBe(404);
  });

  it.each([
    ['an unknown destination', { destination: 'wiki', urls: [PAPER] }],
    ['no URLs', { destination: 'reader', urls: [] }],
    ['a non-web URL', { destination: 'reader', urls: ['javascript:alert(1)'] }],
    [
      'more than ten URLs',
      { destination: 'reader', urls: Array.from({ length: 11 }, () => PAPER) },
    ],
    ['a stray key', { destination: 'reader', urls: [PAPER], extra: true }],
  ])('answers 400 for %s', async (_label, body) => {
    signedIn();
    const response = await send(body);
    expect(response.status).toBe(400);
  });

  it('answers 400 for a malformed id', async () => {
    signedIn();
    const response = await send({ destination: 'reader', urls: [PAPER] }, 'not-a-uuid');
    expect(response.status).toBe(400);
  });

  it('answers 401 when signed out', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await send({ destination: 'reader', urls: [PAPER] });
    expect(response.status).toBe(401);
  });
});
