import { articleLink, articleNote, isBareLink, linkKey } from './article-link';

function item(overrides: Partial<Parameters<typeof articleLink>[0]> = {}) {
  return { title: 'A title', source_url: null, notes: null, ...overrides };
}

describe('articleLink — finding one link in a title', () => {
  it.each([
    ['a bare https link', 'https://a.example/x', 'https://a.example/x'],
    ['a bare http link', 'http://a.example/x', 'http://a.example/x'],
    ['curly quotes around it', '“https://a.example/x”', 'https://a.example/x'],
    ['a closing curly apostrophe', '‘https://a.example/x’', 'https://a.example/x'],
    ['closing guillemets', '«https://a.example/x»', 'https://a.example/x'],
    ['an ellipsis after it', 'https://a.example/x…', 'https://a.example/x'],
    ['an upper-case scheme', 'HTTPS://a.example/x', 'HTTPS://a.example/x'],
    ['words before it', 'Sam says read https://a.example/x', 'https://a.example/x'],
    ['words after it', 'https://a.example/x is good', 'https://a.example/x'],
    ['a newline after it', 'https://a.example/x\nis good', 'https://a.example/x'],
    ['a trailing full stop', 'Read https://a.example/x.', 'https://a.example/x'],
    ['a run of trailing punctuation', "https://a.example/x'?!,;:.", 'https://a.example/x'],
    ['round brackets around it', '(https://a.example/x)', 'https://a.example/x'],
    ['a bracket then a full stop', '(see https://a.example/x).', 'https://a.example/x'],
    ['a full stop then a bracket', '(See https://a.example/x.)', 'https://a.example/x'],
    ['square brackets around it', '[https://a.example/x]', 'https://a.example/x'],
    ['angle brackets around it', '<https://a.example/x>', 'https://a.example/x'],
    ['quotes around it', '"https://a.example/x"', 'https://a.example/x'],
    [
      'balanced parentheses in its path',
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ],
    [
      'balanced parentheses in its path, itself in brackets',
      '(https://en.wikipedia.org/wiki/Mercury_(planet)).',
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ],
    [
      'balanced square brackets in its query',
      'https://a.example/?q=[x]',
      'https://a.example/?q=[x]',
    ],
    ['a query and a fragment', 'https://a.example/x?b=1#part', 'https://a.example/x?b=1#part'],
    [
      'a link inside a link',
      'https://web.archive.org/web/2020/https://a.example/x',
      'https://web.archive.org/web/2020/https://a.example/x',
    ],
  ])('reads %s', (_label, title, url) => {
    expect(articleLink(item({ title }))).toEqual({ kind: 'one', url });
  });

  it.each([
    ['no link', 'That zoning essay Sam mentioned'],
    ['a link with no scheme', 'example.org/x'],
    ['another scheme', 'ftp://a.example/x'],
    ['a scheme and nothing after it', 'https://'],
    ['a scheme and only punctuation', 'https://...'],
    ['a scheme that does not parse', 'https://[oops'],
  ])('finds none in %s', (_label, title) => {
    expect(articleLink(item({ title }))).toEqual({ kind: 'none' });
  });
});

describe('articleLink — several links', () => {
  it('is many for two different links in one field', () => {
    const title = 'https://a.example/1 and https://a.example/2';
    expect(articleLink(item({ title }))).toEqual({ kind: 'many' });
  });

  it('is one for the same link twice, as first typed', () => {
    const title = 'https://a.example/x (again: https://A.example/x)';
    expect(articleLink(item({ title }))).toEqual({ kind: 'one', url: 'https://a.example/x' });
  });

  it('ignores the fragment when telling links apart, and keeps the first one’s', () => {
    const title = 'https://a.example/x#one https://a.example/x#two';
    expect(articleLink(item({ title }))).toEqual({ kind: 'one', url: 'https://a.example/x#one' });
  });

  it('tells links apart by their query', () => {
    const title = 'https://a.example/x?p=1 https://a.example/x?p=2';
    expect(articleLink(item({ title }))).toEqual({ kind: 'many' });
  });
});

