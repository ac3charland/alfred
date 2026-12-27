import { READER_MODEL_INPUT_CHARS, READER_PROMPT_VERSION, buildReaderRequest } from './prompt';
import { READER_SUMMARY_SCHEMA } from './schema';
import type { SummaryInput } from './types';

function post(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return {
    publication: 'The Diff',
    author: 'Dana Whitfield',
    title: 'The inference cost curve, eighteen months on',
    receivedAt: '2026-09-14T06:03:00.000Z',
    wordCount: 1840,
    text: 'Prices fell twelve-fold. Latency barely moved.',
    ...overrides,
  };
}

describe('READER_PROMPT_VERSION', () => {
  it('is 2 — the wording that asks for further reading', () => {
    expect(READER_PROMPT_VERSION).toBe(2);
  });
});

/** The user turn's two sections, cut apart at their headers. */
function sections(user: string): { text: string; links: string } {
  const after = user.slice(user.indexOf('--- post text ---\n') + '--- post text ---\n'.length);
  const [text = '', links = ''] = after.split('\n\n--- links ---\n', 2);
  return { text, links };
}

describe('buildReaderRequest — further reading in the system prompt', () => {
  const system = buildReaderRequest(post()).system;
  const lower = system.toLowerCase();

  it('states both tests a link has to pass one of', () => {
    expect(lower).toContain('argument rests on it or engages it at length');
    expect(lower).toContain('builds on, rebuts, or quotes substantially');
    expect(lower).toContain('link roundup and that item looks genuinely worth reading in full');
  });

  it.each([
    'passing citations',
    'a single fact or number',
    'definitions and reference pages',
    'homepages and product pages',
    'own earlier posts',
    'chrome',
    'sponsors and ads',
  ])('leaves out %s', (exclusion) => {
    expect(lower).toContain(exclusion);
  });

  it('calls empty the common, right answer', () => {
    expect(lower).toContain('most posts warrant none or a few');
    expect(lower).toContain('empty is the right answer');
    expect(lower).toContain('says "none"');
  });

  it('never makes a roundup count wholesale', () => {
    expect(lower).toContain('not the whole list');
    expect(lower).not.toMatch(/(include|keep|take|pick) (every|all|each)\b/);
    expect(lower).not.toMatch(/(every|each|all) (link|item)s? in a roundup/);
  });

  it('warns that a post may print bracketed numbers of its own', () => {
    expect(lower).toContain('bracketed numbers of its own');
    expect(lower).toContain('check the words it follows');
  });

  it('asks for link numbers, and keeps the markers out of the prose fields', () => {
    expect(lower).toContain('refer to links only by their numbers');
    expect(lower).toContain('never copy a marker');
  });
});

describe('buildReaderRequest — the links', () => {
  const html =
    '<p>See <a href="https://a.example.com/x">this essay</a> and ' +
    '<a href="https://b.example.com/y">that one</a>. ' +
    '<a href="https://c.example.com/self">Permalink</a></p>';

  it('builds the text from the HTML, marking each link, and lists the numbers', () => {
    const request = buildReaderRequest(post({ html, canonicalUrl: 'https://c.example.com/self' }));
    const { text, links } = sections(request.user);

    expect(text).toBe('See this essay [1] and that one [2] . Permalink');
    expect(links).toBe('[1] https://a.example.com/x\n[2] https://b.example.com/y');
    expect(request.links).toEqual([
      { n: 1, url: 'https://a.example.com/x' },
      { n: 2, url: 'https://b.example.com/y' },
    ]);
  });

  it('says "none" for a post with no HTML, and keeps its stored text', () => {
    const request = buildReaderRequest(post({ text: 'Plain mail. https://a.example.com/x' }));

    expect(sections(request.user)).toEqual({
      text: 'Plain mail. https://a.example.com/x',
      links: 'none',
    });
    expect(request.links).toEqual([]);
  });

  it('says "none" for HTML that links nothing', () => {
    const request = buildReaderRequest(post({ html: '<p>No links here.</p>' }));

    expect(sections(request.user)).toEqual({ text: 'No links here.', links: 'none' });
  });

  it('gives the text its room first and cuts the list on a whole line', () => {
    // Room left over for exactly one of the three 27-character lines.
    const long = 'a'.repeat(READER_MODEL_INPUT_CHARS - 60);
    const request = buildReaderRequest(
      post({
        html: `<p><a href="https://a.example.com/x">x</a> <a href="https://b.example.com/y">y</a> <a href="https://c.example.com/z">z</a> ${long}</p>`,
      }),
    );
    const { text, links } = sections(request.user);

    expect(text.length + links.length).toBeLessThanOrEqual(READER_MODEL_INPUT_CHARS);
    expect(links).toBe('[1] https://a.example.com/x');
    // Only what the model was shown can come back as a URL.
    expect(request.links).toEqual([{ n: 1, url: 'https://a.example.com/x' }]);
  });

  it('lists no link once the text has filled the cap', () => {
    const request = buildReaderRequest(
      post({
        html: `<p><a href="https://a.example.com/x">x</a> ${'a'.repeat(READER_MODEL_INPUT_CHARS)}</p>`,
      }),
    );
    const { text, links } = sections(request.user);

    expect(text).toHaveLength(READER_MODEL_INPUT_CHARS);
    expect(links).toBe('none');
    expect(request.links).toEqual([]);
  });
});

