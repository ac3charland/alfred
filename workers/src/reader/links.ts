/**
 * The links a post makes, numbered so the summariser can point at them without writing a URL.
 *
 * The model picks the post's further reading, and it must never invent or mistype a URL doing so.
 * So it never writes one: this numbers the candidate anchors, marks each number inline where the
 * link sits in the post (` [n]` after the anchor's text), and the prompt lists the numbers beside
 * their URLs. The model answers with numbers, and normalisation maps them back to these URLs —
 * every stored link is one the post really contains.
 *
 * The filter here is MECHANICAL and minimal on purpose: it removes only what can never be further
 * reading — a link the owner can't open, one with nothing to read on it, the post itself, and
 * Substack's own chrome wrappers. Everything else, sponsors and footers included, is the model's to
 * judge from the prose around it. Body links in Substack mail are opaque `redirect/<uuid>`
 * wrappers indistinguishable from the footer's, and they are never unwrapped or resolved here: that
 * would cost a subrequest per link, and Instapaper follows the redirect when one is sent to it.
 *
 * Pure, like `extract.ts`: nothing fetches and nothing throws.
 */
import { ANCHOR, readAnchor } from './extract';

/**
 * The most links one post offers the model, in document order. Far above any real post — a long
 * roundup links a few dozen — and there so a mail-archive digest can't spend the input budget on a
 * links block nobody needs.
 */
export const READER_MAX_LINK_CANDIDATES = 150;

/** One candidate link: the number the model refers to it by, and the URL that number stands for. */
export interface NumberedLink {
  n: number;
  url: string;
}

/**
 * Substack's own chrome on `substack.com`: an `@author` byline, an app deep link, and the
 * `redirect/2/<base64>` wrappers it puts on subscribe buttons and its own posts. A body link's
 * `redirect/<uuid>` wrapper does not match — it is the only form a Substack post's links take.
 */
const SUBSTACK_CHROME = /^\/(?:@|app-link\/|redirect\/2\/)/;

/** Origin plus path with any trailing slash dropped — how a link is compared with the post's own. */
function pageOf(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** The post's own address as `pageOf` reads it, or nothing when it has none or it doesn't parse. */
function canonicalPage(canonicalUrl: string | undefined): string | undefined {
  if (canonicalUrl === undefined) return undefined;
  try {
    return pageOf(new URL(canonicalUrl));
  } catch {
    return undefined;
  }
}

/** Whether a parsed anchor could ever be further reading. */
function isCandidate(url: URL, text: string, canonical: string | undefined): boolean {
  if (text === '') return false;
  if (canonical !== undefined && pageOf(url) === canonical) return false;
  const host = url.hostname.toLowerCase();
  return !(
    (host === 'substack.com' || host === 'www.substack.com') &&
    SUBSTACK_CHROME.test(url.pathname)
  );
}

/**
 * Number a post's candidate links and mark each one inline.
 *
 * Returns the HTML with ` [n]` after every kept anchor's closing tag — ready for `htmlToText`, which
 * then reads `… their berth telemetry [3] as …` — and the numbered list. A URL linked twice keeps
 * its first number at both places. Past `READER_MAX_LINK_CANDIDATES` distinct URLs, new ones are
 * neither numbered nor marked; repeats of an already-numbered URL still are.
 */
export function numberLinks(
  html: string,
  canonicalUrl?: string,
): { markedHtml: string; links: NumberedLink[] } {
  const canonical = canonicalPage(canonicalUrl);
  const numbers = new Map<string, number>();
  const links: NumberedLink[] = [];
  const pieces: string[] = [];
  let from = 0;

  for (const match of html.matchAll(ANCHOR)) {
    const anchor = readAnchor(match);
    if (anchor === undefined || !isCandidate(anchor.url, anchor.text, canonical)) continue;

    const url = anchor.url.toString();
    let n = numbers.get(url);
    if (n === undefined) {
      if (links.length >= READER_MAX_LINK_CANDIDATES) continue;
      n = links.length + 1;
      numbers.set(url, n);
      links.push({ n, url });
    }

    const end = match.index + match[0].length;
    pieces.push(html.slice(from, end), ` [${String(n)}]`);
    from = end;
  }

  pieces.push(html.slice(from));
  return { markedHtml: pieces.join(''), links };
}
