import 'server-only';

import { postWebUrl } from '@/lib/reader/open-link';

import type { InstapaperConfig } from './config';
import { textToHtml } from './content';
import { signRequest } from './oauth';

/**
 * Saving one Reader post to Instapaper through its Full API.
 *
 * A newsletter is saved with `POST /api/1/bookmarks/add`, carrying the post's own body as
 * `content`, so Instapaper parses the article out of the email the owner received — the same
 * thing its email-in feature does with a forwarded newsletter — instead of fetching the web page,
 * which for a paid post is the paywall's teaser. No tags and no folder: a sent post lands in
 * Unread like anything else the owner saves, and a tag is left for the owner to apply by hand as
 * an act of choosing.
 *
 * An article that came in through the Instapaper folder "To Reader" is already the owner's
 * bookmark — the Worker archived it when it took it in — so its send is `bookmarks/unarchive`:
 * the owner's own bookmark back at the top of Unread, with its progress and highlights, and no
 * body uploaded. Only when the owner has deleted that bookmark is it saved again, by URL.
 *
 * A post's further reading is saved link by link, with no body: Instapaper fetches each page
 * itself. Saved into the "To Reader" folder, a link reaches the Reader through that same leg.
 */

/** What a send reads off the post: the route's own select, never the list payload. */
export interface BookmarkSource {
  title: string;
  canonical_url: string | null;
  gist: string | null;
  html: string | null;
  text: string | null;
}

/** How long a send waits on Instapaper before telling the owner it didn't answer. */
const TIMEOUT_MS = 15_000;

/** "Invalid or missing bookmark_id": the owner deleted the bookmark in Instapaper. */
const NO_SUCH_BOOKMARK = 1241;

/**
 * The body a send carries, down a ladder: the email's HTML, else the stored text as paragraphs
 * (a post ingested before the HTML was kept), else nothing — and with nothing, Instapaper fetches
 * the link itself.
 */
function bookmarkContent(post: BookmarkSource): string | undefined {
  if (post.html !== null && post.html.trim() !== '') return post.html;
  const fromText = post.text === null ? '' : textToHtml(post.text);
  return fromText === '' ? undefined : fromText;
}

/**
 * The form parameters for one post, or null when there is nothing Instapaper could save: no web
 * link AND no body.
 *
 * A post with a body but no web link goes as `is_private_from_source=email` with no `url` —
 * Instapaper's own mechanism for mail that has no permanent address. The Original link's Gmail
 * permalink is deliberately never the `url`: Instapaper would save a login wall. `resolve_final_url`
 * is left at Instapaper's default (resolve), because Substack's links redirect.
 */
export function buildBookmarkParams(post: BookmarkSource): Record<string, string> | null {
  const url = postWebUrl(post);
  const content = bookmarkContent(post);
  if (url === undefined && content === undefined) return null;

  const params: Record<string, string> = {};
  if (url === undefined) params['is_private_from_source'] = 'email';
  else params['url'] = url;
  // The title saves Instapaper a synchronous lookup, and the gist puts alfred's one-paragraph
  // take under the post in the Instapaper list.
  params['title'] = post.title;
  const gist = post.gist?.trim();
  if (gist !== undefined && gist !== '') params['description'] = gist;
  if (content !== undefined) params['content'] = content;
  return params;
}

/**
 * The form parameters for one further-reading link: the address, the model's title for the piece
 * and its note as the description. No `content` — Instapaper fetches the page — and no tags. A
 * `folderId` files it there instead of Unread. `resolve_final_url` is left at Instapaper's default
 * (resolve), so a Substack redirect wrapper lands as the page it points at.
 */
export function buildLinkBookmarkParams(
  link: { url: string; title: string; note: string },
  folderId?: number,
): Record<string, string> {
  const params: Record<string, string> = { url: link.url, title: link.title };
  const note = link.note.trim();
  if (note !== '') params['description'] = note;
  if (folderId !== undefined) params['folder_id'] = String(folderId);
  return params;
}

/** Why Instapaper said no, for the refusals the owner can be told something useful about. */
export type InstapaperRefusal =
  | 'opted-out'
  | 'needs-content'
  | 'invalid-url'
  | 'rate-limited'
  | 'credentials'
  | 'premium';

/**
 * What one send came to. `code` is Instapaper's `error_code` when it gave one — the only part of
 * its answer that is logged. Its `message` is documented as not intended for users and is read by
 * nothing here.
 */