describe('articleLink — which field', () => {
  const TITLE = 'https://a.example/title';
  const SOURCE = 'https://a.example/source';
  const NOTES = 'https://a.example/notes';

  it('takes the title’s link first', () => {
    expect(articleLink({ title: TITLE, source_url: SOURCE, notes: NOTES })).toEqual({
      kind: 'one',
      url: TITLE,
    });
  });

  it('then the source_url’s', () => {
    expect(articleLink({ title: 'Words', source_url: SOURCE, notes: NOTES })).toEqual({
      kind: 'one',
      url: SOURCE,
    });
  });

  it('then the notes’', () => {
    expect(articleLink({ title: 'Words', source_url: null, notes: `see ${NOTES}` })).toEqual({
      kind: 'one',
      url: NOTES,
    });
  });

  it('is not blocked by links in the notes beside one in the title', () => {
    const notes = 'https://a.example/1 https://a.example/2';
    expect(articleLink(item({ title: TITLE, notes }))).toEqual({ kind: 'one', url: TITLE });
  });

  it('stops at the first field with a link, even when that field has several', () => {
    const title = 'https://a.example/1 https://a.example/2';
    expect(articleLink(item({ title, source_url: SOURCE }))).toEqual({ kind: 'many' });
  });

  it('is many for several links in the notes alone', () => {
    const notes = 'https://a.example/1 https://a.example/2';
    expect(articleLink(item({ notes }))).toEqual({ kind: 'many' });
  });
});

describe('isBareLink', () => {
  it.each([
    'https://a.example/x',
    '  https://a.example/x \n',
    '(https://a.example/x).',
    '<https://a.example/x>',
    '→ https://a.example/x',
    'https://github.com/a/b/pull/1',
  ])('is true for %j', (text) => {
    expect(isBareLink(text)).toBe(true);
  });

  it.each([
    '',
    'example.org/x',
    'read https://a.example/x',
    'https://a.example/x 2',
    '読む https://a.example/x',
    'https://a.example/1 https://a.example/2',
  ])('is false for %j', (text) => {
    expect(isBareLink(text)).toBe(false);
  });
});

describe('articleNote', () => {
  it('is empty for a bare link with no notes', () => {
    expect(articleNote(item({ title: 'https://a.example/x' }))).toBe('');
  });

  it('is the title without its link, whitespace collapsed', () => {
    const title = 'Sam says  https://a.example/x   read this one';
    expect(articleNote(item({ title }))).toBe('Sam says read this one');
  });

  it('puts the notes after a blank line', () => {
    const title = 'Sam says read https://a.example/x';
    expect(articleNote(item({ title, notes: '  On zoning.\nPart 2.  ' }))).toBe(
      'Sam says read\n\nOn zoning.\nPart 2.',
    );
  });

  it('is the notes alone for a bare link', () => {
    expect(articleNote(item({ title: 'https://a.example/x', notes: 'On zoning.' }))).toBe(
      'On zoning.',
    );
  });

  it('drops what brackets and punctuation the link leaves behind', () => {
    expect(articleNote(item({ title: '(https://a.example/x).' }))).toBe('');
  });

  it('keeps the whole title when the link came from elsewhere', () => {
    expect(articleNote(item({ title: 'That essay', source_url: 'https://a.example/x' }))).toBe(
      'That essay',
    );
  });
});

describe('linkKey', () => {
  it('is the same for links that differ only by fragment or host case', () => {
    expect(linkKey('https://A.example/x#one')).toBe(linkKey('https://a.example/x#two'));
  });

  it('differs for different pages', () => {
    expect(linkKey('https://a.example/x')).not.toBe(linkKey('https://a.example/y'));
  });
});
