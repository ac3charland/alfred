import { READER_MAX_LINK_CANDIDATES } from './links';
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

/** The post text between its marker and the links block. */
function postText(user: string): string {
  const marker = '--- post text ---\n';
  return user.slice(user.indexOf(marker) + marker.length, user.indexOf('\n\n--- links ---\n'));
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

describe('buildReaderRequest — the further-reading instructions', () => {
  const lower = buildReaderRequest(post()).system.toLowerCase();

  it('states both inclusion tests', () => {
    expect(lower).toContain('argument rests on it or engages it at length');
    expect(lower).toContain('builds on, rebuts, or quotes substantially');
    expect(lower).toContain('link roundup and that item looks genuinely worth reading in full');
  });

  it('says a roundup is picked from, never taken wholesale', () => {
    expect(lower).toContain('pick the few items with real substance, not the list');
    expect(lower).not.toMatch(/every (link|item) in a roundup/);
    expect(lower).not.toContain('include every');
    expect(lower).not.toContain('all of the links');
  });

  it('lists the exclusions', () => {
    for (const excluded of [
      'passing citations',
      'single fact or number',
      'definitions and reference pages',
      'homepages and product pages',
      "the author's own earlier posts",
      'sponsors and ads',
      'author profile',
      'the post itself',
    ]) {
      expect(lower).toContain(excluded);
    }
  });

  it('calls an empty list the common answer, and the only answer when the links block says none', () => {
    expect(lower).toContain('an empty list is the common, correct answer');
    expect(lower).toContain('when the links block says "none", further_reading is empty');
  });

  it('asks for link numbers, a title for the piece and a short note, never a url', () => {
    expect(lower).toContain('refer to a link only by its number; never write a url');
    expect(lower).toContain('title names the linked piece itself, not the anchor text');
    expect(lower).toContain('note, at most about 20 words');
    expect(lower).toContain('up to 10');
  });
});

describe('buildReaderRequest — the links block', () => {
  const html =
    '<p>The <a href="https://example.com/paper">paper</a> found it; see ' +
    '<a href="https://example.com/reply">this reply</a> and the <a href="https://example.com/paper">paper</a> again.</p>' +
    '<a href="https://example.com/p/self">Read online</a>';

  it('reads the text from the HTML with inline markers, and lists each number with its URL', () => {
    const request = buildReaderRequest(
      post({ html, canonicalUrl: 'https://example.com/p/self', text: 'stored text' }),
    );

    expect(request.user).toContain(
      '--- post text ---\nThe paper [1] found it; see this reply [2] and the paper [1] again.',
    );
    expect(request.user).not.toContain('stored text');
    expect(
      request.user.endsWith(
        '--- links ---\n[1] https://example.com/paper\n[2] https://example.com/reply',
      ),
    ).toBe(true);
    expect(request.links).toEqual([
      { n: 1, url: 'https://example.com/paper' },
      { n: 2, url: 'https://example.com/reply' },
    ]);
  });

  it('says "none" and reads the stored text for a post with no HTML', () => {
    const request = buildReaderRequest(post());

    expect(request.user).toContain('--- post text ---\nPrices fell twelve-fold.');
    expect(request.user.endsWith('--- links ---\nnone')).toBe(true);
    expect(request.links).toEqual([]);
  });

  it('says "none" for HTML whose links are all chrome', () => {
    const request = buildReaderRequest(
      post({ html: '<p>Body.</p><a href="https://substack.com/@someone">Someone</a>' }),
    );

    expect(request.user.endsWith('--- links ---\nnone')).toBe(true);
  });

  it('gives the text the cap first, and the links block whole lines in what is left', () => {
    const anchors = Array.from(
      { length: READER_MAX_LINK_CANDIDATES },
      (_, index) => `<a href="https://example.com/${String(index + 1)}">l</a>`,
    ).join('');
    // The marked text is the filler, then "l [1]" … "l [150]" separated by spaces.
    const filler = 'a'.repeat(READER_MODEL_INPUT_CHARS - 2000);
    const request = buildReaderRequest(post({ html: `<p>${filler}</p>${anchors}` }));

    const marker = '--- post text ---\n';
    const start = request.user.indexOf(marker) + marker.length;
    const end = request.user.indexOf('\n\n--- links ---\n');
    const text = request.user.slice(start, end);
    const block = request.user.slice(end + '\n\n--- links ---\n'.length);

    expect(text.startsWith(filler)).toBe(true);
    expect(text.length + block.length).toBeLessThanOrEqual(READER_MODEL_INPUT_CHARS);
    expect(request.links.length).toBeGreaterThan(0);
    expect(request.links.length).toBeLessThan(READER_MAX_LINK_CANDIDATES);
    expect(block.split('\n')).toHaveLength(request.links.length);
    expect(block.split('\n').at(-1)).toBe(
      `[${String(request.links.length)}] https://example.com/${String(request.links.length)}`,
    );
  });

  it('lists nothing when the text alone fills the cap', () => {
    const html = `<p>${'a'.repeat(READER_MODEL_INPUT_CHARS + 10)}</p><a href="https://example.com/x">x</a>`;
    const request = buildReaderRequest(post({ html }));

    expect(request.user.endsWith('--- links ---\nnone')).toBe(true);
    expect(request.links).toEqual([]);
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

    expect(postText(user)).toHaveLength(READER_MODEL_INPUT_CHARS);
  });

  it('truncates on a code-point boundary, never mid-surrogate-pair', () => {
    // An astral character is two code units, so a pair straddles the cap exactly.
    const body = `${'a'.repeat(READER_MODEL_INPUT_CHARS - 1)}😀tail`;

    const { user } = buildReaderRequest(post({ text: body }));

    const sent = postText(user);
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
