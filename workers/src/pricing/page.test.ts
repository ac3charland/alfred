import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ParseError, parsePricingPage } from './page';
import type { Rates } from './page';

/**
 * The model table of the live pricing page as of 2026-09-24, footnote markers, links and
 * "retired" parentheticals included (ported from the owner's usage widget). Public data.
 */
const PAGE = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-2026-09-24.md'), 'utf8');

function rates(markdown: string, known: string[] = []): Rates {
  const parsed = parsePricingPage(markdown, new Set(known));
  if (parsed instanceof ParseError) throw parsed;
  return parsed;
}

function rejection(markdown: string, known: string[] = []): string {
  const parsed = parsePricingPage(markdown, new Set(known));
  if (!(parsed instanceof ParseError)) throw new Error('the page was accepted');
  return parsed.message;
}

/** The page with one substitution, which must really have matched. */
function mutated(search: RegExp, replacement: string): string {
  const out = PAGE.replace(search, replacement);
  if (out === PAGE) throw new Error(`nothing matched ${String(search)}`);
  return out;
}

/** Append rows to the model table, just after its last one. */
function withRows(...rows: string[]): string {
  // A replacer function: a price's `$2` in a replacement string would read as a group.
  return PAGE.replace(/\| Claude Haiku 3\.5 .*\n/, (last) => `${last}${rows.join('\n')}\n`);
}

/** The page's numbers, by hand: input, 5m write, 1h write, cache read, output. */
const ON_THE_PAGE: Record<string, [number, number, number, number, number]> = {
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
  it('reads all 18 models and their five rates', () => {
    const table = rates(PAGE);

    const read = Object.fromEntries(
      Object.entries(table).map(([id, rate]) => [
        id,
        [rate.in, rate.cw5m, rate.cw1h, rate.read, rate.out],
      ]),
    );
    expect(read).toEqual(ON_THE_PAGE);
    expect(table['claude-opus-5-5']?.name).toBe('Opus 5.5');
  });

  it('strips footnote markers, links and parentheticals, nested ones too', () => {
    const table = rates(
      withRows(
        '| Claude Opus 9 ([retired, except on Cloud (managed)](https://example.com/a)) | $2 / MTok<sup>4</sup> | $3 / MTok | $4 / MTok | $1 / MTok | $5 / MTok |',
      ),
    );

    expect(table['claude-mythos-5-1']?.read).toBe(0.25);
    expect(table['claude-opus-4-1']?.in).toBe(15);
    expect(table['claude-sonnet-5']?.out).toBe(10);
    expect(table['claude-opus-9']).toMatchObject({ name: 'Opus 9', in: 2 });
  });

  // A length-tiered model is listed once per tier, and token totals can't say which applied.
  it('leaves out a model listed at two different prices, rather than guess one', () => {
    const table = rates(
      withRows(
        '| Claude Haiku 5.5 (for prompts up to 100,000 tokens) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |',
        '| Claude Haiku 5.5 (for prompts over 100,000 tokens) | $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |',
      ),
    );

    expect(table['claude-haiku-5-5']).toBeUndefined();
    expect(Object.keys(table)).toHaveLength(18);
  });

  it('keeps a model listed twice at the same price', () => {
    const row = '| Claude Opus 9 | $2 / MTok | $3 / MTok | $4 / MTok | $1 / MTok | $5 / MTok |';

    expect(rates(withRows(row, row))['claude-opus-9']?.in).toBe(2);
  });

  it.each([
    ['a changed header', mutated(/Cache hits and refreshes/, 'Cache reads'), 'header not found'],
    [
      'a price that is not a price',
      mutated(/(\| Claude Opus 5 +\| )\$5 \/ MTok/, '$1five bucks'),
      'malformed price for Claude Opus 5: "five bucks"',
    ],
    [
      'a price in another unit',
      mutated(/(\| Claude Opus 5 +\| )\$5 \/ MTok/, '$1$5 / KTok'),
      'malformed price for Claude Opus 5: "$5 / KTok"',
    ],
    [
      'a row missing a column',
      mutated(/(\| Claude Opus 5 +\|) \$5 \/ MTok +\|/, '$1'),
      'malformed row for Claude Opus 5',
    ],
    [
      'a cache read priced above input',
      mutated(/(\| Claude Opus 5 .*)\$0\.50 \/ MTok/, '$1$$6 / MTok'),
      'ordering violated: Claude Opus 5',
    ],
    [
      'a 1-hour write no dearer than a 5-minute one',
      mutated(/(\| Claude Opus 5 .*)\$10 \/ MTok/, '$1$$6.25 / MTok'),
      'ordering violated: Claude Opus 5',
    ],
    [
      'output no dearer than input',
      mutated(/(\| Claude Opus 5 .*)\$25 \/ MTok/, '$1$$5 / MTok'),
      'ordering violated: Claude Opus 5',
    ],
    [
      'fewer than 5 rows',
      PAGE.split('\n')
        .filter((line) => !/Claude (?!Fable)/.test(line) || line.startsWith('*'))
        .join('\n'),
      'too few rows (2)',
    ],
  ])('rejects %s', (_label, markdown, reason) => {
    expect(rejection(markdown)).toBe(reason);
  });

  it('rejects a table missing more than half the known models, and tolerates exactly half', () => {
    const known = ['claude-opus-5', 'claude-zeta-1', 'claude-zeta-2', 'claude-zeta-3'];

    expect(rejection(PAGE, known)).toBe('3 of 4 known models missing');
    expect(Object.keys(rates(PAGE, ['claude-opus-5', 'claude-zeta-1']))).toHaveLength(18);
  });
});
