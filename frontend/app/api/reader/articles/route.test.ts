/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  type MockResult,
  makeChain,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { createClient } from '@/lib/supabase/server';

import { POST, maxDuration, runtime } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const ID_A = '6f1c2b3a-0000-4000-8000-00000000000a';
const ID_B = '6f1c2b3a-0000-4000-8000-00000000000b';
const ID_C = '6f1c2b3a-0000-4000-8000-00000000000c';
const LINK_A = 'https://a.example/secret-path-a';
const LINK_B = 'https://b.example/secret-path-b';

const FOLDER_ID = 5_550_001;
const FOLDERS = [
  { type: 'folder', folder_id: 5_550_000, title: 'To Wiki' },
  { type: 'folder', folder_id: FOLDER_ID, title: 'To Reader' },
];

const CREDENTIALS = {
  INSTAPAPER_CONSUMER_KEY: 'ck-secret-looking-value',
  INSTAPAPER_CONSUMER_SECRET: 'cs-secret-looking-value',
  INSTAPAPER_ACCESS_TOKEN: 'tk-secret-looking-value',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts-secret-looking-value',
};

const originalEnvironment = { ...process.env };

function configure(configured: boolean): void {
  process.env = Object.fromEntries(
    Object.entries(originalEnvironment).filter(([name]) => !name.startsWith('INSTAPAPER_')),
  ) as NodeJS.ProcessEnv;
  if (configured) Object.assign(process.env, CREDENTIALS);
}

interface StoredItem {
  id: string;
  title: string;
  notes: string | null;
  source_url: string | null;
  item_type: string;
  parent_id: string | null;
  dispatched_at: string | null;
}

function stored(id: string, overrides: Partial<StoredItem> = {}): StoredItem {
  return {
    id,
    title: id === ID_A ? LINK_A : LINK_B,
    notes: null,
    source_url: null,
    item_type: 'article',
    parent_id: null,
    dispatched_at: null,
    ...overrides,
  };
}

/** What happened, in order: each Instapaper call by path, and the RPC. */
let events: string[] = [];

