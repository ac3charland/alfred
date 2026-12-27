import 'server-only';

import { postWebUrl } from '@/lib/reader/open-link';
import { isResearchPost } from '@/lib/reader/research';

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
 * A research report has no address: it is the stored HTML, saved as private content under its own
 * source label, so it reads in Instapaper as "alfred research" rather than as mail.
 *
 * A post's Further reading links are saved by URL alone (`buildLinkBookmarkParams`) — to Unread,
 * or into the "To Reader" folder (`listFolders` finds it) for the Worker to take into the Reader.
 * An article dispatched from the Inbox goes to the same folder (`buildArticleBookmarkParams`).
 */

/** The folder a save for the Reader goes into — the one the Worker's To Reader leg reads. */
export const TO_READER_FOLDER = 'To Reader';

/** What a send reads off the post: the route's own select, never the list payload. */
export interface BookmarkSource {
  title: string;
  canonical_url: string | null;
  /** Which kind of post this is; a research report is saved under its own source label. */
  source: string;
  gist: string | null;
  html: string | null;
  text: string | null;
}

/** How long a send waits on Instapaper before telling the owner it didn't answer. */
const TIMEOUT_MS = 15_000;

/** "Invalid or missing bookmark_id": the owner deleted the bookmark in Instapaper. */
const NO_SUCH_BOOKMARK = 1241;

/** What a private newsletter bookmark says it came from — Instapaper's own value for mail. */
const EMAIL_SOURCE = 'email';

/** What a research report says it came from, in Instapaper's "Source" line. */
const RESEARCH_SOURCE = 'alfred research';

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
 *
 * A research report goes the same private way whatever its row says: it is never fetched by URL,
 * and its source label is `alfred research`.
 */
export function buildBookmarkParams(post: BookmarkSource): Record<string, string> | null {
  const report = isResearchPost(post);
  const url = report ? undefined : postWebUrl(post);
  const content = bookmarkContent(post);
  if (url === undefined && content === undefined) return null;

  const params: Record<string, string> = {};
  if (url === undefined) params['is_private_from_source'] = report ? RESEARCH_SOURCE : EMAIL_SOURCE;
  else params['url'] = url;
  // The title saves Instapaper a synchronous lookup, and the gist puts alfred's one-paragraph
  // take under the post in the Instapaper list.
  params['title'] = post.title;
  const gist = post.gist?.trim();
  if (gist !== undefined && gist !== '') params['description'] = gist;
  if (content !== undefined) params['content'] = content;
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
 * nothing here. `url` is the address Instapaper holds for the bookmark — past the redirect a
 * newsletter's wrapped link is — when its answer carried one.
 */
export type AddBookmarkOutcome =
  | { kind: 'saved'; bookmarkId: number; url?: string }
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

/** Instapaper's answer as a failure, or nothing when it is not one. */
function readFailure(
  status: number,
  raw: string,
): Exclude<AddBookmarkOutcome, { kind: 'saved' }> | undefined {
  const items = answerItems(raw);

  const error = items.find((item) => item['type'] === 'error');
  const code = typeof error?.['error_code'] === 'number' ? error['error_code'] : undefined;
  const refusal = code === undefined ? undefined : REFUSAL_BY_CODE.get(code);
  if (refusal !== undefined) return { kind: 'refused', refusal, code };
  if (status === 401 || status === 403) return { kind: 'refused', refusal: 'credentials', code };
  if (error !== undefined || status < 200 || status >= 300) return { kind: 'unavailable', code };
  return undefined;
}

/** Read Instapaper's answer into an outcome. */
function readAnswer(status: number, raw: string): AddBookmarkOutcome {
  const failure = readFailure(status, raw);
  if (failure !== undefined) return failure;

  const bookmark = answerItems(raw).find((item) => item['type'] === 'bookmark');
  const bookmarkId = bookmark?.['bookmark_id'];
  if (typeof bookmarkId !== 'number') return { kind: 'unavailable', code: undefined };
  const url = bookmark?.['url'];
  return typeof url === 'string' && url !== ''
    ? { kind: 'saved', bookmarkId, url }
    : { kind: 'saved', bookmarkId };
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

  // Never the stored HTML: an article's is Instapaper's own text view, kept only so the
  // summariser can number its links — uploading it back would save a worse copy of the page.
  const byUrl = postWebUrl(post) !== undefined;
  const params = buildBookmarkParams({ ...post, html: null, text: byUrl ? null : post.text });
  return params === null ? null : addBookmark(config, params);
}

/** One Further reading link, as a save reads it: the URL the post linked, and the model's words for it. */
export interface LinkBookmarkSource {
  url: string;
  title: string;
  note: string;
}

/**
 * The form parameters for saving one Further reading link: by URL, so Instapaper fetches the page
 * itself — following the redirect a newsletter's wrapped link is, since `resolve_final_url` stays
 * at its default — titled with the linked piece's name and described with what the post uses it
 * for. `folderId` files it in a folder (To Reader, for a send to the Reader); without one it lands
 * in Unread. No content and no tags, as with a post's own send.
 */
export function buildLinkBookmarkParams(
  item: LinkBookmarkSource,
  folderId?: number,
): Record<string, string> {
  const params: Record<string, string> = { url: item.url, title: item.title };
  const note = item.note.trim();
  if (note !== '') params['description'] = note;
  if (folderId !== undefined) params['folder_id'] = String(folderId);
  return params;
}

/**
 * The form parameters for saving an article dispatched from the Inbox into `folderId`: its link,
 * and the owner's own words about it as the description. Never a title, so Instapaper looks the
 * page's own one up — that is what the Reader shows and what the summariser is told.
 */
export function buildArticleBookmarkParams(
  url: string,
  note: string,
  folderId: number,
): Record<string, string> {
  const params: Record<string, string> = { url, folder_id: String(folderId) };
  if (note !== '') params['description'] = note;
  return params;
}

/** One of the owner's Instapaper folders. */
export interface InstapaperFolder {
  folderId: number;
  title: string;
}

/** What listing the owner's folders came to: the folders, or a save's failure outcomes. */
export type ListFoldersOutcome =
  | { kind: 'listed'; folders: InstapaperFolder[] }
  | Exclude<AddBookmarkOutcome, { kind: 'saved' }>;

/** A folder item's id: Instapaper sends a number, and a string of one on some accounts. */
function folderIdOf(value: unknown): number | undefined {
  const id = typeof value === 'string' ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) ? id : undefined;
}

