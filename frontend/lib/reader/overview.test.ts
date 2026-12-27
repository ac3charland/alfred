import type { Json } from '@/lib/database.types';
import { makeReaderOverview } from '@/lib/reader/fixtures';

import { furtherReading, isReaderOverview } from './overview';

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

const PIECE = { url: 'https://example.com/a', title: 'A piece', note: 'Why it matters.' };

/** An overview whose `further_reading` is whatever a stored row might hold. */
function holding(value: unknown) {
  return { ...makeReaderOverview(), further_reading: value } as ReturnType<
    typeof makeReaderOverview
  >;
}

describe('furtherReading', () => {
  it('returns the list a post holds', () => {
    expect(furtherReading(holding([PIECE]))).toEqual([PIECE]);
  });

  it('is empty for a post summarised before the section existed', () => {
    const { further_reading: _none, ...older } = makeReaderOverview();

    expect(furtherReading(older)).toEqual([]);
  });

  it.each([
    ['not an array', 'https://example.com'],
    ['an item that is a string', [PIECE, 'https://example.com']],
    ['an item with no url', [{ title: 'A', note: 'n' }]],
    ['a blank title', [{ ...PIECE, title: '  ' }]],
    ['a note that is not a string', [{ ...PIECE, note: 3 }]],
    ['a javascript: URL', [{ ...PIECE, url: 'javascript:alert(1)' }]],
  ])('hides the whole list when it holds %s', (_name, value) => {
    expect(furtherReading(holding(value))).toEqual([]);
  });

  it('leaves the rest of the overview usable when the list is malformed', () => {
    expect(isReaderOverview(asJson(holding('nonsense')))).toBe(true);
  });

  it('lists one URL once', () => {
    expect(furtherReading(holding([PIECE, { ...PIECE, title: 'Again' }]))).toEqual([PIECE]);
  });
});
