import { type FetchInit, type FetchInput, spyOnFetch } from '../fetch-stub';
import { ACTIONS_PER_RUN, TO_INBOX_SUBREQUESTS, type ToInboxEnv, runToInboxLeg } from './leg';

const NOW = new Date('2031-01-15T21:02:00.000Z');

const env: ToInboxEnv = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  INSTAPAPER_CONSUMER_KEY: 'ck',
  INSTAPAPER_CONSUMER_SECRET: 'cs',
  INSTAPAPER_ACCESS_TOKEN: 'tk',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts',
};

const TO_INBOX = 501;
const REFERENCE = 502;

interface Article {
  id: number;
  title?: string;
  /** Highlight id → note. */
  notes: Record<number, string | undefined>;
}

/** An RPC body, as much of it as the fake database reads. */
interface CaptureBody {
  p_bookmark_id: number;
  p_todos: { highlight_id: number; title: string }[];
}

/**
 * Instapaper and the database, both in memory, behind `fetch`. `break` answers the calls whose URL
 * contains a key with its own response, given the form or JSON body as text.
 */
function world(articles: Article[]) {
  const state = {
    folders: new Map([
      ['To Reader', 500],
      ['To Inbox', TO_INBOX],
      ['Reference', REFERENCE],
    ]),
    inFolder: [...articles],
    moved: [] as number[],
    ledger: new Set<number>(),
    items: [] as string[],
    /** Every PATCH of the health row, in order. */
    health: [] as Record<string, unknown>[],
    break: {} as Record<string, (body: string) => Response | undefined>,
    calls: [] as string[],
  };

  function respond(url: string, body: string): Response {
    const form = new URLSearchParams(body);
    if (url.endsWith('/folders/list')) {
      return Response.json(
        [...state.folders].map(([title, id]) => ({ type: 'folder', folder_id: id, title })),
      );
    }
    if (url.endsWith('/bookmarks/list')) {
      expect(form.get('folder_id')).toBe(String(TO_INBOX));
      return Response.json({
        bookmarks: state.inFolder.map((article) => ({
          bookmark_id: article.id,
          url: `https://example.com/${String(article.id)}`,
          title: article.title ?? `Article ${String(article.id)}`,
          time: article.id,
        })),
        highlights: state.inFolder.flatMap((article) =>
          Object.entries(article.notes).map(([id, note]) => ({
            highlight_id: Number(id),
            bookmark_id: article.id,
            text: `passage ${id}`,
            note,
            time: Number(id),
          })),
        ),
      });
    }
    if (url.endsWith('/bookmarks/move')) {
      expect(form.get('folder_id')).toBe(String(REFERENCE));
      const id = Number(form.get('bookmark_id'));
      state.inFolder = state.inFolder.filter((article) => article.id !== id);
      state.moved.push(id);
      return Response.json([{ type: 'bookmark', bookmark_id: id }]);
    }
    if (url.includes('/rest/v1/instapaper_todos')) {
      const list = new URL(url).searchParams.get('highlight_id') ?? '';
      const asked = [...list.matchAll(/\d+/g)].map((match) => Number(match[0]));
      return Response.json(
        asked.filter((id) => state.ledger.has(id)).map((id) => ({ highlight_id: id })),
      );
    }
    if (url.includes('/rpc/capture_instapaper_todos')) {
      const { p_todos: todos } = JSON.parse(body) as CaptureBody;
      const fresh = todos.filter((todo) => !state.ledger.has(todo.highlight_id));
      for (const todo of fresh) {
        state.ledger.add(todo.highlight_id);
        state.items.push(todo.title);
      }
      return Response.json(fresh.length);
    }
    if (url.includes('/rest/v1/reader_health?id=eq.1')) {
      state.health.push(JSON.parse(body) as Record<string, unknown>);
      return Response.json([{}]);
    }
    throw new Error(`unexpected call to ${url}`);
  }

  spyOnFetch().mockImplementation((input: FetchInput, init?: FetchInit) => {
    const url = input as string;
    const body = typeof init?.body === 'string' ? init.body : '';
    state.calls.push(url);
    for (const [part, answer] of Object.entries(state.break)) {
      const broken = url.includes(part) ? answer(body) : undefined;
      if (broken !== undefined) return Promise.resolve(broken);
    }
    return Promise.resolve(respond(url, body));
  });
  return state;
}

const SUCCESS = { to_inbox_last_success_at: NOW.toISOString() };
const failed = (words: string) => ({
  to_inbox_last_error: words,
  to_inbox_last_error_at: NOW.toISOString(),
});
const down = () => new Response('down', { status: 503 });
const refuse = (code: number) => () =>
  Response.json([{ type: 'error', error_code: code }], { status: 400 });