describe('buildReaderRequest — the system prompt', () => {
  it('is static: two different posts get byte-identical system text', () => {
    const first = buildReaderRequest(post());
    const second = buildReaderRequest(
      post({ publication: 'Elsewhere', title: 'Other', text: 'x' }),
    );

    expect(first.system).toBe(second.system);
  });

  it('carries no post-specific text', () => {
    const { system } = buildReaderRequest(post());

    expect(system).not.toContain('The Diff');
    expect(system).not.toContain('Dana Whitfield');
    expect(system).not.toContain('inference cost curve');
  });

  it('says an empty novel_ideas is the honest answer for a restatement', () => {
    const { system } = buildReaderRequest(post());

    expect(system).toContain('novel_ideas');
    expect(system.toLowerCase()).toContain('empty');
    expect(system.toLowerCase()).toContain('restates the current consensus');
  });

  it('scopes "novel" to what a well-read person in the field knows this season', () => {
    expect(buildReaderRequest(post()).system.toLowerCase()).toContain(
      'well-read person in this post',
    );
  });

  it('names the chrome to ignore and how to treat a paywalled teaser', () => {
    const lower = buildReaderRequest(post()).system.toLowerCase();

    expect(lower).toContain('unsubscribe');
    expect(lower).toContain('footer');
    expect(lower).toContain('share this post');
    expect(lower).toContain('comments');
    expect(lower).toContain('teaser');
    expect(lower).toContain('behind the wall');
  });

  it('asks for concreteness and forbids praise and padding', () => {
    const lower = buildReaderRequest(post()).system.toLowerCase();

    expect(lower).toContain('no padding');
    expect(lower).toContain('no praise');
    expect(lower).toContain('numbers');
  });

  it('never tells the model not to think — thinking is switched off on the call instead', () => {
    const lower = buildReaderRequest(post()).system.toLowerCase();

    expect(lower).not.toContain('do not think');
    expect(lower).not.toContain("don't think");
    expect(lower).not.toContain('without reasoning');
    expect(lower).not.toContain('without thinking');
  });
});

describe('buildReaderRequest — the user turn', () => {
  it('opens with the metadata block, then the post text', () => {
    const { user } = buildReaderRequest(post());

    expect(user.startsWith('Publication: The Diff\n')).toBe(true);
    expect(user).toContain('Author: Dana Whitfield');
    expect(user).toContain('Title: The inference cost curve, eighteen months on');
    expect(user).toContain('Date: 2026-09-14T06:03:00.000Z');
    expect(user).toContain('Word count: 1840');
    expect(user).toContain('Prices fell twelve-fold.');
    expect(user.indexOf('Publication:')).toBeLessThan(user.indexOf('Prices fell'));
  });

  it('writes "unknown" for a post with no author rather than dropping the line', () => {
    // The key is OMITTED, not set to undefined: `SummaryInput.author` is `author?: string` under
    // `exactOptionalPropertyTypes`, so an explicit undefined is not a value it can hold.
    const { author, ...withoutAuthor } = post();
    expect(author).toBeDefined();

    const { user } = buildReaderRequest(withoutAuthor);

    expect(user).toContain('Author: unknown');
  });

  it('leaves a short post untruncated', () => {
    const body = 'a'.repeat(1000);

    expect(buildReaderRequest(post({ text: body })).user).toContain(body);
  });

  it('truncates the text at READER_MODEL_INPUT_CHARS', () => {
    const body = 'a'.repeat(READER_MODEL_INPUT_CHARS + 500);

    const { user } = buildReaderRequest(post({ text: body }));

    expect(sections(user).text).toHaveLength(READER_MODEL_INPUT_CHARS);
  });

  it('truncates on a code-point boundary, never mid-surrogate-pair', () => {
    // An astral character is two code units, so a pair straddles the cap exactly.
    const body = `${'a'.repeat(READER_MODEL_INPUT_CHARS - 1)}😀tail`;

    const { user } = buildReaderRequest(post({ text: body }));

    const sent = sections(user).text;
    expect(sent).toHaveLength(READER_MODEL_INPUT_CHARS - 1);
    expect(sent).not.toContain('\uD83D');
    expect(/^a+$/u.test(sent)).toBe(true);
  });
});

describe('buildReaderRequest — the schema', () => {
  it('passes READER_SUMMARY_SCHEMA through untouched', () => {
    expect(buildReaderRequest(post()).schema).toBe(READER_SUMMARY_SCHEMA);
  });
});