/** A signed-in client: the rows by id, then their children, then the consuming RPC. */
function signedIn({
  rows = [stored(ID_A)],
  children = [],
  rowsError,
  childrenError,
  rpc = { data: 1 },
}: {
  rows?: StoredItem[];
  children?: { parent_id: string }[];
  rowsError?: MockResult['error'];
  childrenError?: MockResult['error'];
  rpc?: MockResult;
} = {}) {
  const supabase = makeSupabaseDouble({}, rpc);
  supabase.from
    .mockReturnValueOnce(makeChain({ list: { data: rows, error: rowsError } }))
    .mockReturnValueOnce(makeChain({ list: { data: children, error: childrenError } }));
  supabase.rpc.mockImplementation(() => {
    events.push('rpc');
    return Promise.resolve(rpc);
  });
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

function bookmark(id: number): Response {
  return Response.json([{ type: 'bookmark', bookmark_id: id }]);
}

function instapaperError(code: number, status = 400): Response {
  return Response.json([{ type: 'error', error_code: code, message: 'internal' }], { status });
}

/** Stub Instapaper: the folder listing, and one queued answer per save (saved once it runs dry). */
function stubInstapaper(world: { folders?: Response; add?: (Response | Error)[] } = {}) {
  const queue = [...(world.add ?? [])];
  return jest.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const { pathname } = new URL(input as string);
    events.push(pathname);
    if (pathname === '/api/1.1/folders/list') {
      return Promise.resolve(world.folders ?? Response.json(FOLDERS));
    }
    const next = queue.shift() ?? bookmark(1);
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
}

/** The form of every save, in order. */
function saves(spy: jest.SpiedFunction<typeof fetch>): Record<string, string>[] {
  return spy.mock.calls
    .filter(([input]) => (input as string).endsWith('/bookmarks/add'))
    .map(([, init]) => Object.fromEntries(new URLSearchParams(init?.body as string)));
}

function send(body: unknown): Request {
  return new Request('http://localhost/api/reader/articles', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

const STUB_CONTEXT = { params: Promise.resolve({}) };

function post(...ids: string[]): Promise<Response> {
  return POST(send({ ids }), STUB_CONTEXT);
}

async function detail(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

let logged: jest.SpiedFunction<(...args: unknown[]) => void>[] = [];

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  events = [];
  configure(true);
  logged = (['log', 'info', 'warn', 'error'] as const).map((method) =>
    jest.spyOn(console, method).mockImplementation(() => {}),
  );
});

afterAll(() => {
  process.env = originalEnvironment;
});

describe('route configuration', () => {
  it('runs on Node for up to a minute', () => {
    expect(runtime).toBe('nodejs');
    expect(maxDuration).toBe(60);
  });
});

describe('POST /api/reader/articles — refusals before any network call', () => {
  it('answers 401 without a session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const fetchSpy = stubInstapaper();

    const { status } = await post(ID_A);
    expect(status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 501 without Instapaper, before looking at the body or the database', async () => {
    configure(false);
    const supabase = signedIn();

    const response = await POST(send({ nonsense: true }), STUB_CONTEXT);

    expect(response.status).toBe(501);
    expect(await detail(response)).toBe("Instapaper isn't set up on this deployment");
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it.each([
    ['no ids', { ids: [] }],
    ['a non-uuid id', { ids: ['nope'] }],
    ['an unknown field', { ids: [ID_A], extra: true }],
    ['more than ten ids', { ids: Array.from({ length: 11 }, () => ID_A) }],
    ['no body fields', {}],
  ])('answers 400 for %s', async (_label, body) => {
    const supabase = signedIn();
    const { status } = await POST(send(body), STUB_CONTEXT);
    expect(status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('answers 404 naming an item that is not there', async () => {
    signedIn({ rows: [stored(ID_A)] });
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A, ID_B);

    expect(response.status).toBe(404);
    expect(await detail(response)).toBe(`Item ${ID_B} not found`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['is not an article', { item_type: 'task' }],
    ['is a subtask', { parent_id: ID_C }],
    ['has already been dispatched', { dispatched_at: '2026-12-24T00:00:00Z' }],
    ['needs a link', { title: 'That zoning essay' }],
    ['has more than one link', { title: `${LINK_A} ${LINK_B}` }],
  ])('answers 409 when one item %s, saving nothing', async (reason, overrides) => {
    const supabase = signedIn({ rows: [stored(ID_A), stored(ID_B, overrides)] });
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A, ID_B);

    expect(response.status).toBe(409);
    expect(await detail(response)).toBe(`Item ${ID_B} ${reason}`);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers 409 when an item has subtasks', async () => {
    signedIn({ children: [{ parent_id: ID_A }] });
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A);

    expect(response.status).toBe(409);
    expect(await detail(response)).toBe(`Item ${ID_A} has subtasks`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(['rowsError', 'childrenError'] as const)('answers 500 on a %s', async (which) => {
    signedIn({ [which]: { message: 'boom' } });
    const fetchSpy = stubInstapaper();

    const { status } = await post(ID_A);
    expect(status).toBe(500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('POST /api/reader/articles — saving', () => {
  it('lists folders once, saves each link into To Reader, then consumes the items', async () => {
    const supabase = signedIn({ rows: [stored(ID_A), stored(ID_B)] });
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A, ID_B);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: [ID_A, ID_B], unsent: [] });
    expect(events).toEqual([
      '/api/1.1/folders/list',
      '/api/1/bookmarks/add',
      '/api/1/bookmarks/add',
      'rpc',
    ]);
    // Exactly these fields: no title, so Instapaper looks the article's own one up, and no empty
    // description.
    expect(saves(fetchSpy)).toEqual([
      { url: LINK_A, folder_id: String(FOLDER_ID) },
      { url: LINK_B, folder_id: String(FOLDER_ID) },
    ]);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('consume_article_items', { p_ids: [ID_A, ID_B] });
  });

  it('sends the words around the link and the notes as the description, never a title', async () => {
    signedIn({ rows: [stored(ID_A, { title: `Sam says  ${LINK_A}`, notes: 'On zoning.' })] });
    const fetchSpy = stubInstapaper();

    await post(ID_A);

    expect(saves(fetchSpy)).toEqual([
      { url: LINK_A, folder_id: String(FOLDER_ID), description: 'Sam says\n\nOn zoning.' },
    ]);
  });

  it('keeps the link as typed, fragment included', async () => {
    signedIn({ rows: [stored(ID_A, { title: `(${LINK_A}_(planet)#part).` })] });
    const fetchSpy = stubInstapaper();

    await post(ID_A);

    expect(saves(fetchSpy)[0]?.['url']).toBe(`${LINK_A}_(planet)#part`);
  });

  it('collapses a repeated id', async () => {
    const supabase = signedIn();
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A, ID_A);

    expect(await response.json()).toEqual({ sent: [ID_A], unsent: [] });
    expect(saves(fetchSpy)).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('consume_article_items', { p_ids: [ID_A] });
  });

  it('saves a link two items share once, keeping both notes, and consumes both', async () => {
    signedIn({
      rows: [
        stored(ID_A, { title: `Sam: ${LINK_A}` }),
        stored(ID_B, { title: `${LINK_A}#later Kim too` }),
      ],
    });
    const fetchSpy = stubInstapaper();

    const response = await post(ID_A, ID_B);

    expect(await response.json()).toEqual({ sent: [ID_A, ID_B], unsent: [] });
    expect(saves(fetchSpy)).toEqual([
      { url: LINK_A, folder_id: String(FOLDER_ID), description: 'Sam:\n\nKim too' },
    ]);
  });
});

describe('POST /api/reader/articles — what Instapaper refuses stays in the Inbox', () => {
  it('consumes only the saved item and says why the other stayed', async () => {
    const supabase = signedIn({ rows: [stored(ID_A), stored(ID_B)] });
    stubInstapaper({ add: [instapaperError(1240), bookmark(2)] });

    const response = await post(ID_A, ID_B);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: [ID_B],
      unsent: [{ id: ID_A, reason: "Instapaper didn't accept the link" }],
    });
    expect(supabase.rpc).toHaveBeenCalledWith('consume_article_items', { p_ids: [ID_B] });
  });

  it.each([
    ['a timeout', new Error('timeout'), "Instapaper didn't answer"],
    ['a rate limit', instapaperError(1040), 'Instapaper is rate-limiting'],
    ['bad credentials', instapaperError(1042), "Instapaper rejected alfred's credentials"],
  ])('deletes nothing after %s', async (_label, answer, reason) => {
    const supabase = signedIn();
    stubInstapaper({ add: [answer] });

    const response = await post(ID_A);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: [], unsent: [{ id: ID_A, reason }] });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('shares a refused link’s outcome between the items that hold it', async () => {
    signedIn({ rows: [stored(ID_A), stored(ID_B, { title: LINK_A })] });
    stubInstapaper({ add: [instapaperError(1240)] });

    const reason = "Instapaper didn't accept the link";
    const response = await post(ID_A, ID_B);
    expect(await response.json()).toEqual({
      sent: [],
      unsent: [
        { id: ID_A, reason },
        { id: ID_B, reason },
      ],
    });
  });

  it.each([
    [
      'the folder listing fails',
      instapaperError(1042, 403),
      "Instapaper rejected alfred's credentials",
    ],
    [
      'there is no To Reader folder',
      Response.json([{ type: 'folder', folder_id: 1, title: 'to reader' }]),
      'there is no “To Reader” folder in Instapaper',
    ],
  ])('saves nothing when %s', async (_label, folders, reason) => {
    const supabase = signedIn({ rows: [stored(ID_A), stored(ID_B)] });
    const fetchSpy = stubInstapaper({ folders });

    const response = await post(ID_A, ID_B);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: [],
      unsent: [
        { id: ID_A, reason },
        { id: ID_B, reason },
      ],
    });
    expect(saves(fetchSpy)).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('starts no save once twenty seconds have gone by since the request arrived', async () => {
    signedIn({ rows: [stored(ID_A), stored(ID_B)] });
    let clock = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => clock);
    const fetchSpy = stubInstapaper();
    fetchSpy.mockImplementation((input) => {
      if ((input as string).endsWith('/folders/list')) {
        clock = 19_999;
        return Promise.resolve(Response.json(FOLDERS));
      }
      clock = 20_000;
      return Promise.resolve(bookmark(1));
    });

    const response = await post(ID_A, ID_B);
    expect(await response.json()).toEqual({
      sent: [ID_A],
      unsent: [{ id: ID_B, reason: 'Instapaper was too slow' }],
    });
    expect(saves(fetchSpy)).toHaveLength(1);
  });

  it('answers 500 when the delete fails after a save', async () => {
    signedIn({ rpc: { data: null, error: { message: 'boom', code: '23514' } } });
    stubInstapaper();

    const response = await post(ID_A);

    expect(response.status).toBe(500);
    expect(await detail(response)).toBe(
      "Saved to Instapaper, but couldn't take the articles out of the Inbox",
    );
  });
});

describe('POST /api/reader/articles — logging', () => {
  it('names the item, the outcome and the code, never the link, the note or the credentials', async () => {
    signedIn({ rows: [stored(ID_A, { title: `private words ${LINK_A}`, notes: 'private note' })] });
    stubInstapaper({ add: [instapaperError(1240)] });

    await post(ID_A);

    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    expect(output).toContain(ID_A);
    expect(output).toContain('refused');
    expect(output).toContain('1240');
    expect(output).not.toMatch(/secret|private|a\.example/);
  });

  it('logs a failed delete without the row', async () => {
    signedIn({ rpc: { data: null, error: { message: 'boom', code: '23514' } } });
    stubInstapaper();

    await post(ID_A);

    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    expect(output).toContain('23514');
    expect(output).not.toMatch(/secret|a\.example/);
  });
});
