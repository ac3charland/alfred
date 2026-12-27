/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  makeChain,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { READER_POST_LIST_COLUMNS } from '@/lib/data/reader';
import { makeReaderOverview, makeReaderPost, makeReaderPublication } from '@/lib/reader/fixtures';
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const PUBLICATION = makeReaderPublication('Import Notes');
const POST_ID = '11111111-1111-4111-8111-111111111111';

const ITEMS = [1, 2, 3].map((n) => ({
  url: `https://substack.com/redirect/link-${String(n)}`,
  title: `Piece ${String(n)}`,
  note: `Why ${String(n)}`,
}));
const URLS = ITEMS.map((item) => item.url);
const [FIRST = '', SECOND = '', THIRD = ''] = URLS;

function stored(sentReader: string[] = [], sentInstapaper: string[] = []) {
  return {
    overview: makeReaderOverview({ further_reading: ITEMS }),
    further_sent_reader: sentReader,
    further_sent_instapaper: sentInstapaper,
  };
}

function listRow(sentReader: string[] = [], sentInstapaper: string[] = []) {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost(PUBLICATION.id, {
    id: POST_ID,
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

/** A signed-in client: the pre-read, the row an unchanged answer re-reads, and the append. */
function signedIn(read: unknown = stored(), appended: unknown = listRow()) {
  const supabase = makeSupabaseDouble({});
  supabase
    .table('reader_posts')
    .maybeSingle.mockResolvedValueOnce({ data: read, error: null })
    .mockResolvedValueOnce({ data: listRow(), error: null });
  supabase.rpc.mockReturnValue(makeChain({ single: { data: appended } }));
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

const BOOKMARK = [{ type: 'bookmark', bookmark_id: 7 }];
const FOLDERS = [
  { type: 'folder', folder_id: 5, title: 'to reader' },
  { type: 'folder', folder_id: 6, title: 'To Reader' },
];

interface Answer {
  body: unknown;
  status?: number;
}

/** Instapaper: `folders/list` answers `folders`; each `bookmarks/add` takes the next of `adds`. */
const WITH_FOLDER: Answer = { body: FOLDERS };

function instapaper(adds: Answer[] = [], folders: Answer = WITH_FOLDER) {
  const queue = [...adds];
  const calls: { path: string; params: Record<string, string> }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const { pathname } = new URL(input as string);
    calls.push({
      path: pathname,
      params: Object.fromEntries(new URLSearchParams(init?.body as string)),
    });
    const answer = pathname.endsWith('folders/list')
      ? folders
      : (queue.shift() ?? { body: BOOKMARK });
    return Promise.resolve(Response.json(answer.body, { status: answer.status ?? 200 }));
  });
  return { calls, adds: () => calls.filter((call) => call.path === '/api/1/bookmarks/add') };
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
  jest.useRealTimers();
});

describe('POST /api/reader/posts/[id]/further-reading', () => {
  it('saves each link to Unread with its title and note, and marks them', async () => {
    const supabase = signedIn(stored(), listRow([], [FIRST, SECOND]));
    const api = instapaper();

    const response = await send({ destination: 'instapaper', urls: [FIRST, SECOND] });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      post: { further_sent_instapaper: [FIRST, SECOND] },
      unsent: [],
    });
    expect(api.calls.map((call) => call.path)).toEqual([
      '/api/1/bookmarks/add',
      '/api/1/bookmarks/add',
    ]);
    expect(api.adds()[0]?.params).toEqual({ url: FIRST, title: 'Piece 1', description: 'Why 1' });
    expect(supabase.rpc).toHaveBeenCalledWith('append_further_reading_sent', {
      p_post: POST_ID,
      p_destination: 'instapaper',
      p_urls: [FIRST, SECOND],
    });
    expect(supabase.rpc.mock.results[0]?.value).toHaveProperty('select');
    expect(READER_POST_LIST_COLUMNS).toContain('further_sent_reader');
  });

  it('saves into the “To Reader” folder, matched by its exact title, for the Reader', async () => {
    const supabase = signedIn();
    const api = instapaper();

    await send({ destination: 'reader', urls: [FIRST] });

    expect(api.calls[0]?.path).toBe('/api/1.1/folders/list');
    expect(api.adds()[0]?.params).toMatchObject({ url: FIRST, folder_id: '6' });
    expect(supabase.rpc).toHaveBeenCalledWith(
      'append_further_reading_sent',
      expect.objectContaining({ p_destination: 'reader' }),
    );
  });

  it('answers 409 and saves nothing without a “To Reader” folder', async () => {
    const supabase = signedIn();
    const api = instapaper([], { body: [FOLDERS[0]] });

    const response = await send({ destination: 'reader', urls: [FIRST] });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'There is no “To Reader” folder in Instapaper',
    });
    expect(api.adds()).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers a failed folder listing with Instapaper’s status and sentence', async () => {
    signedIn();
    instapaper([], { body: [{ type: 'error', error_code: 1040 }], status: 400 });

    const response = await send({ destination: 'reader', urls: [FIRST] });

    expect(response.status).toBe(429);
  });

  it('keeps what landed, names what didn’t, and says why', async () => {
    const supabase = signedIn(stored(), listRow([FIRST, THIRD]));
    instapaper([{ body: BOOKMARK }, { body: [], status: 503 }, { body: BOOKMARK }]);

    const response = await send({ destination: 'reader', urls: URLS });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      unsent: [SECOND],
      detail: "Instapaper didn't answer",
    });
    expect(supabase.rpc).toHaveBeenCalledWith(
      'append_further_reading_sent',
      expect.objectContaining({ p_urls: [FIRST, THIRD] }),
    );
  });

  it('answers the first failure when nothing landed, and marks nothing', async () => {
    const supabase = signedIn();
    instapaper([
      { body: [{ type: 'error', error_code: 1040 }], status: 400 },
      { body: [], status: 503 },
    ]);

    const response = await send({ destination: 'instapaper', urls: [FIRST, SECOND] });

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: 'Instapaper is rate-limiting — try again in a minute',
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('starts no new save after twenty seconds', async () => {
    jest.useFakeTimers({ now: new Date('2026-10-01T12:00:00.000Z') });
    signedIn();
    let adds = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      adds += 1;
      jest.advanceTimersByTime(11_000);
      return Promise.resolve(Response.json(BOOKMARK));
    });

    const response = await send({ destination: 'instapaper', urls: URLS });

    expect(adds).toBe(2);
    expect(await response.json()).toMatchObject({
      unsent: [THIRD],
      detail: 'Instapaper was too slow',
    });
  });

  it.each([
    ['already sent to the Reader', stored([FIRST]), [FIRST]],
    ['already sent to Instapaper', stored([], [FIRST]), [FIRST]],
    ['no longer in the overview', stored(), ['https://example.com/gone']],
  ])('answers the row unchanged when every link is %s', async (_label, read, urls) => {
    const supabase = signedIn(read);
    const api = instapaper();

    const response = await send({ destination: 'reader', urls });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ post: { id: POST_ID }, unsent: [] });
    expect(api.calls).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('drops the sent and unknown links from a mixed request, saving a repeat once', async () => {
    signedIn(stored([FIRST]));
    const api = instapaper();

    await send({
      destination: 'instapaper',
      urls: [FIRST, SECOND, SECOND, 'https://example.com/gone'],
    });

    expect(api.adds().map((call) => call.params['url'])).toEqual([SECOND]);
  });

  it('answers 500 with its own sentence when the marks can’t be recorded', async () => {
    const supabase = signedIn();
    supabase.rpc.mockReturnValue(makeChain({ single: { data: null, error: { message: 'boom' } } }));
    instapaper();

    const response = await send({ destination: 'instapaper', urls: [FIRST] });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Saved to Instapaper, but couldn't mark the links as sent",
    });
  });

  it('answers 501 on a deployment with no Instapaper', async () => {
    configure(false);
    signedIn();

    const response = await send({ destination: 'reader', urls: [FIRST] });

    expect(response.status).toBe(501);
  });

  it.each([
    ['no destination', { urls: [FIRST] }],
    ['an unknown destination', { destination: 'wiki', urls: [FIRST] }],
    ['no links', { destination: 'reader', urls: [] }],
    ['eleven links', { destination: 'reader', urls: Array.from({ length: 11 }, () => FIRST) }],
    ['a link that isn’t http(s)', { destination: 'reader', urls: ['javascript:alert(1)'] }],
  ])('answers 400 for %s', async (_label, body) => {
    signedIn();

    const response = await send(body);

    expect(response.status).toBe(400);
  });

  it('answers 404 for a post that isn’t there', async () => {
    signedIn(null);

    const response = await send({ destination: 'reader', urls: [FIRST] });

    expect(response.status).toBe(404);
  });

  it('answers 401 signed out', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);

    const response = await send({ destination: 'reader', urls: [FIRST] });

    expect(response.status).toBe(401);
  });
});
