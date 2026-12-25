import type { InstapaperBookmark, InstapaperHighlight } from '../instapaper/types';
import {
  PASSAGE_CHARS,
  TITLE_CHARS,
  TODOS_PER_RUN,
  parseTodoNote,
  passageTitle,
  planArticles,
  toInboxTodo,
  todoArticles,
} from './todo';

const PASSAGE = 'A cue you already obey beats a reminder you have to set.';

function bookmark(overrides: Partial<InstapaperBookmark> = {}): InstapaperBookmark {
  return {
    bookmarkId: 1,
    url: 'https://www.example.com/why-habits-stick',
    title: 'Why Habits Stick',
    time: 100,
    ...overrides,
  };
}

function highlight(overrides: Partial<InstapaperHighlight> = {}): InstapaperHighlight {
  return {
    highlightId: 11,
    bookmarkId: 1,
    text: PASSAGE,
    note: 'TODO email Sam',
    time: 200,
    ...overrides,
  };
}

describe('parseTodoNote', () => {
  it.each([
    ['TODO email Sam', 'Email Sam', ''],
    ['todo: Email Sam', 'Email Sam', ''],
    ['  Todo - email Sam  ', 'Email Sam', ''],
    ['TODO — buy it\nthe blue one', 'Buy it', 'the blue one'],
    ['TODO\r\nbuy it\r\n\r\nthe blue one\r\nor green', 'Buy it', 'the blue one\nor green'],
    ['TODO', '', ''],
    ['todo: ', '', ''],
  ])('reads %j as a TODO', (note, title, rest) => {
    expect(parseTodoNote(note)).toEqual({ title, rest });
  });

  it.each([
    ['Todos are a trap'],
    ['see TODO above'],
    ['TO DO email'],
    ['todo_list'],
    ['TODO2'],
    ['TODOé'],
    [''],
    [undefined],
  ])('does not read %j as a TODO', (note) => {
    expect(parseTodoNote(note)).toBeUndefined();
  });

  it.each([
    ['buy milk', 'Buy milk'],
    ['buy', 'Buy'],
    ['écrire à Sam', 'Écrire à Sam'],
    ['iPhone case', 'iPhone case'],
    ['https://example.com is down', 'https://example.com is down'],
    ['example.com is down', 'example.com is down'],
    ['3 eggs', '3 eggs'],
  ])('capitalises only an all lower-case first word: %s', (words, title) => {
    expect(parseTodoNote(`TODO ${words}`)?.title).toBe(title);
  });
});

describe('passageTitle', () => {
  it('puts a short passage on one line, uncut', () => {
    expect(passageTitle('  Audit every\n\n reminder. ')).toBe('Audit every reminder.');
    expect(passageTitle('x'.repeat(TITLE_CHARS))).toBe('x'.repeat(TITLE_CHARS));
  });

  it('cuts a long one at the last word boundary that fits', () => {
    const words = 'word '.repeat(40).trim();
    expect(passageTitle(words)).toBe(`${'word '.repeat(24).trim()}…`);
    // A word ending exactly on the limit is kept.
    expect(passageTitle(`${'x'.repeat(TITLE_CHARS)} more`)).toBe(`${'x'.repeat(TITLE_CHARS)}…`);
  });

  it('cuts a single endless word without splitting an emoji', () => {
    expect(passageTitle(`${'x'.repeat(TITLE_CHARS - 1)}😀😀`)).toBe(
      `${'x'.repeat(TITLE_CHARS - 1)}…`,
    );
  });
});