export type AddBookmarkOutcome =
  | { kind: 'saved'; bookmarkId: number }
  | { kind: 'refused'; refusal: InstapaperRefusal; code: number | undefined }
  | { kind: 'unavailable'; code: number | undefined };

/** The error codes that mean something specific to the owner. Anything else is "didn't answer". */
const REFUSAL_BY_CODE: ReadonlyMap<number, InstapaperRefusal> = new Map([
  [1221, 'opted-out'],
  [1220, 'needs-content'],
  [1240, 'invalid-url'],
  [1040, 'rate-limited'],
  [1042, 'credentials'],
  [1041, 'premium'],
]);

/** Instapaper answers with an array of typed objects: a bookmark, or an error, among others. */
function answerItems(raw: string): Record<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Instapaper's docs say to treat a body that isn't JSON as a 503; the caller does.
    return [];
  }
  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return items.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}

/** A call that did not do what was asked: refused, or unanswered. */
export type InstapaperFailure = Exclude<AddBookmarkOutcome, { kind: 'saved' }>;

/** Why an answer is a failure, or undefined when it is not one. */
function readFailure(
  status: number,
  items: readonly Record<string, unknown>[],
): InstapaperFailure | undefined {
  const error = items.find((item) => item['type'] === 'error');
  const code = typeof error?.['error_code'] === 'number' ? error['error_code'] : undefined;
  const refusal = code === undefined ? undefined : REFUSAL_BY_CODE.get(code);
  if (refusal !== undefined) return { kind: 'refused', refusal, code };
  if (status === 401 || status === 403) return { kind: 'refused', refusal: 'credentials', code };
  if (error !== undefined || status < 200 || status >= 300) return { kind: 'unavailable', code };
  return undefined;
}

/** Read Instapaper's answer to a bookmark call into an outcome. */
function readAnswer(status: number, raw: string): AddBookmarkOutcome {
  const items = answerItems(raw);
  const failure = readFailure(status, items);
  if (failure !== undefined) return failure;

  const bookmark = items.find((item) => item['type'] === 'bookmark');
  const bookmarkId = bookmark?.['bookmark_id'];
  return typeof bookmarkId === 'number'
    ? { kind: 'saved', bookmarkId }
    : { kind: 'unavailable', code: undefined };
}

/**
 * Save one bookmark. Never throws: a timeout, a network failure and every answer Instapaper can
 * give come back as an outcome, so the route has exactly one thing to switch on.
 */
export function addBookmark(
  config: InstapaperConfig,
  params: Readonly<Record<string, string>>,
): Promise<AddBookmarkOutcome> {
  return postForm(config, '/api/1/bookmarks/add', params);
}

/** What moving a bookmark back to Unread came to — a save's outcomes, or a bookmark that is gone. */
export type UnarchiveOutcome = AddBookmarkOutcome | { kind: 'gone' };

/**
 * Move one of the owner's own bookmarks from Instapaper's Archive back to the top of Unread.
 * Answers with the bookmark, like a save; `gone` when the owner has deleted it since.
 */
export async function unarchiveBookmark(
  config: InstapaperConfig,
  bookmarkId: number,
): Promise<UnarchiveOutcome> {
  const outcome = await postForm(config, '/api/1/bookmarks/unarchive', {
    bookmark_id: String(bookmarkId),
  });
  return outcome.kind === 'unavailable' && outcome.code === NO_SUCH_BOOKMARK
    ? { kind: 'gone' }
    : outcome;
}

/**
 * An article's send: its bookmark back to Unread, or — when the owner deleted that bookmark — a
 * new one saved by URL with no content, so Instapaper fetches the page as it did the first time.
 * The stored text is Instapaper's own text view, never a better body than the page; it is sent
 * only for a bookmark that never had a URL. Null when the bookmark is gone and there is nothing
 * to save in its place. The answer's bookmark id is the one the post holds from here on.
 */
export async function restoreOrResave(
  config: InstapaperConfig,
  post: BookmarkSource,
  bookmarkId: number,
): Promise<AddBookmarkOutcome | null> {
  const restored = await unarchiveBookmark(config, bookmarkId);
  if (restored.kind !== 'gone') return restored;

  const byUrl = postWebUrl(post) !== undefined;
  // Never the stored HTML: an article's is Instapaper's own text view, not a body to upload.
  const params = buildBookmarkParams(
    byUrl ? { ...post, html: null, text: null } : { ...post, html: null },
  );
  return params === null ? null : addBookmark(config, params);
}

