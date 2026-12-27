/**
 * The links a post's text is shown to the model with: each candidate anchor numbered where it
 * sits, and the list of which number is which address.
 *
 * The model reads stripped text, which carries no URLs, and it is asked to pick the linked pieces
 * worth reading in full. It answers with NUMBERS, never addresses, so every stored URL is one the
 * post really contains — a model-written URL can be mistyped or invented.
 *
 * This is a mechanical pre-filter, never a selection: it drops only what can never be further
 * reading (a non-web link, a link with no words, the post itself, Substack's own byline, app and
 * chrome links). Judging the rest is the model's job, from what the prose around each link does
 * with it. Redirect wrappers are deliberately not unwrapped or resolved: that would cost a
 * subrequest each, and Instapaper follows them when one is saved.
 *
 * Pure: nothing here fetches and nothing throws.
 */
import { htmlToText } from '../comms/email-text';
import { ANCHOR, anchorUrl } from './extract';

/** The most distinct URLs one post may number, in document order. */
export const READER_MAX_LINK_CANDIDATES = 150;

/** One numbered candidate. */
export interface NumberedLink {
  n: number;
  url: string;
}

/**
 * What the reader never saw: script, style and `display:none` elements with their content — the
 * same two shapes `htmlToText` drops, taken out here first so no hidden anchor gets a number for a
 * marker the stripped text would not show.
 */
const HIDDEN_ELEMENTS = [
  /<(script|style)[^>]*>[\S\s]*?<\/\1>/gi,
  /<(\w+)[^>]*style\s*=\s*"[^"]*display\s*:\s*none[^"]*"[^>]*>[\S\s]*?<\/\1>/gi,
];

/** Substack's own hosts, whose bylines, app links and `redirect/2/` wrappers are chrome. */
const SUBSTACK_HOSTS = new Set(['substack.com', 'www.substack.com']);
const SUBSTACK_CHROME_PATH = /^\/(@|app-link\/|redirect\/2\/)/;

/** The closing tag an anchor match ends in — the marker goes just inside it. */
const CLOSING_TAG_LENGTH = '</a>'.length;

/** A URL without its query and fragment, which is what "the same page" means for the post. */
function page(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function parsedPage(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    return page(new URL(url));
  } catch {
    return undefined;
  }
}

function isSubstackChrome(url: URL): boolean {
  return SUBSTACK_HOSTS.has(url.hostname) && SUBSTACK_CHROME_PATH.test(url.pathname);
}

/**
 * The HTML with ` [n]` after the text of every candidate anchor, and the numbered list itself.
 * Repeats of one URL share one number; past the cap a new URL gets none. The marked HTML goes
 * through `htmlToText` like any other body.
 */
export function numberLinks(
  html: string,
  canonicalUrl?: string,
): { markedHtml: string; links: NumberedLink[] } {
  const post = parsedPage(canonicalUrl);
  const numbers = new Map<string, number>();

  let visible = html;
  for (const hidden of HIDDEN_ELEMENTS) visible = visible.replaceAll(hidden, ' ');

  const markedHtml = visible.replaceAll(
    ANCHOR,
    (match: string, quoted?: string, single?: string, bare?: string, inner?: string) => {
      const url = anchorUrl(quoted, single, bare);
      if (url === undefined || isSubstackChrome(url) || page(url) === post) return match;
      // An image, or nothing but invisible padding, is not something the prose can be about.
      if (htmlToText(inner ?? '') === '') return match;

      let n = numbers.get(url.href);
      if (n === undefined) {
        if (numbers.size >= READER_MAX_LINK_CANDIDATES) return match;
        n = numbers.size + 1;
        numbers.set(url.href, n);
      }
      return `${match.slice(0, -CLOSING_TAG_LENGTH)}&nbsp;[${String(n)}]</a>`;
    },
  );

  return { markedHtml, links: [...numbers].map(([url, n]) => ({ n, url })) };
}
