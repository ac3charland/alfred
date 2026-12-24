/**
 * The site an article is from, as its row's eyebrow names it. Mirrors `siteOf` in
 * `workers/src/reader/to-reader.ts`, which writes the same column when the tick fetches the
 * article — so the eyebrow on a post written here does not change when it does.
 */

/** A Substack app link: `open.substack.com/pub/<name>/…`. */
const SUBSTACK_APP_PATH = /^\/pub\/([^/]+)/;

/**
 * The URL's lower-cased host with a leading `www.` dropped, a Substack app link read as the
 * publication's own `<name>.substack.com`; null for anything that isn't a web URL.
 */
export function siteOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'open.substack.com') {
    const name = SUBSTACK_APP_PATH.exec(parsed.pathname)?.[1];
    if (name !== undefined) return `${name.toLowerCase()}.substack.com`;
  }
  return host;
}
