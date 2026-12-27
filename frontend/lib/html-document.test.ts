import { isHtmlDocument, looksLikeHtmlDocument } from './html-document';

describe('looksLikeHtmlDocument', () => {
  it('accepts a document opening with a doctype', () => {
    expect(looksLikeHtmlDocument('<!DOCTYPE html><html><body>hi</body></html>')).toBe(true);
  });

  it('accepts a document opening with <html> and no doctype', () => {
    expect(looksLikeHtmlDocument('<html lang="en"><body>hi</body></html>')).toBe(true);
  });

  it('ignores leading whitespace before the head', () => {
    expect(looksLikeHtmlDocument('\n\n   <!doctype html><html></html>')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(looksLikeHtmlDocument('<!DoCtYpE HtMl><HTML></HTML>')).toBe(true);
  });

  it('rejects markdown', () => {
    expect(looksLikeHtmlDocument('# A spec\n\nSome prose.')).toBe(false);
  });

  it('rejects an HTML fragment that is not a whole document', () => {
    expect(looksLikeHtmlDocument('<div>a fragment</div>')).toBe(false);
  });

  it('rejects the empty string', () => {
    expect(looksLikeHtmlDocument('')).toBe(false);
  });

  it('rejects a whitespace-only string', () => {
    expect(looksLikeHtmlDocument('   \n  ')).toBe(false);
  });

  it('rejects a document whose head sits past the sniffed window', () => {
    // The sniff only reads the first 200 chars, so a doctype buried behind a long
    // preamble is (deliberately) not a document.
    expect(looksLikeHtmlDocument(`${'x'.repeat(300)}<!doctype html>`)).toBe(false);
  });
});

describe('isHtmlDocument', () => {
  const BARE = '<meta charset="utf-8">\n<title>Findings</title>';

  it('takes markup under an .html or .htm name as a document, whatever the case', () => {
    expect(isHtmlDocument(BARE, 'specs/BMX-3.html')).toBe(true);
    expect(isHtmlDocument(BARE, 'specs/BMX-3.HTM')).toBe(true);
  });

  it('leaves markdown an .html path outran as markdown', () => {
    expect(isHtmlDocument('# Findings', 'docs/spikes/ALF-1.html')).toBe(false);
  });

  it('leaves a markdown file that opens with an HTML comment as markdown', () => {
    expect(isHtmlDocument('<!-- toc -->\n\n# Findings', 'docs/spikes/ALF-1.md')).toBe(false);
  });

  it('sniffs the content when the name does not settle it', () => {
    expect(isHtmlDocument('<!doctype html><html></html>', null)).toBe(true);
    expect(isHtmlDocument(BARE, null)).toBe(false);
  });
});
