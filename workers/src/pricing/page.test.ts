import { readFileSync } from 'node:fs';
import path from 'node:path';

import { modelId, modelName, parsePricingPage } from './page';

/** The live page as fetched on 2026-12-27, verbatim. */
const PAGE = readFileSync(path.join(__dirname, '__fixtures__', 'pricing-2026-12-27.md'), 'utf8');

const OPUS_55_ROW =
  '| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |';

function mutated(from: string, to: string): string {
  expect(PAGE).toContain(from);
  return PAGE.replace(from, to);
}

describe('modelName / modelId', () => {
  it.each([
    ['Claude Opus 5.5', 'Claude Opus 5.5', 'claude-opus-5-5'],
    [
      'Claude Opus 4.1 ([retired, except on Claude Models on Google Cloud (Google managed) and Bedrock](https://example.test/x))',
      'Claude Opus 4.1',
      'claude-opus-4-1',
    ],
    ['Claude Haiku 5.5 (for prompts up to 100,000 tokens)', 'Claude Haiku 5.5', 'claude-haiku-5-5'],
    ['[Claude Sonnet 5](https://example.test/s)<sup>3</sup>', 'Claude Sonnet 5', 'claude-sonnet-5'],
  ])('cleans %s', (cell, name, id) => {
    expect(modelName(cell)).toBe(name);
    expect(modelId(modelName(cell))).toBe(id);
  });
});

describe('parsePricingPage', () => {
  it('parses the fixture page to its 23 models, at the rates the page shows', () => {
    const result = parsePricingPage(PAGE, new Set());
    if (!result.ok) throw new Error(result.error);
    expect(Object.keys(result.rates)).toHaveLength(23);
    expect(result.rates['claude-opus-5-5']).toEqual({
      name: 'Claude Opus 5.5',
      in: 4,
      cw5m: 5,
      cw1h: 8,
      read: 0.2,
      out: 20,
    });
    expect(result.rates['claude-sonnet-5']).toEqual({
      name: 'Claude Sonnet 5',
      in: 2,
      cw5m: 2.5,
      cw1h: 4,
      read: 0.2,
      out: 10,
    });
    expect(result.rates['claude-opus-4-1']?.out).toBe(75);
    expect(result.rates['claude-haiku-4-5']?.in).toBe(1);
  });

  it('keeps the first (standard) tier where two rows share a model', () => {
    const result = parsePricingPage(PAGE, new Set());
    expect(result.ok && result.rates['claude-haiku-5-5']).toMatchObject({ in: 0.1, out: 0.5 });
  });

  it('accepts a page that still has most known models', () => {
    expect(parsePricingPage(PAGE, new Set(['claude-opus-5-5', 'claude-gone-1'])).ok).toBe(true);
  });

  it.each([
    [
      'a missing header',
      mutated('| Cache hits and refreshes | Output tokens |', '| Cache hits | Output tokens |'),
      'model table header not found',
    ],
    [
      'a malformed price cell',
      mutated(OPUS_55_ROW, OPUS_55_ROW.replace('$4 / MTok', '$4 per MTok')),
      'malformed row: | Claude Opus 5.5',
    ],
    [
      'an ordering violation',
      mutated(OPUS_55_ROW, OPUS_55_ROW.replace('$0.20 / MTok', '$9 / MTok')),
      'ordering violated: Claude Opus 5.5',
    ],
    [
      'fewer than 5 rows',
      PAGE.split('\n')
        .filter((line, index, all) => {
          const header = all.findIndex((l) => l.startsWith('| Model | Base input'));
          return !(line.startsWith('| Claude') && index > header + 5 && index < header + 40);
        })
        .join('\n'),
      'only 4 rows',
    ],
  ])('rejects %s', (_label, page, error) => {
    const result = parsePricingPage(page, new Set());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(error);
  });

  it('rejects a page missing more than half the known models', () => {
    const known = new Set(Array.from({ length: 24 }, (_, index) => `claude-gone-${String(index)}`));
    known.add('claude-opus-5-5');
    const result = parsePricingPage(PAGE, known);
    expect(result).toEqual({ ok: false, error: '24 of 25 known models missing' });
  });
});
