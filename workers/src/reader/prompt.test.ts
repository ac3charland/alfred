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

    const marker = '--- post text ---\n';
    const sent = user.slice(user.indexOf(marker) + marker.length, user.indexOf('\n\n--- links'));
    expect(sent).toHaveLength(READER_MODEL_INPUT_CHARS);
  });

  it('truncates on a code-point boundary, never mid-surrogate-pair', () => {
    // An astral character is two code units, so a pair straddles the cap exactly.
    const body = `${'a'.repeat(READER_MODEL_INPUT_CHARS - 1)}😀tail`;

    const { user } = buildReaderRequest(post({ text: body }));

    const marker = '--- post text ---\n';
    const sent = user.slice(user.indexOf(marker) + marker.length, user.indexOf('\n\n--- links'));
    expect(sent).toHaveLength(READER_MODEL_INPUT_CHARS - 1);
    expect(sent).not.toContain('\uD83D');
    expect(/^a+$/u.test(sent)).toBe(true);
  });
});

describe('buildReaderRequest — further reading', () => {
  const HTML =
    '<p>Start with <a href="https://example.com/gap">the gap paper</a>, then ' +
    '<a href="https://example.com/reply">this reply</a>.</p>';

  it('states both inclusion tests and the exclusions, and calls empty the common answer', () => {
    const { system } = buildReaderRequest(post());

    for (const phrase of [
      'rests on it or engages it at length',
      'link roundup and that item looks genuinely worth reading in full',
      'pick the few items with real substance, not the list',
      'passing citations',
      'a single fact or number',
      'definitions and reference pages',
      'homepages and product pages',
      'earlier posts',
      'chrome',
      'sponsors and ads',
      'most posts warrant none or a few',
      'An empty list is the right answer',
      'Refer to links only by their numbers',
    ]) {
      expect(system).toContain(phrase);
    }
  });

  it('never lets a roundup count wholesale', () => {
    const lower = buildReaderRequest(post()).system.toLowerCase();

    expect(lower).not.toContain('every item');
    expect(lower).not.toContain('every link');
    expect(lower).not.toContain('all the links');
  });

  it('marks each link where it sits and lists the URLs after the text', () => {
    const { user, links } = buildReaderRequest(post({ html: HTML }));

    expect(user).toContain(
      '--- post text ---\nStart with the gap paper [1] , then this reply [2] .\n\n' +
        '--- links ---\n[1] https://example.com/gap\n[2] https://example.com/reply',
    );
    expect(links.map((link) => link.n)).toEqual([1, 2]);
  });

  it('leaves the post’s own address out of the list', () => {
    const { links } = buildReaderRequest(
      post({ html: HTML, canonicalUrl: 'https://example.com/gap' }),
    );

    expect(links).toEqual([{ n: 1, url: 'https://example.com/reply' }]);
  });

  it('sends the stored text and “none” for a post with no HTML', () => {
    const { user, links } = buildReaderRequest(post());

    expect(user).toContain('Latency barely moved.\n\n--- links ---\nnone');
    expect(links).toEqual([]);
  });

  it('gives the text the cap first, then whole link lines while they fit', () => {
    const first = '[1] https://example.com/gap\n';
    const padding = 'a'.repeat(READER_MODEL_INPUT_CHARS - first.length - 40);
    const html = `<p>${padding} <a href="https://example.com/gap">x</a> <a href="https://example.com/reply">y</a></p>`;

    const { user, links } = buildReaderRequest(post({ html }));

    expect(user.endsWith('--- links ---\n[1] https://example.com/gap')).toBe(true);
    expect(links).toEqual([{ n: 1, url: 'https://example.com/gap' }]);
  });
});

describe('buildReaderRequest — the schema', () => {
  it('passes READER_SUMMARY_SCHEMA through untouched', () => {
    expect(buildReaderRequest(post()).schema).toBe(READER_SUMMARY_SCHEMA);
  });
});
