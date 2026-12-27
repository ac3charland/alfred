import type { Json } from '@/lib/database.types';
import { FURTHER_READING_FIXTURE, makeReaderOverview } from '@/lib/reader/fixtures';

import { furtherReadingOf, isReaderOverview } from './overview';

/**
 * `ReaderOverview` (a plain interface) is not structurally `Json` (see `overview.ts`'s own
 * comment), so a fixture built as one has to be cast at the test boundary the same way a row
 * read back from Postgres would arrive typed.
 */
function asJson(value: unknown): Json {
  return value as Json;
}

describe('isReaderOverview', () => {
  it('accepts a well-formed overview', () => {
    expect(isReaderOverview(asJson(makeReaderOverview()))).toBe(true);
  });

  it('accepts an empty novel_ideas array — an honest answer, not a malformed one', () => {
    expect(isReaderOverview(asJson(makeReaderOverview({ novel_ideas: [] })))).toBe(true);
  });

  it('rejects null', () => {
    expect(isReaderOverview(null)).toBe(false);
  });

  it('rejects an array', () => {
    expect(isReaderOverview(['not', 'an', 'overview'])).toBe(false);
  });

  it('rejects a scalar', () => {
    expect(isReaderOverview('a summary')).toBe(false);
  });

  it('rejects a missing key', () => {
    const { argument: _argument, ...rest } = makeReaderOverview();
    expect(isReaderOverview(asJson(rest))).toBe(false);
  });

  it('rejects a bullet list with a non-string element', () => {
    const overview = { ...makeReaderOverview(), evidence: ['fine', 42] };
    expect(isReaderOverview(asJson(overview))).toBe(false);
  });

  it('rejects a string where a paragraph field is required to be one but is a number', () => {
    const overview = { ...makeReaderOverview(), who_should_read: 7 };
    expect(isReaderOverview(asJson(overview))).toBe(false);
  });
});

describe('isReaderOverview — further_reading is optional', () => {
  it('accepts an overview with or without it', () => {
    expect(isReaderOverview(asJson(makeReaderOverview()))).toBe(true);
    expect(
      isReaderOverview(asJson(makeReaderOverview({ further_reading: FURTHER_READING_FIXTURE }))),
    ).toBe(true);
  });
});

describe('furtherReadingOf', () => {
  it('is the list when every item is well formed', () => {
    expect(
      furtherReadingOf(makeReaderOverview({ further_reading: FURTHER_READING_FIXTURE })),
    ).toEqual(FURTHER_READING_FIXTURE);
  });

  it('is empty for a v1 overview with no list', () => {
    expect(furtherReadingOf(makeReaderOverview())).toEqual([]);
  });

  it.each([
    ['not an array', 'a list'],
    ['an item with a non-web URL', [{ url: 'javascript:alert(1)', title: 't', note: 'n' }]],
    ['an item with an unparseable URL', [{ url: 'not a url', title: 't', note: 'n' }]],
    ['an item with a blank title', [{ url: 'https://example.com', title: '  ', note: 'n' }]],
    ['an item missing its note', [{ url: 'https://example.com', title: 't' }]],
    ['a null item', [null]],
  ])('is empty when the list is malformed: %s', (_label, list) => {
    const overview = { ...makeReaderOverview(), further_reading: list } as unknown as ReturnType<
      typeof makeReaderOverview
    >;
    expect(furtherReadingOf(overview)).toEqual([]);
  });
});
