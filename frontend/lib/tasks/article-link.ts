import type { Item } from '@/lib/types';

/**
 * Finding the link in an Article item — the one place the rule lives. Capture (is this text just a
 * link?), readiness (is there exactly one to send?) and the dispatch route (which URL, and which
 * words go along as its note?) all read it, so they can't disagree about what a link is.
 *
 * Pure text rules: nothing here knows whether a link is an article. A YouTube or GitHub link
 * matches too, and reclassifying the row is the answer to that.
 */

/** A run that starts like a web link, up to whitespace, an angle bracket or a double quote. */
const LINK_RUN = /https?:\/\/[^\s<>"]+/gi;

/** Sentence punctuation and closing quotes, which end the words around a link rather than the link. */
const TRAILING_PUNCTUATION = /[.,;:!?'”’»…]$/;

/** Any letter or digit, in any script: what makes leftover text words rather than decoration. */
const WORDS = /[\p{L}\p{N}]/u;

/** The brackets a link may be wrapped in, each closer with its opener. */
const OPENER_BY_CLOSER: ReadonlyMap<string, string> = new Map([
  [')', '('],
  [']', '['],
]);

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/**
 * Drop what trails a link but isn't part of it: sentence punctuation, and a closing bracket whose
 * opener is outside the link — so `(https://…/Mercury_(planet)).` gives back the planet's own
 * parentheses and nothing else.
 */
function trimLink(run: string): string {
  let link = run;
  for (;;) {
    const last = link.slice(-1);
    const opener = OPENER_BY_CLOSER.get(last);
    const unopened = opener !== undefined && count(link, last) > count(link, opener);
    if (!unopened && !TRAILING_PUNCTUATION.test(link)) return link;
    link = link.slice(0, -1);
  }
}

/** Every link in `text`, as typed, in order. A run that doesn't parse as a URL isn't one. */
function findLinks(text: string): string[] {
  return (text.match(LINK_RUN) ?? [])
    .map((run) => trimLink(run))
    .filter((link) => URL.canParse(link));
}

/** `text` with every link taken out and its whitespace collapsed. */
function withoutLinks(text: string): string {
  let rest = text;
  for (const link of findLinks(text)) rest = rest.replace(link, () => ' ');
  return rest.replaceAll(/\s+/g, ' ').trim();
}

/**
 * What makes two links the same page: the normalised URL without its fragment. `link` must be one
 * {@link articleLink} returned.
 */
export function linkKey(link: string): string {
  const url = new URL(link);
  url.hash = '';
  return url.href;
}

/** The one link an Article item sends, or why there isn't one. */
export type ArticleLink = { kind: 'one'; url: string } | { kind: 'none' } | { kind: 'many' };

/** The fields a link may sit in — satisfied by an `Item`, an `ItemNode` and the route's own read. */
export type ArticleSource = Pick<Item, 'title' | 'source_url' | 'notes'>;

/**
 * The link an Article item is about: the title's, else `source_url`'s, else the notes', stopping
 * at the first field that has any. Several different links in that field is `many` — dispatch
 * deletes the item, so a second link would be lost. A link in the notes beside one in the title
 * blocks nothing, because the notes travel along as the bookmark's note.
 */
export function articleLink(item: ArticleSource): ArticleLink {
  for (const field of [item.title, item.source_url, item.notes]) {
    const links = field === null ? [] : findLinks(field);
    const [first] = links;
    if (first === undefined) continue;
    const distinct = new Set(links.map((link) => linkKey(link)));
    return distinct.size === 1 ? { kind: 'one', url: first } : { kind: 'many' };
  }
  return { kind: 'none' };
}

/** Whether `text` is one link and nothing else worth reading: no letter or digit around it. */
export function isBareLink(text: string): boolean {
  return (
    articleLink({ title: text, source_url: null, notes: null }).kind === 'one' &&
    !WORDS.test(withoutLinks(text))
  );
}

/**
 * The owner's words about the link, which go along as the Instapaper bookmark's note: the title
 * without its link, then a blank line, then the notes. Empty when there are none. The brackets or
 * full stop a link leaves behind are not words.
 */
export function articleNote(item: Pick<ArticleSource, 'title' | 'notes'>): string {
  const title = withoutLinks(item.title);
  return [WORDS.test(title) ? title : '', item.notes?.trim() ?? '']
    .filter((part) => part !== '')
    .join('\n\n');
}
