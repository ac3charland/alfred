/**
 * What a TODO highlight is, and the Inbox item it becomes. Pure: no I/O, no clock.
 *
 * The owner highlights a passage in Instapaper and notes it "TODO email Sam about this". The words
 * after TODO are the item's title; the passage and the article go in its notes, because task rows
 * don't draw `source_url`. Everything stays plain text, and the Inbox classifier labels the item
 * afterwards like any other capture.
 */
import { truncateAtCodePointBoundary } from '../comms/email-text';
import type {
  InstapaperBookmark,
  InstapaperHighlight,
  InstapaperListing,
} from '../instapaper/types';
import { articleTitle, articleUrl, siteOf } from '../reader/to-reader';
import { storable } from '../storable';

/** A passage standing in for a title is cut to this many characters, at a word boundary. */
export const TITLE_CHARS = 120;

/** How much of a passage the notes quote. */
export const PASSAGE_CHARS = 2000;

/**
 * How many TODOs one run looks at. The ledger is read by id in one GET, so this bounds its URL; a
 * larger backlog drains over later runs, oldest article first.
 */
export const TODOS_PER_RUN = 200;

/**
 * "TODO" opening the note as a word of its own (never "Todos", never mid-note), with whatever
 * punctuation the owner put after it.
 */
const TODO_MARK = /^\s*todo(?![\p{L}\p{N}_])[\s:.\-–—]*/iu;

/** A first word that is all lower-case letters. `iPhone`, a URL and `don't` are not. */
const LOWER_CASE_WORD = /^\p{Ll}+(?=\s|$)/u;

/** One TODO, as `capture_instapaper_todos` takes it. An `undefined` field is absent, so null. */
export interface InboxTodo {
  highlight_id: number;
  title: string;
  notes: string;
  source_url: string | undefined;
  raw_capture: string;
}

/** An article holding at least one TODO, its TODOs in the order the owner made them. */
export interface TodoArticle {
  bookmarkId: number;
  /** The article's title, for the words a failure is reported in. */
  title: string;
  todos: InboxTodo[];
}

/** What a TODO note says: its first line, and any later ones. Both empty for a bare "TODO". */
export interface TodoNote {
  title: string;
  rest: string;
}

/** Read a highlight's note, or `undefined` when it isn't a TODO. */
export function parseTodoNote(note: string | undefined): TodoNote | undefined {
  if (note === undefined || !TODO_MARK.test(note)) return undefined;
  const lines = note
    .replace(TODO_MARK, '')
    .trim()
    .split(/\r\n|\r|\n/);
  const [first = '', ...later] = lines;
  return { title: capitalised(first.trim()), rest: later.join('\n').trim() };
}

function capitalised(title: string): string {
  return title.replace(LOWER_CASE_WORD, (word) => {
    const [initial = '', ...rest] = word;
    return initial.toUpperCase() + rest.join('');
  });
}

/** A passage as a title: on one line, cut at the last word boundary that fits. */
export function passageTitle(passage: string): string {
  const line = passage.replaceAll(/\s+/g, ' ').trim();
  if (line.length <= TITLE_CHARS) return line;
  // One past the limit, so a word ending exactly on it is kept whole.
  const space = line.lastIndexOf(' ', TITLE_CHARS);
  const cut = space === -1 ? truncateAtCodePointBoundary(line, TITLE_CHARS) : line.slice(0, space);
  return `${cut}…`;
}

/** The item a highlight becomes, or `undefined` when its note isn't a TODO. */
export function toInboxTodo(
  highlight: InstapaperHighlight,
  bookmark: InstapaperBookmark,
): InboxTodo | undefined {
  const raw = storable(highlight.note ?? '');
  const note = parseTodoNote(raw);
  if (note === undefined) return undefined;

  const passage = storable(highlight.text).trim();
  const url = storable(bookmark.url);
  const site = siteOf(url);
  const article = articleTitle(storable(bookmark.title), site);
  const link = articleUrl(url);

  const quoted = truncateAtCodePointBoundary(passage, PASSAGE_CHARS);
  const origin = `From Instapaper: “${article}”${site === undefined ? '' : ` — ${site}`}`;
  const blocks = [
    note.rest,
    quoted === '' ? '' : `“${quoted}”`,
    link === undefined ? origin : `${origin}\n${link}`,
  ];

  return {
    highlight_id: highlight.highlightId,
    title: note.title || passageTitle(passage) || `TODO from “${article}”`,
    notes: blocks.filter((block) => block !== '').join('\n\n'),
    source_url: link,
    raw_capture: raw,
  };
}

/**
 * The folder's articles that hold a TODO, oldest first, up to {@link TODOS_PER_RUN} TODOs between
 * them. The first is always taken, however many it holds, so no article can block the folder.
 *
 * Highlights are ordered by when they were made. Never by `position`: Instapaper's v2 docs define
 * it as which occurrence of the same text is marked, not where the text sits in the article.
 */
export function todoArticles(listing: InstapaperListing): TodoArticle[] {
  const byBookmark = new Map<number, InstapaperHighlight[]>();
  for (const highlight of listing.highlights) {
    const group = byBookmark.get(highlight.bookmarkId);
    if (group === undefined) byBookmark.set(highlight.bookmarkId, [highlight]);
    else group.push(highlight);
  }

  const oldestFirst = listing.bookmarks.toSorted(
    (left, right) => left.time - right.time || left.bookmarkId - right.bookmarkId,
  );

  const articles: TodoArticle[] = [];
  let total = 0;
  for (const bookmark of oldestFirst) {
    const todos = (byBookmark.get(bookmark.bookmarkId) ?? [])
      .toSorted((left, right) => left.time - right.time || left.highlightId - right.highlightId)
      .map((highlight) => toInboxTodo(highlight, bookmark))
      .filter((todo) => todo !== undefined);
    if (todos.length === 0) continue;
    total += todos.length;
    if (articles.length > 0 && total > TODOS_PER_RUN) break;
    articles.push({
      bookmarkId: bookmark.bookmarkId,
      title: articleTitle(storable(bookmark.title), siteOf(bookmark.url)),
      todos,
    });
  }
  return articles;
}

/**
 * What to do with each article, given the highlights already recorded. One with a TODO not yet
 * recorded is captured and left where it is; one whose every TODO is recorded is moved. So an
 * article always spends a run between the two, which gives a highlight that syncs late time to
 * arrive before the article leaves, and retries a failed move with no state of its own.
 */
export function planArticles(
  articles: readonly TodoArticle[],
  recorded: ReadonlySet<number>,
): { capture: TodoArticle[]; move: TodoArticle[] } {
  const capture: TodoArticle[] = [];
  const move: TodoArticle[] = [];
  for (const article of articles) {
    const todos = article.todos.filter((todo) => !recorded.has(todo.highlight_id));
    if (todos.length === 0) move.push(article);
    else capture.push({ ...article, todos });
  }
  return { capture, move };
}