describe('toInboxTodo', () => {
  it('titles the item from the note, and keeps the passage and the article in its notes', () => {
    expect(toInboxTodo(highlight(), bookmark())).toEqual({
      highlight_id: 11,
      title: 'Email Sam',
      notes:
        `“${PASSAGE}”\n\n` +
        'From Instapaper: “Why Habits Stick” — example.com\n' +
        'https://www.example.com/why-habits-stick',
      source_url: 'https://www.example.com/why-habits-stick',
      raw_capture: 'TODO email Sam',
    });
  });

  it('opens the notes with the note’s later lines', () => {
    const todo = toInboxTodo(highlight({ note: 'TODO buy it\nthe blue one' }), bookmark());
    expect(todo?.notes).toMatch(/^the blue one\n\n“A cue /);
    expect(todo?.raw_capture).toBe('TODO buy it\nthe blue one');
  });

  it('titles a bare TODO from its passage, still quoted in full', () => {
    const text = 'Audit every recurring reminder you ignore, and delete it.';
    const todo = toInboxTodo(highlight({ note: 'TODO', text }), bookmark());
    expect(todo?.title).toBe(text);
    expect(todo?.notes).toContain(`“${text}”`);
  });

  it('falls back to the article when note and passage are both empty', () => {
    const todo = toInboxTodo(highlight({ note: 'TODO', text: '  ' }), bookmark());
    expect(todo?.title).toBe('TODO from “Why Habits Stick”');
    expect(todo?.notes).toMatch(/^From Instapaper: /);
  });

  it('leaves out the link and the site of an emailed article with no web URL', () => {
    const todo = toInboxTodo(highlight(), bookmark({ url: 'instapaper://private-content/9' }));
    expect(todo?.source_url).toBeUndefined();
    expect(todo?.notes).toBe(`“${PASSAGE}”\n\nFrom Instapaper: “Why Habits Stick”`);
  });

  it('is nothing for a highlight that is not a TODO', () => {
    expect(toInboxTodo(highlight({ note: undefined }), bookmark())).toBeUndefined();
    expect(toInboxTodo(highlight({ note: 'nice' }), bookmark())).toBeUndefined();
  });

  it('keeps hostile text as plain text Postgres will store, with the passage cut', () => {
    const todo = toInboxTodo(
      highlight({
        note: 'TODO \u0000<script>alert(1)</script> 😀 \uD800',
        text: `\u0000${'y'.repeat(10_000)}`,
      }),
      bookmark({ title: 'Nul\u0000led', url: 'https://example.com/a\u0000b' }),
    );
    expect(todo?.title).toBe('<script>alert(1)</script> 😀 \uFFFD');
    expect(todo?.notes).toBe(
      `“${'y'.repeat(PASSAGE_CHARS)}”\n\n` +
        'From Instapaper: “Nulled” — example.com\nhttps://example.com/ab',
    );
    expect(JSON.stringify(todo)).not.toContain(String.raw`\u0000`);
  });
});

/** `counts[n]` TODOs in article n + 1, oldest first. */
function folder(counts: number[]) {
  let id = 0;
  return {
    bookmarks: counts.map((_, index) => bookmark({ bookmarkId: index + 1, time: index })),
    highlights: counts.flatMap((count, index) =>
      Array.from({ length: count }, () => {
        id += 1;
        return highlight({ highlightId: id, bookmarkId: index + 1 });
      }),
    ),
  };
}

/** Which of {@link folder}'s articles one run takes. */
function taken(counts: number[]): number[] {
  return todoArticles(folder(counts)).map((article) => article.bookmarkId);
}

describe('todoArticles', () => {
  it('keeps only articles with a TODO, oldest first, each one’s TODOs in the order made', () => {
    const articles = todoArticles({
      bookmarks: [
        bookmark({ bookmarkId: 1, time: 300 }),
        bookmark({ bookmarkId: 2, time: 100 }),
        bookmark({ bookmarkId: 3, time: 50 }),
        bookmark({ bookmarkId: 4, time: 40 }),
      ],
      highlights: [
        highlight({ highlightId: 14, bookmarkId: 1, note: 'TODO third', time: 9 }),
        highlight({ highlightId: 13, bookmarkId: 1, note: 'TODO second', time: 9 }),
        highlight({ highlightId: 15, bookmarkId: 1, note: 'TODO first', time: 8 }),
        highlight({ highlightId: 16, bookmarkId: 2, note: 'TODO other' }),
        highlight({ highlightId: 17, bookmarkId: 3, note: 'just a thought' }),
        highlight({ highlightId: 18, bookmarkId: 99, note: 'TODO in no listed article' }),
      ],
    });
    expect(
      articles.map((article) => [article.bookmarkId, article.todos.map((todo) => todo.title)]),
    ).toEqual([
      [2, ['Other']],
      [1, ['First', 'Second', 'Third']],
    ]);
  });

  it('cleans the article’s title, which a failed capture writes to the health row', () => {
    const [article] = todoArticles({
      bookmarks: [bookmark({ title: 'Why \u0000Habits Stick' })],
      highlights: [highlight()],
    });
    expect(article?.title).toBe('Why Habits Stick');
  });

  it('stops at the run’s share of TODOs, whole articles only', () => {
    expect(taken([TODOS_PER_RUN - 1, 1, 1])).toEqual([1, 2]);
    expect(taken([TODOS_PER_RUN - 1, 2, 1])).toEqual([1]);
    // An article over the share on its own still gets its turn.
    expect(taken([TODOS_PER_RUN + 1, 1])).toEqual([1]);
  });
});

describe('planArticles', () => {
  const articles = todoArticles({
    bookmarks: [bookmark({ bookmarkId: 1 }), bookmark({ bookmarkId: 2 })],
    highlights: [
      highlight({ highlightId: 11, bookmarkId: 1 }),
      highlight({ highlightId: 12, bookmarkId: 1 }),
      highlight({ highlightId: 21, bookmarkId: 2 }),
    ],
  });
  const ids = (list: typeof articles) =>
    list.map((article) => [article.bookmarkId, article.todos.map((todo) => todo.highlight_id)]);

  it('captures an article’s unrecorded TODOs, and moves one with none left', () => {
    const plan = planArticles(articles, new Set([11, 21]));
    expect(ids(plan.capture)).toEqual([[1, [12]]]);
    expect(ids(plan.move)).toEqual([[2, [21]]]);
  });
});
