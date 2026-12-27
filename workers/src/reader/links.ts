/**
 * Numbering a post's links, so the model can say which are worth reading without ever writing a
 * URL — a model-written one could be mistyped or invented.
 *
 * Pure. This is a mechanical pre-filter and never a selection: it removes only what can never
 * qualify, and leaves every judgment about the rest to the model, which sees each number inline
 * where the link sits and so judges it by what the prose does with it.
 */
import { htmlToText } from '../comms/email-text';
import { ANCHOR, anchorUrl } from './extract';

/** The most distinct links one post offers the model, in document order. */
export const READER_MAX_LINK_CANDIDATES = 150;

/** One candidate link: the number the model refers to it by, and where it goes. */
export interface NumberedLink {
  n: number;
  url: string;
}

/**
 * Substack's own furniture: a byline, the app's deep links, and the `redirect/2/` wrappers it puts
 * around subscribe buttons and the post itself. Body links are `redirect/<uuid>` wrappers, which
 * stay — they are left wrapped, because resolving one would cost a fetch.
 */
const SUBSTACK_CHROME_PATH = /^\/(?:@|app-link\/|redirect\/2\/)/;

function isChrome(url: URL): boolean {
  const host = url.hostname.replace(/^www\./, '');
  return host === 'substack.com' && SUBSTACK_CHROME_PATH.test(url.pathname);
}

/** Origin and path: what two addresses of one page share, whatever campaign tags they carry. */
function pageOf(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function canonicalPage(canonicalUrl: string | undefined): string | undefined {
  if (canonicalUrl === undefined) return undefined;
  try {
    return pageOf(new URL(canonicalUrl));
  } catch {
    return undefined;
  }
}

/**
 * Follow each candidate anchor's text with ` [n]` and list the URLs by number. Repeats of one URL
 * share a number. An anchor is a candidate when it is `http(s)`, has visible text, and is neither
 * the post's own address nor Substack chrome.
 */
export function numberLinks(
  html: string,
  canonicalUrl?: string,
): { markedHtml: string; links: NumberedLink[] } {
  const own = canonicalPage(canonicalUrl);
  const numbers = new Map<string, number>();

  const markedHtml = html.replaceAll(ANCHOR, (whole: string, ...groups: unknown[]) => {
    // The callback's arguments are a match's parts: three href spellings, then the anchor's body.
    const match = [whole, ...groups.slice(0, 4)] as (string | undefined)[];
    const url = anchorUrl(match);
    if (url === undefined || isChrome(url) || pageOf(url) === own) return whole;
    if (htmlToText(match[4] ?? '') === '') return whole;

    const href = url.toString();
    let n = numbers.get(href);
    if (n === undefined) {
      if (numbers.size >= READER_MAX_LINK_CANDIDATES) return whole;
      n = numbers.size + 1;
      numbers.set(href, n);
    }
    return `${whole.slice(0, -'</a>'.length)} [${String(n)}]</a>`;
  });

  return { markedHtml, links: [...numbers].map(([url, n]) => ({ n, url })) };
}