/**
 * The owner's folders, from `folders/list` on the same API version the Worker's To Reader leg
 * lists them with. Never throws: a failure is a save's outcome, so the route maps it the same way.
 */
export async function listFolders(config: InstapaperConfig): Promise<ListFoldersOutcome> {
  const answer = await postSigned(config, '/api/1.1/folders/list', {});
  if (answer === undefined) return { kind: 'unavailable', code: undefined };
  const failure = readFailure(answer.status, answer.raw);
  if (failure !== undefined) return failure;

  const folders: InstapaperFolder[] = [];
  for (const item of answerItems(answer.raw)) {
    const folderId = folderIdOf(item['folder_id']);
    if (item['type'] !== 'folder' || folderId === undefined) continue;
    if (typeof item['title'] !== 'string') continue;
    folders.push({ folderId, title: item['title'] });
  }
  return { kind: 'listed', folders };
}

/**
 * One signed form POST to Instapaper: its status and raw body, or nothing when it never answered
 * (a timeout, a network failure). Never throws.
 */
async function postSigned(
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

/** One signed form POST to Instapaper, read into an outcome. Never throws. */
async function postForm(
  config: InstapaperConfig,
  path: string,
  params: Readonly<Record<string, string>>,
): Promise<AddBookmarkOutcome> {
  const answer = await postSigned(config, path, params);
  return answer === undefined
    ? { kind: 'unavailable', code: undefined }
    : readAnswer(answer.status, answer.raw);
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
export function sendFailureResponse(
  outcome: Exclude<AddBookmarkOutcome, { kind: 'saved' }>,
): SendFailure {
  return SEND_FAILURES[outcome.kind === 'refused' ? outcome.refusal : 'unavailable'];
}

/** A save that never started because the request's window for starting them had closed. */
export interface UnstartedSave {
  kind: 'out-of-time';
}

/** Everything that can stop one link of several from being saved. */
export type LinkSaveFailure = Exclude<AddBookmarkOutcome, { kind: 'saved' }> | UnstartedSave;

const PARTIAL_WORDS: Readonly<Record<InstapaperRefusal | 'unavailable' | 'out-of-time', string>> = {
  'opted-out': 'the publication has opted out of Instapaper',
  'needs-content': "Instapaper couldn't fetch the page",
  'invalid-url': "Instapaper didn't accept the link",
  'rate-limited': 'Instapaper is rate-limiting',
  credentials: "Instapaper rejected alfred's credentials",
  premium: 'Instapaper says this needs a Premium account',
  unavailable: "Instapaper didn't answer",
  'out-of-time': 'Instapaper was too slow',
};

/**
 * What stopped a link, as the end of a toast's sentence: "Sent 1 of 2 to Reader — ___ for the
 * other", "1 of 2 couldn't be dispatched — ___".
 */
export function partialWords(failure: LinkSaveFailure): string {
  return PARTIAL_WORDS[failure.kind === 'refused' ? failure.refusal : failure.kind];
}
