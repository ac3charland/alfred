/**
 * Does this string look like a whole, self-contained HTML document (rather than a fragment
 * or markdown)? Sniffs the head for a doctype or an opening `<html>`, tolerating leading
 * whitespace and any casing.
 *
 * For text that arrives with no file name, such as the weekly-plan upload endpoint's body (which
 * it rejects unless it is a document). A file out of a repo has a name: use {@link isHtmlDocument}.
 */
export function looksLikeHtmlDocument(candidate: string): boolean {
  const head = candidate.trimStart().slice(0, 200).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

/**
 * Whether a document read out of a repo is HTML rather than markdown. `<!doctype>` and `<html>`
 * are both optional, so an `.html` name is enough for text that opens on any markup, `<meta>`
 * included. It is not enough for other text: a snapshot can be older than the path beside it, left
 * from when the document was markdown.
 */
export function isHtmlDocument(content: string, path: string | null): boolean {
  if (looksLikeHtmlDocument(content)) return true;
  return path !== null && /\.html?$/i.test(path) && content.trimStart().startsWith('<');
}