/** A console stub that swallows the line. */
function silence(): void {
  // Deliberately nothing: the test asserts on the spy's calls, not on output.
}

const run = () => runToInboxLeg(env, NOW);

/** One TODO of article 1, titled “Habits”, as the RPC should receive it. */
const todo = (id: number, title: string, raw: string) => ({
  highlight_id: id,
  title,
  notes:
    `“passage ${String(id)}”\n\nFrom Instapaper: “Habits” — example.com\n` +
    'https://example.com/1',
  source_url: 'https://example.com/1',
  raw_capture: raw,
});

describe('runToInboxLeg', () => {
  it('captures an article’s TODOs on one run and moves it to Reference on the next', async () => {
    const state = world([
      { id: 1, notes: { 11: 'TODO email Sam', 12: 'a thought', 13: undefined, 14: 'todo' } },
    ]);

    await expect(run()).resolves.toEqual({ listed: 1, captured: 2, moved: 0, failures: [] });
    expect(state.items).toEqual(['Email Sam', 'passage 14']);
    expect(state.moved).toEqual([]);

    await expect(run()).resolves.toEqual({ listed: 1, captured: 0, moved: 1, failures: [] });
    expect(state.items).toHaveLength(2);
    expect(state.moved).toEqual([1]);

    expect(state.health).toEqual([SUCCESS, SUCCESS]);
  });

  it('sends the capture RPC each item’s fields, first TODO first', async () => {
    const state = world([
      { id: 1, title: 'Habits', notes: { 12: 'TODO second', 11: 'TODO first' } },
    ]);
    let sent: unknown;
    state.break = {
      capture_instapaper_todos: (body) => {
        sent = JSON.parse(body);
        return Response.json(2);
      },
    };

    await run();

    expect(sent).toEqual({
      p_bookmark_id: 1,
      p_todos: [todo(11, 'First', 'TODO first'), todo(12, 'Second', 'TODO second')],
    });
  });

  it('leaves an article with no TODO where it is, and counts the run a success', async () => {
    const state = world([{ id: 1, notes: { 11: 'TO DO email' } }]);
    await expect(run()).resolves.toEqual({ listed: 1, captured: 0, moved: 0, failures: [] });
    expect(state.moved).toEqual([]);
    expect(state.health).toEqual([SUCCESS]);
    // Nothing to look up: folders, listing, stamp.
    expect(state.calls).toHaveLength(3);
  });

  it('adds only the new TODO of an article moved back', async () => {
    const state = world([{ id: 1, notes: { 11: 'TODO old', 12: 'TODO new' } }]);
    state.ledger.add(11);
    await expect(run()).resolves.toMatchObject({ captured: 1, moved: 0 });
    expect(state.items).toEqual(['New']);
  });

  it('makes no call and stamps nothing without all four Instapaper secrets', async () => {
    const state = world([{ id: 1, notes: { 11: 'TODO x' } }]);
    const { INSTAPAPER_ACCESS_TOKEN: _unset, ...partial } = env;
    await expect(runToInboxLeg(partial, NOW)).resolves.toEqual({ skipped: 'unconfigured' });
    expect(state.calls).toEqual([]);
  });

  describe('failures', () => {
    it('stops when there is no To Inbox folder', async () => {
      const state = world([]);
      state.folders.delete('To Inbox');
      const words = 'there is no “To Inbox” folder in Instapaper';
      await expect(run()).resolves.toMatchObject({ failures: [words] });
      expect(state.health).toEqual([failed(words)]);
      expect(state.calls).toHaveLength(2);
    });

    it('still captures without a Reference folder, and fails only once something should move', async () => {
      const state = world([{ id: 1, notes: { 11: 'TODO x' } }]);
      state.folders.delete('Reference');

      await expect(run()).resolves.toMatchObject({ captured: 1, failures: [] });
      await expect(run()).resolves.toMatchObject({ captured: 0, moved: 0 });
      await run();

      expect(state.items).toEqual(['X']);
      expect(state.inFolder).toHaveLength(1);
      const missing = failed('there is no “Reference” folder in Instapaper');
      expect(state.health).toEqual([SUCCESS, missing, missing]);
    });

    it.each([
      ['a refused folder list', '/folders/list', refuse(1042), 'rejected alfred'],
      ['a refused listing', '/bookmarks/list', refuse(1040), 'is rate-limiting alfred'],
      ['a listing that is down', '/bookmarks/list', down, "didn't answer"],
      [
        'a listing with no highlights array',
        '/bookmarks/list',
        () => Response.json({ bookmarks: [] }),
        "didn't answer",
      ],
    ])('stops on %s, and never reads it as no TODOs', async (_label, part, answer, words) => {
      const state = world([{ id: 1, notes: { 11: 'TODO x' } }]);
      state.break = { [part]: answer };
      const result = await run();
      expect(result).toMatchObject({ captured: 0, moved: 0 });
      expect('failures' in result && result.failures).toHaveLength(1);
      expect(state.items).toEqual([]);
      expect(state.health).toHaveLength(1);
      expect(state.health[0]?.['to_inbox_last_error']).toContain(`Instapaper ${words}`);
    });

    it('stops when the ledger can’t be read', async () => {
      const state = world([{ id: 1, notes: { 11: 'TODO x' } }]);
      state.break = { '/rest/v1/instapaper_todos': down };
      await expect(run()).resolves.toMatchObject({ captured: 0, moved: 0 });
      expect(state.items).toEqual([]);
      expect(state.health).toEqual([failed("alfred couldn't read its own records")]);
    });

    it('carries on past an article it can’t save, which stays put', async () => {
      const state = world([
        { id: 1, title: 'Bad one', notes: { 11: 'TODO x' } },
        { id: 2, notes: { 21: 'TODO y' } },
      ]);
      state.break = {
        capture_instapaper_todos: (body) =>
          (JSON.parse(body) as CaptureBody).p_bookmark_id === 1 ? down() : undefined,
      };
      await expect(run()).resolves.toMatchObject({ captured: 1, moved: 0 });
      expect(state.items).toEqual(['Y']);
      expect(state.health).toEqual([failed("alfred couldn't save the TODOs in “Bad one”")]);

      // The next run retries it and moves the other.
      await run();
      expect(state.moved).toEqual([2]);
      expect(state.inFolder.map((article) => article.id)).toEqual([1]);
    });

    /** Two articles ready to move, the first of which Instapaper answers with `code`. */
    function twoToMove(code: number) {
      const state = world([
        { id: 1, notes: { 11: 'TODO x' } },
        { id: 2, notes: { 21: 'TODO y' } },
      ]);
      state.ledger = new Set([11, 21]);
      state.break = {
        '/bookmarks/move': (body) =>
          new URLSearchParams(body).get('bookmark_id') === '1' ? refuse(code)() : undefined,
      };
      return state;
    }

    it('carries on past one failed move, and retries it next run', async () => {
      const state = twoToMove(1500);
      await expect(run()).resolves.toEqual({
        listed: 2,
        captured: 0,
        moved: 1,
        failures: ['bookmarks/move: unavailable (error 1500)'],
      });
      expect(state.moved).toEqual([2]);
      expect(state.health).toEqual([failed("Instapaper didn't answer")]);

      state.break = {};
      await run();
      expect(state.moved).toEqual([2, 1]);
      expect(state.health.at(-1)).toEqual(SUCCESS);
    });

    it('stops at a move Instapaper would refuse every time', async () => {
      const state = twoToMove(1040);
      await run();
      expect(state.moved).toEqual([]);
      expect(state.health).toEqual([failed('Instapaper is rate-limiting alfred')]);
    });

    it('takes a bookmark deleted meanwhile as moved', async () => {
      const state = twoToMove(1241);
      await expect(run()).resolves.toMatchObject({ moved: 2, failures: [] });
      expect(state.health).toEqual([SUCCESS]);
    });

    it('never throws, even when the health row can’t be written', async () => {
      const state = world([]);
      state.break = { '/': down };
      const error = jest.spyOn(console, 'error').mockImplementation(silence);
      await expect(run()).resolves.toMatchObject({ listed: 0 });
      expect(error).toHaveBeenCalledWith('to inbox: could not record the run', expect.any(Error));
    });
  });

  it('spends at most ten actions a run, captures before moves, within its 14 subrequests', async () => {
    // Fifteen articles: the seven oldest ready to move, the rest with a TODO to capture.
    const state = world(
      Array.from({ length: 15 }, (_, index) => ({
        id: index + 1,
        notes: { [index + 101]: `TODO item ${String(index + 1)}` },
      })),
    );
    state.ledger = new Set(Array.from({ length: 7 }, (_, index) => index + 101));

    await expect(run()).resolves.toMatchObject({ listed: 15, captured: 8, moved: 2 });
    expect(state.moved).toEqual([1, 2]);
    expect(state.calls).toHaveLength(TO_INBOX_SUBREQUESTS);
    expect(TO_INBOX_SUBREQUESTS).toBe(14);

    // The rest drains on the next one.
    await expect(run()).resolves.toMatchObject({ captured: 0, moved: ACTIONS_PER_RUN });
  });
});
