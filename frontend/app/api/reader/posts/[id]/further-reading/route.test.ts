/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  makeChain,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { READER_POST_LIST_COLUMNS } from '@/lib/data/reader';
import { pinClock, setClockNow } from '@/lib/pin-clock';
import { makeFurtherReading, makeReaderOverview, makeReaderPost } from '@/lib/reader/fixtures';
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const NOW = '2026-09-24T12:00:00.000Z';
pinClock(NOW);

const POST_ID = '11111111-1111-4111-8111-111111111111';
const PIECES = makeFurtherReading();

function piece(index: number) {
  const found = PIECES[index];
  if (found === undefined) throw new Error(`the fixture holds no piece ${String(index)}`);
  return found;
}

const FIRST = piece(0);
const SECOND = piece(1);
const THIRD = piece(2);

/** What the route's pre-read hands back. */
function stored(sentReader: string[] = [], sentInstapaper: string[] = []) {
  return {
    overview: makeReaderOverview({ further_reading: PIECES }),
    further_sent_reader: sentReader,
    further_sent_instapaper: sentInstapaper,
  };
}

/** A list row — what the append answers, and what an unchanged send reads back. */
function listRow(sentReader: string[] = [], sentInstapaper: string[] = []) {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost('pub-1', {
    id: POST_ID,
    gmail_message_id: 'gmail-1',
    received_at: '2026-09-23T12:00:00.000Z',
    further_sent_reader: sentReader,
    further_sent_instapaper: sentInstapaper,
  });
  return row;
}

const CREDENTIALS = {
  INSTAPAPER_CONSUMER_KEY: 'ck',
  INSTAPAPER_CONSUMER_SECRET: 'cs',
  INSTAPAPER_ACCESS_TOKEN: 'tk',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts',
};

const originalEnvironment = { ...process.env };

function configure(configured: boolean): void {
  process.env = Object.fromEntries(
    Object.entries(originalEnvironment).filter(([name]) => !name.startsWith('INSTAPAPER_')),
  ) as NodeJS.ProcessEnv;
  if (configured) Object.assign(process.env, CREDENTIALS);
}

function signedIn(
  row: ReturnType<typeof stored> | null = stored(),
  appended: ReturnType<typeof listRow> = listRow([FIRST.url]),
) {
  const supabase = makeSupabaseDouble({ reader_posts: { maybeSingle: { data: row } } });
  supabase.rpc.mockReturnValue(makeChain({ single: { data: appended } }));
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

interface Call {
  path: string;
  form: Record<string, string>;
}

interface World {
  folders?: unknown[];
  /** The answer to each `bookmarks/add`, in order; past the end, a saved bookmark. */
  adds?: (() => Response)[];
  folderList?: () => Response;
}

const TO_READER = { type: 'folder', folder_id: 77, title: 'To Reader' };

function saved(): Response {
  return Response.json([{ type: 'bookmark', bookmark_id: 1 }]);
}

/** A save that lands, having taken 21 seconds of the pinned clock. */
function savedSlowly(): Response {
  setClockNow('2026-09-24T12:00:21.000Z');
  return saved();
}

function refused(code: number, status = 400): () => Response {
  return () => Response.json([{ type: 'error', error_code: code }], { status });
}

/** Instapaper, recording each call by its API path. */
function instapaper(world: World = {}): Call[] {
  const calls: Call[] = [];
  let added = 0;
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const path = new URL(input as string).pathname;
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ path, form: Object.fromEntries(new URLSearchParams(body)) });
    if (path.endsWith('/folders/list')) {
      return Promise.resolve(world.folderList?.() ?? Response.json(world.folders ?? [TO_READER]));
    }
    const answer = world.adds?.[added] ?? saved;
    added += 1;
    return Promise.resolve(answer());
  });
  return calls;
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

const toReader = (...urls: string[]) => send({ destination: 'reader', urls });
const toInstapaper = (...urls: string[]) => send({ destination: 'instapaper', urls });

beforeEach(() => {
  configure(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('POST /api/reader/posts/[id]/further-reading — a send that lands', () => {
  it('saves each link into To Reader with its title and note, then records them', async () => {
    const supabase = signedIn(stored(), listRow([FIRST.url, THIRD.url]));
    const calls = instapaper();

    const response = await toReader(THIRD.url, FIRST.url);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      post: listRow([FIRST.url, THIRD.url]),
      unsent: [],
    });
    expect(calls.map((call) => call.path)).toEqual([
      '/api/1.1/folders/list',
      '/api/1/bookmarks/add',
      '/api/1/bookmarks/add',
    ]);
    // In the order the post links them, whatever order they were named in.
    expect(calls[1]?.form).toEqual({
      url: FIRST.url,
      title: FIRST.title,
      description: FIRST.note,
      folder_id: '77',
    });
    expect(calls[2]?.form['url']).toBe(THIRD.url);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'reader',
      p_urls: [FIRST.url, THIRD.url],
    });
  });

  it('saves to Unread for Instapaper: no folder listed, none named', async () => {
    const supabase = signedIn(stored(), listRow([], [SECOND.url]));
    const calls = instapaper();

    const response = await toInstapaper(SECOND.url);

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      {
        path: '/api/1/bookmarks/add',
        form: { url: SECOND.url, title: SECOND.title, description: SECOND.note },
      },
    ]);
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'instapaper',
      p_urls: [SECOND.url],
    });
  });

  it('reads no body off the post and answers through the list columns', async () => {
    const supabase = signedIn();
    instapaper();
    const append = makeChain({ single: { data: listRow([FIRST.url]) } });
    supabase.rpc.mockReturnValue(append);

    await toReader(FIRST.url);

    expect(supabase.table('reader_posts').select).toHaveBeenCalledWith(
      'overview,further_sent_reader,further_sent_instapaper',
    );
    expect(append.select).toHaveBeenCalledWith(READER_POST_LIST_COLUMNS);
  });
});

