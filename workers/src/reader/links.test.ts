import { htmlToText } from '../comms/email-text';
import { extractPost } from './extract';
import { ESSAY_MESSAGE, ROUNDUP_MESSAGE } from './fixtures';
import { READER_MAX_LINK_CANDIDATES, numberLinks } from './links';

/** The redirect wrapper a fixture's body link is built from, by its one repeated hex digit. */
function wrapper(digit: string): string {
  const eight = digit.repeat(8);
  const four = digit.repeat(4);
  const three = digit.repeat(3);
  return `https://substack.com/redirect/${eight}-${four}-4${three}-8${three}-${digit.repeat(12)}`;
}

function anchor(href: string, text = 'a link'): string {
  return `<a href="${href}">${text}</a>`;
}

/** The URLs `numberLinks` kept, in number order. */
function urls(html: string, canonicalUrl?: string): string[] {
  return numberLinks(html, canonicalUrl).links.map((link) => link.url);
}

function extracted(message: typeof ROUNDUP_MESSAGE) {
  const post = extractPost(message, { name: 'Tidewater' });
  if (post.html === undefined) throw new Error('the fixture kept no HTML');
  return { html: post.html, canonical: post.canonical_url };
}

describe('numberLinks — which anchors are candidates', () => {
  it('keeps http and https anchors with visible text, numbered from 1 in document order', () => {
    const html = `${anchor('https://a.example.com/x')}${anchor('https://b.example.com/y')}`;

    expect(numberLinks(html).links).toEqual([
      { n: 1, url: 'https://a.example.com/x' },
      { n: 2, url: 'https://b.example.com/y' },
    ]);
  });

  it.each(['mailto:a@example.com', 'javascript:alert(1)', 'tel:+15550100', '#footnote-1', '/p/x'])(
    'drops %s',
    (href) => {
      expect(urls(anchor(href))).toEqual([]);
    },
  );

  it.each([
    ['an image alone', '<img src="https://cdn.example.com/a.png" alt="A chart">'],
    ['nothing', ''],
    ['only invisible padding', '&#847;&#173; &nbsp;'],
  ])('drops an anchor wrapping %s', (_name, inner) => {
    expect(urls(anchor('https://a.example.com/x', inner))).toEqual([]);
  });

  it('drops an anchor inside a hidden element — the owner never saw it', () => {
    const html = `<div style="display:none">${anchor('https://a.example.com/x')}</div>`;

    expect(urls(html)).toEqual([]);
  });

  it('drops the post’s own address, compared on origin and path', () => {
    const canonical = 'https://open.substack.com/pub/tidewater/p/links-41';
    const html =
      anchor(`${canonical}?utm_source=email#top`) +
      anchor('https://open.substack.com/pub/tidewater/p/links-40');

    expect(urls(html, canonical)).toEqual(['https://open.substack.com/pub/tidewater/p/links-40']);
  });

  it.each([
    'https://substack.com/@odalys',
    'https://substack.com/app-link/post?publication_id=1',
    'https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly9leGFtcGxlIn0',
    'https://www.substack.com/@odalys',
  ])('drops Substack’s own %s', (href) => {
    expect(urls(anchor(href))).toEqual([]);
  });

  it('keeps a body redirect wrapper — its address says nothing, so the model judges it', () => {
    expect(urls(anchor(wrapper('2')))).toEqual([wrapper('2')]);
  });

  it('keeps another site’s path that merely looks like Substack chrome', () => {
    expect(urls(anchor('https://example.com/@someone'))).toEqual(['https://example.com/@someone']);
  });

  it('gives repeats of one URL one number', () => {
    const html = `${anchor('https://a.example.com/x')}${anchor('https://b.example.com/')}${anchor('https://a.example.com/x', 'again')}`;

    const { links, markedHtml } = numberLinks(html);

    expect(links.map((link) => link.n)).toEqual([1, 2]);
    expect(htmlToText(markedHtml)).toBe('a link [1] a link [2] again [1]');
  });

  it(`stops numbering at ${String(READER_MAX_LINK_CANDIDATES)}, still marking repeats of a kept one`, () => {
    const many = Array.from({ length: READER_MAX_LINK_CANDIDATES + 5 }, (_value, index) =>
      anchor(`https://a.example.com/${String(index)}`, `item ${String(index)}`),
    ).join(' ');

    const { links, markedHtml } = numberLinks(`${many} ${anchor('https://a.example.com/0', 'z')}`);

    expect(READER_MAX_LINK_CANDIDATES).toBe(150);
    expect(links).toHaveLength(150);
    expect(links.at(-1)).toEqual({ n: 150, url: 'https://a.example.com/149' });
    const text = htmlToText(markedHtml);
    expect(text).toContain('item 149 [150]');
    expect(text).not.toContain('[151]');
    expect(text).toContain('z [1]');
  });

  it('decodes the entities in an href', () => {
    expect(urls(anchor('https://a.example.com/x?a=1&amp;b=2'))).toEqual([
      'https://a.example.com/x?a=1&b=2',
    ]);
  });
});

describe('numberLinks — the markers in the text', () => {
  it('writes each kept link’s number after its text and leaves the rest of the text as it was', () => {
    const html = `<p>Read ${anchor('https://a.example.com/x', 'this essay')}, then ${anchor('mailto:a@example.com', 'write')}.</p>`;

    expect(htmlToText(numberLinks(html).markedHtml)).toBe('Read this essay [1] , then write .');
  });

  it('numbers the roundup’s body links and none of its chrome', () => {
    const { html, canonical } = extracted(ROUNDUP_MESSAGE);

    const { links, markedHtml } = numberLinks(html, canonical);

    expect(canonical).toBe('https://open.substack.com/pub/tidewater/p/links-41');
    expect(links.map((link) => link.url)).toEqual(['1', '2', '3', '5', '6'].map((d) => wrapper(d)));
    const text = htmlToText(markedHtml);
    expect(text).toContain('Rui Sato on why dredging schedules are a commons [2]');
    expect(text).toContain('the dredging commons [2]');
    expect(text).toContain('a long interview with a harbour pilot [4]');
  });

  it('numbers the essay’s two body links ahead of its footer ones', () => {
    const { html, canonical } = extracted(ESSAY_MESSAGE);

    const { links, markedHtml } = numberLinks(html, canonical);

    expect(links[0]?.url).toBe(
      'https://substack.com/redirect/8f2c0b7e-4d19-4a2b-9c51-6f0ab2e77d41',
    );
    expect(links[1]?.url).toBe(
      'https://substack.com/redirect/1b6d40aa-2f77-4c0e-8f13-9a5e2c1d3b88',
    );
    expect(htmlToText(markedHtml)).toContain('berth-occupancy telemetry [1]');
    expect(links.map((link) => link.url).join(' ')).not.toMatch(/redirect\/2\/|app-link|@|\/pub\//);
  });

  it('changes nothing but the markers', () => {
    const { html, canonical } = extracted(ROUNDUP_MESSAGE);

    const marked = htmlToText(numberLinks(html, canonical).markedHtml);

    expect(marked.replaceAll(/ \[\d+\]/g, '')).toBe(htmlToText(html));
  });
});
