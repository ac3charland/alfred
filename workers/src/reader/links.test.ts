import { htmlToText } from '../comms/email-text';
import { extractPost } from './extract';
import { ESSAY_MESSAGE, ROUNDUP_MESSAGE } from './fixtures';
import { READER_MAX_LINK_CANDIDATES, numberLinks } from './links';

const REDIRECT = 'https://substack.com/redirect';

function fixture(message: typeof ESSAY_MESSAGE) {
  const post = extractPost(message, { name: 'Harborline' });
  return numberLinks(post.html ?? '', post.canonical_url);
}

const anchor = (href: string, text = 'a link') => `<p><a href="${href}">${text}</a></p>`;

describe('numberLinks — which anchors are candidates', () => {
  it('numbers the roundup’s body links in document order, repeats sharing a number', () => {
    const { links, markedHtml } = fixture(ROUNDUP_MESSAGE);

    expect(links).toEqual(
      ['11111111', '22222222', '33333333', '44444444', '55555555'].map((head, index) => ({
        n: index + 1,
        url: `${REDIRECT}/${head}-aaaa-4bbb-8ccc-00000000000${String(index + 1)}`,
      })),
    );
    const text = htmlToText(markedHtml).replaceAll(/\s+/g, ' ');
    expect(text).toContain('sim-to-real gap in dexterous manipulation [1]');
    expect(text).toContain('FoldBench v2 release notes [3]');
    expect(text).toContain('the lead paper [1]');
  });

  it('leaves out the essay’s wrappers, app link, byline and own address', () => {
    const urls = fixture(ESSAY_MESSAGE).links.map((link) => link.url);

    expect(urls).toEqual(
      expect.arrayContaining([`${REDIRECT}/8f2c0b7e-4d19-4a2b-9c51-6f0ab2e77d41`]),
    );
    expect(urls.filter((url) => url.includes('/redirect/2/'))).toEqual([]);
    expect(urls.filter((url) => url.includes('/app-link/'))).toEqual([]);
    expect(urls.filter((url) => url.includes('/@'))).toEqual([]);
    expect(urls.filter((url) => url.includes('/p/the-grain-ledger'))).toEqual([]);
  });

  it.each([
    ['a mailto link', 'mailto:a@example.com'],
    ['a javascript link', 'javascript:alert(1)'],
    ['a relative link', '/p/elsewhere'],
    ['a byline', 'https://substack.com/@someone'],
    ['an app link', 'https://substack.com/app-link/post?x=1'],
    ['a chrome wrapper', 'https://substack.com/redirect/2/eyJ4Ijox'],
    ['the post itself, whatever its query', 'https://pub.example/p/this?utm_source=email#top'],
  ])('drops %s', (_label, href) => {
    expect(numberLinks(anchor(href), 'https://pub.example/p/this').links).toEqual([]);
  });

  it.each([
    ['an image-only link', '<img src="x.png" alt="x">'],
    ['a link of invisible padding', '&#847; &#173; &nbsp;'],
  ])('drops %s', (_label, text) => {
    expect(numberLinks(anchor('https://example.com/a', text)).links).toEqual([]);
  });

  it('decodes the href’s entities', () => {
    expect(numberLinks(anchor('https://example.com/a?b=1&amp;c=2')).links).toEqual([
      { n: 1, url: 'https://example.com/a?b=1&c=2' },
    ]);
  });

  it('leaves a dropped anchor unmarked', () => {
    const html = anchor('https://substack.com/@someone', 'Someone');
    expect(numberLinks(html).markedHtml).toBe(html);
  });

  it(`stops at ${String(READER_MAX_LINK_CANDIDATES)} distinct links, still marking repeats`, () => {
    const html = [
      ...Array.from({ length: READER_MAX_LINK_CANDIDATES + 5 }, (_, index) =>
        anchor(`https://example.com/${String(index)}`, `item ${String(index)}`),
      ),
      anchor('https://example.com/0', 'again'),
    ].join('');

    const { links, markedHtml } = numberLinks(html);

    expect(READER_MAX_LINK_CANDIDATES).toBe(150);
    expect(links).toHaveLength(150);
    expect(links.at(-1)).toEqual({ n: 150, url: 'https://example.com/149' });
    expect(htmlToText(markedHtml)).toContain('again [1]');
    expect(htmlToText(markedHtml)).not.toContain('item 150 [');
  });
});