describe('POST /api/reader/posts/[id]/further-reading — a send that partly or wholly fails', () => {
  it('records what landed and names what did not, with why', async () => {
    const supabase = signedIn();
    instapaper({ adds: [saved, () => new Response('Bad gateway', { status: 502 })] });

    const response = await toReader(FIRST.url, SECOND.url);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      post: listRow([FIRST.url]),
      unsent: [SECOND.url],
      detail: "Instapaper didn't answer",
    });
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'reader',
      p_urls: [FIRST.url],
    });
  });

  it('answers the first failure’s status and sentence when nothing landed', async () => {
    const supabase = signedIn();
    instapaper({ adds: [refused(1040), () => new Response('Bad gateway', { status: 502 })] });

    const response = await toInstapaper(FIRST.url, SECOND.url);

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      error: 'Instapaper is rate-limiting — try again in a minute',
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('409s, saving nothing, when there is no To Reader folder', async () => {
    const supabase = signedIn();
    const calls = instapaper({ folders: [{ type: 'folder', folder_id: 5, title: 'to reader' }] });

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: 'There is no “To Reader” folder in Instapaper',
    });
    expect(calls).toHaveLength(1);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers Instapaper’s sentence when the folders cannot be listed, saving nothing', async () => {
    const supabase = signedIn();
    const calls = instapaper({ folderList: refused(1042, 401) });

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "Instapaper rejected alfred's credentials",
    });
    expect(calls).toHaveLength(1);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('starts no new save once twenty seconds have gone, and reports the rest unsent', async () => {
    signedIn();
    const calls = instapaper({ adds: [savedSlowly] });

    const response = await toInstapaper(FIRST.url, SECOND.url, THIRD.url);

    expect(calls).toHaveLength(1);
    await expect(response.json()).resolves.toMatchObject({
      unsent: [SECOND.url, THIRD.url],
      detail: 'Instapaper was too slow',
    });
  });

  it('500s, saying so, when the saves landed but the marks could not be written', async () => {
    const supabase = signedIn();
    supabase.rpc.mockReturnValue(makeChain({ single: { data: null, error: { message: 'boom' } } }));
    instapaper();
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Saved to Instapaper, but couldn't mark the links as sent",
    });
  });
});

describe('POST /api/reader/posts/[id]/further-reading — nothing to send', () => {
  /** A client whose first read is the pre-read and whose second is the unchanged list row. */
  function unchanged(row: ReturnType<typeof stored>) {
    const supabase = signedIn(row);
    supabase
      .table('reader_posts')
      .maybeSingle.mockResolvedValueOnce({ data: row, error: null })
      .mockResolvedValueOnce({ data: listRow(row.further_sent_reader), error: null });
    return supabase;
  }

  it.each([
    ['already in the Reader', stored([FIRST.url])],
    ['already in Instapaper', stored([], [FIRST.url])],
  ])('answers the row unchanged for a link %s', async (_name, row) => {
    const supabase = unchanged(row);
    const calls = instapaper();

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      post: listRow(row.further_sent_reader),
      unsent: [],
    });
    expect(calls).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('never saves a URL the current overview does not list — a re-summarise ran underneath', async () => {
    const supabase = unchanged(stored());
    const calls = instapaper();

    const response = await toReader('https://elsewhere.example.com/not-in-the-post');

    expect(response.status).toBe(200);
    expect(calls).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('sends only the links still in the overview and still unsent', async () => {
    signedIn(stored([FIRST.url]));
    const calls = instapaper();

    await toInstapaper(FIRST.url, SECOND.url, 'https://elsewhere.example.com/x');

    expect(calls.map((call) => call.form['url'])).toEqual([SECOND.url]);
  });
});

describe('POST /api/reader/posts/[id]/further-reading — refusals', () => {
  it('501s on a deployment with no Instapaper, before reading anything', async () => {
    configure(false);
    const supabase = signedIn();
    const calls = instapaper();

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(501);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each([
    ['an unknown destination', { destination: 'kindle', urls: [FIRST.url] }],
    ['no URLs', { destination: 'reader', urls: [] }],
    ['eleven URLs', { destination: 'reader', urls: Array.from({ length: 11 }, () => FIRST.url) }],
    ['a javascript: URL', { destination: 'reader', urls: ['javascript:alert(1)'] }],
    ['an extra key', { destination: 'reader', urls: [FIRST.url], folder: 1 }],
  ])('400s on %s', async (_name, body) => {
    signedIn();
    const calls = instapaper();

    const response = await send(body);

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('404s for a post that is not there', async () => {
    signedIn(null);
    const calls = instapaper();

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('401s a signed-out request', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);

    const response = await toReader(FIRST.url);

    expect(response.status).toBe(401);
  });
});
