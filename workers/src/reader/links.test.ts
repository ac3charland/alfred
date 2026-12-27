import { htmlToText } from '../comms/email-text';
import { extractPost } from './extract';
import { ESSAY_MESSAGE, ROUNDUP_MESSAGE } from './fixtures';
import { READER_MAX_LINK_CANDIDATES, numberLinks } from './links';

/** The decoded HTML part of a fixture, as the tick stores it in `reader_posts.html`. */
function htmlOf(message: typeof ESSAY_MESSAGE): { html: string; canonical: string | undefined } {
  const post = extractPost(message, { name: 'fixture' });
  if (post.html === undefined) throw new Error('fixture has no stored HTML');
  return { html: post.html, canonical: post.canonical_url };
}

describe('numberLinks — the roundup fixture', () => {
  const { html, canonical } = htmlOf(ROUNDUP_MESSAGE);
  const { markedHtml, links } = numberLinks(html, canonical);

  it('numbers only the body and footer redirect/<uuid> links, in document order', () => {
    expect(links).toEqual([
      { n: 1, url: 'https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10' },
      { n: 2, url: 'https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60' },
      { n: 3, url: 'https://substack.com/redirect/a90b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' },
      { n: 4, url: 'https://substack.com/redirect/5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9' },
      { n: 5, url: 'https://substack.com/redirect/b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e' },
      { n: 6, url: 'https://substack.com/redirect/0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f' },
      { n: 7, url: 'https://substack.com/redirect/e4d3c2b1-a0f9-4e8d-8c7b-6a5f4e3d2c1b' },
    ]);
  });

  it('leaves out the subscribe wrapper, the image-only hero, the app link, the byline, the post itself and the mailto', () => {
    const urls = links.map((link) => link.url).join(' ');
    expect(urls).not.toContain('/redirect/2/');
    expect(urls).not.toContain('app-link');
    expect(urls).not.toContain('/@');
    expect(urls).not.toContain('open.substack.com');
    expect(urls).not.toContain('mailto');
  });

  it('marks each kept anchor inline, so the text the model reads says where each link sits', () => {
    const text = htmlToText(markedHtml);
    expect(text).toContain('berth-scheduling paper [1]');
    expect(text).toContain('harbour master [1]');
    expect(text).toContain('margins [2]');
    expect(text).toContain('unsubscribe [7]');
  });

  it('gives a repeated URL one number and marks both places it is linked', () => {
    expect(htmlToText(markedHtml).match(/\[1]/g)).toHaveLength(2);
  });

  it('marks nothing it did not number', () => {
    const text = htmlToText(markedHtml);
    expect(text).toContain('Links for the week');
    expect(text).not.toContain('Links for the week [');
    expect(text).not.toContain('Orrin Bale [');
    expect(text).not.toContain('READ IN APP [');
    expect(text).not.toContain('Subscribe here [');
    expect(text).not.toContain('tips@tidewater.example [');
  });
});

describe('numberLinks — the essay fixture', () => {
  it('keeps the two body wrappers and the footer ones, and drops the post and its chrome', () => {
    const { html, canonical } = htmlOf(ESSAY_MESSAGE);
    expect(numberLinks(html, canonical).links.map((link) => link.url)).toEqual([
      'https://substack.com/redirect/8f2c0b7e-4d19-4a2b-9c51-6f0ab2e77d41',
      'https://substack.com/redirect/1b6d40aa-2f77-4c0e-8f13-9a5e2c1d3b88',
      'https://substack.com/redirect/6c3e19d5-70b8-4a51-bb2f-52f0c8e9a4d7',
      'https://substack.com/redirect/9a7f22c1-05de-4b39-8c64-1d33ba70e5f2',
    ]);
  });
});

describe('numberLinks — the filter rules', () => {
  it('drops the canonical URL compared on origin and path, whatever query it carries', () => {
    const html =
      '<a href="https://example.com/p/post?utm_source=email">Read online</a>' +
      '<a href="https://example.com/p/other">Other post</a>';
    expect(numberLinks(html, 'https://example.com/p/post').links).toEqual([
      { n: 1, url: 'https://example.com/p/other' },
    ]);
  });

  it('keeps everything when there is no canonical URL', () => {
    const html = '<a href="https://example.com/p/post">Post</a>';
    expect(numberLinks(html).links).toEqual([{ n: 1, url: 'https://example.com/p/post' }]);
  });

  it('drops non-http(s) schemes and anchors with no visible text', () => {
    const html =
      '<a href="javascript:alert(1)">click</a>' +
      '<a href="ftp://example.com/file">file</a>' +
      '<a href="https://example.com/img"><img src="x.png" alt="a picture"></a>' +
      '<a href="https://example.com/blank">   </a>' +
      '<a href="https://example.com/kept">kept</a>';
    expect(numberLinks(html).links).toEqual([{ n: 1, url: 'https://example.com/kept' }]);
  });

  it('keeps an author byline that is not on substack.com', () => {
    const html = '<a href="https://example.com/@someone">Someone</a>';
    expect(numberLinks(html).links).toHaveLength(1);
  });

  it(`caps the list at ${String(READER_MAX_LINK_CANDIDATES)} in document order, marking repeats of kept ones`, () => {
    const many = Array.from(
      { length: READER_MAX_LINK_CANDIDATES + 5 },
      (_, index) => `<a href="https://example.com/${String(index)}">item ${String(index)}</a>`,
    ).join(' ');
    const html = `${many} <a href="https://example.com/0">again</a>`;
    const { markedHtml, links } = numberLinks(html);

    expect(links).toHaveLength(READER_MAX_LINK_CANDIDATES);
    expect(links.at(-1)).toEqual({
      n: READER_MAX_LINK_CANDIDATES,
      url: `https://example.com/${String(READER_MAX_LINK_CANDIDATES - 1)}`,
    });
    const text = htmlToText(markedHtml);
    expect(text).not.toContain(`item ${String(READER_MAX_LINK_CANDIDATES)} [`);
    expect(text).toContain('again [1]');
  });

  it('returns the HTML unchanged and no links when nothing qualifies', () => {
    const html = '<p>No links at all.</p>';
    expect(numberLinks(html)).toEqual({ markedHtml: html, links: [] });
  });
});
