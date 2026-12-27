import { readFileSync } from 'node:fs';
import path from 'node:path';

import { type ParsedPage, type Rates, parsePricingPage } from './page';

const fixture = (name: string): string =>
  readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8');

/** The live table of 2026-09-24, ported from the owner's usage widget. */
const PAGE = fixture('pricing-2026-09-24.md');
/** A later table, where one model has two rows priced by prompt size. */
const TIERED = fixture('pricing-tiered.md');

function parsed(markdown: string, known: string[] = []): Extract<ParsedPage, { rates: Rates }> {
  const result = parsePricingPage(markdown, new Set(known));
  if ('error' in result) throw new Error(result.error);
  return result;
}

function error(markdown: string, known: string[] = []): string | undefined {
  const result = parsePricingPage(markdown, new Set(known));
  return 'error' in result ? result.error : undefined;
}

/** `id → in, 5m write, 1h write, cache read, out`, as the page prints them. */
const EXPECTED: Record<string, [number, number, number, number, number]> = {
  'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-mythos-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-fable-5': [10, 12.5, 20, 1, 50],
  'claude-mythos-5': [10, 12.5, 20, 1, 50],
  'claude-opus-5-5': [4, 5, 8, 0.2, 20],
  'claude-opus-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-7': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-6': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-1': [15, 18.75, 30, 1.5, 75],
  'claude-opus-4': [15, 18.75, 30, 1.5, 75],
  'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
  'claude-sonnet-4-6': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4-5': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4': [3, 3.75, 6, 0.3, 15],
  'claude-haiku-4-5': [1, 1.25, 2, 0.1, 5],
  'claude-haiku-3-5': [0.8, 1, 1.6, 0.08, 4],
};

describe('parsePricingPage', () => {
  it('reads all 18 models at the page’s rates, footnotes and links stripped', () => {
    const { rates, tiered } = parsed(PAGE);

    const tuples = Object.fromEntries(
      Object.entries(rates).map(([id, r]) => [id, [r.in, r.cw5m, r.cw1h, r.read, r.out]]),
    );
    expect(tuples).toStrictEqual(EXPECTED);
    expect(rates['claude-opus-5-5']?.name).toBe('Opus 5.5');
    expect(rates['claude-mythos-5-1']?.name).toBe('Mythos 5.1');
    expect(tiered).toEqual([]);
  });

  it('leaves a model priced by prompt size unpriced, never picking a tier', () => {
    const { rates, tiered } = parsed(TIERED);

    expect(tiered).toEqual(['claude-haiku-5-5']);
    expect(rates).not.toHaveProperty('claude-haiku-5-5');
    expect(rates['claude-haiku-4-5']?.in).toBe(1);
    // A nested parenthetical inside a link leaves no trace in the name.
    expect(rates['claude-opus-4-1']?.name).toBe('Opus 4.1');
    expect(Object.keys(rates)).toHaveLength(22);
  });

  it.each([
    [
      'a changed header',
      PAGE.replace('Cache hits and refreshes |', 'Cache reads              |'),
      'header not found',
    ],
    [
      'a price that is not a price',
      PAGE.replace('| $5 / MTok             | $6.25', '| 5 dollars             | $6.25'),
      'malformed price: Claude Opus 5',
    ],
    [
      'a cache read above input',
      PAGE.replace('$0.50 / MTok             |', '$6 / MTok                |'),
      'ordering violated: Claude Opus 5',
    ],
    ['fewer than 5 rows', PAGE.split('\n').slice(0, 10).join('\n'), 'too few rows: 4'],
  ])('rejects %s', (_label, markdown, reason) => {
    expect(markdown).not.toBe(PAGE);
    expect(error(markdown)).toBe(reason);
  });

  it('rejects a page missing more than half the models already known, tolerating half', () => {
    const known = ['claude-opus-5', 'claude-zeta-1', 'claude-zeta-2', 'claude-zeta-3'];

    expect(error(PAGE, known)).toBe('known models missing: 3 of 4');
    expect(error(PAGE, known.slice(0, 2))).toBeUndefined();
  });
});