/** One signed form POST to Instapaper. Undefined when nothing answered in time. Never throws. */
async function signedPost(
  config: InstapaperConfig,
  path: string,
  params: Readonly<Record<string, string>>,
): Promise<{ status: number; raw: string } | undefined> {
  const url = `${config.apiUrl}${path}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: signRequest('POST', url, params, config.credentials),
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, raw: await response.text() };
  } catch {
    return undefined;
  }
}

/** One bookmark call, read into an outcome. Never throws. */
async function postForm(
  config: InstapaperConfig,
  path: string,
  params: Readonly<Record<string, string>>,
): Promise<AddBookmarkOutcome> {
  const answer = await signedPost(config, path, params);
  return answer === undefined
    ? { kind: 'unavailable', code: undefined }
    : readAnswer(answer.status, answer.raw);
}

/** One of the owner's Instapaper folders. */
export interface InstapaperFolder {
  folderId: number;
  title: string;
}

/**
 * The owner's folders, or why they could not be read. API 1.1, as the Worker's To Reader leg lists
 * them, so both find the same folder the same way. Never throws.
 */
export async function listFolders(
  config: InstapaperConfig,
): Promise<{ kind: 'listed'; folders: InstapaperFolder[] } | InstapaperFailure> {
  const answer = await signedPost(config, '/api/1.1/folders/list', {});
  if (answer === undefined) return { kind: 'unavailable', code: undefined };

  const items = answerItems(answer.raw);
  const failure = readFailure(answer.status, items);
  if (failure !== undefined) return failure;
  // A body that is not JSON reads as no items; an owner with no folders answers `[]`.
  if (items.length === 0 && answer.raw.trim() !== '[]') {
    return { kind: 'unavailable', code: undefined };
  }

  const folders = items.flatMap((item) => {
    const folderId = Number(item['folder_id']);
    const title = item['title'];
    return Number.isFinite(folderId) && typeof title === 'string' ? [{ folderId, title }] : [];
  });
  return { kind: 'listed', folders };
}

/** A failed send, as the route answers it: the status, and the sentence the owner's toast says. */
export interface SendFailure {
  status: 422 | 429 | 502;
  detail: string;
}

const SEND_FAILURES: Record<InstapaperRefusal | 'unavailable', SendFailure> = {
  'opted-out': { status: 422, detail: 'This publication has opted out of Instapaper' },
  'needs-content': {
    status: 422,
    detail: "Instapaper can't fetch this post itself, and its stored text is gone",
  },
  'invalid-url': { status: 422, detail: "Instapaper didn't accept this post's link" },
  'rate-limited': { status: 429, detail: 'Instapaper is rate-limiting — try again in a minute' },
  credentials: { status: 502, detail: "Instapaper rejected alfred's credentials" },
  premium: { status: 502, detail: 'Instapaper says this needs a Premium account' },
  unavailable: { status: 502, detail: "Instapaper didn't answer — try again" },
};

/**
 * The route's answer for a send that saved nothing. 422 is about this post, 429 about the moment,
 * 502 about Instapaper or alfred's standing with it — and every one says, in the owner's terms,
 * what happened, because the owner is watching and a bare "failed" would leave them guessing.
 */
export function sendFailureResponse(outcome: InstapaperFailure): SendFailure {
  return SEND_FAILURES[outcome.kind === 'refused' ? outcome.refusal : 'unavailable'];
}

/** The same failures as clauses, for a send where some links landed and the rest did not. */
const SEND_FAILURE_CAUSES: Record<InstapaperRefusal | 'unavailable', string> = {
  'opted-out': 'the publisher has opted out of Instapaper',
  'needs-content': "Instapaper couldn't fetch the page",
  'invalid-url': "Instapaper didn't accept the link",
  'rate-limited': 'Instapaper is rate-limiting',
  credentials: "Instapaper rejected alfred's credentials",
  premium: 'Instapaper says this needs a Premium account',
  unavailable: "Instapaper didn't answer",
};

export function sendFailureCause(outcome: InstapaperFailure): string {
  return SEND_FAILURE_CAUSES[outcome.kind === 'refused' ? outcome.refusal : 'unavailable'];
}
