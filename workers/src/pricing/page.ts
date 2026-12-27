/**
 * Parsing Anthropic's public pricing page, served as markdown. A port of the owner's usage
 * widget's parser. The page can change without notice, so everything is checked and a doubtful
 * page is rejected whole: keeping yesterday's table is better than storing a wrong price.
 */

/** One model's prices in USD per million tokens, keyed as `code_session_cost` reads them. */
export interface Rate {
  name: string;
  in: number;
  cw5m: number;
  cw1h: number;
  read: number;
  out: number;
}

/** Model id → prices. */
export type Rates = Record<string, Rate>;

/** Why a page was rejected. Returned, not thrown: a rejected page is an expected outcome. */
export class ParseError extends Error {
  override name = 'ParseError';
}

const HEADER = [
  'Model',
  'Base input tokens',
  '5m cache writes',
  '1h cache writes',
  'Cache hits and refreshes',
  'Output tokens',
];

const PRICE_RE = /^\$(\d+(?:\.\d+)?)\s*\/\s*MTok$/;
const FOOTNOTE_RE = /<sup>.*?<\/sup>/g;
const MIN_ROWS = 5;

function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** A model cell without footnotes, links or parentheticals such as "(retired, …)". */
function modelName(cell: string): string {
  // Links first, so a URL never confuses the parentheses.
  let name = cell.replaceAll(FOOTNOTE_RE, '').replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Innermost first: a retirement note can hold its own parentheses.
  let previous = '';
  while (previous !== name) {
    previous = name;
    name = name.replaceAll(/\([^()]*\)/g, '');
  }
  return name.trim();
}

/** "Claude Opus 5.5" → "claude-opus-5-5". */
function modelId(name: string): string {
  return name.toLowerCase().replaceAll(/[ .]/g, '-');
}

function rateFrom(name: string, cells: readonly string[]): Rate | ParseError {
  const prices: number[] = [];
  for (const cell of cells) {
    const price = cell.replaceAll(FOOTNOTE_RE, '').trim();
    const match = PRICE_RE.exec(price);
    if (match === null) return new ParseError(`malformed price for ${name}: "${price}"`);
    prices.push(Number(match[1]));
  }
  const [input = 0, cw5m = 0, cw1h = 0, read = 0, out = 0] = prices;
  // The shape every row has had: a cache read is cheaper than input, a cache write dearer, the
  // longer-lived one dearer still. A broken shape means the columns have moved.
  if (!(read < input && input < cw5m && cw5m < cw1h && input < out)) {
    return new ParseError(`ordering violated: ${name}`);
  }
  return { name: name.replace(/^Claude /, ''), in: input, cw5m, cw1h, read, out };
}

function samePrices(a: Rate, b: Rate): boolean {
  return (
    a.in === b.in && a.cw5m === b.cw5m && a.cw1h === b.cw1h && a.read === b.read && a.out === b.out
  );
}

/**
 * The model table's prices. `known` is every model id already in the history: a page missing more
 * than half of them is rejected.
 *
 * A model listed twice at different prices (tiered by prompt length, say) is left out: a
 * session's token totals can't say which price applied, and an unpriced session is visible where
 * a mispriced one is not. A model the history already prices keeps that price, like any model
 * missing from a fetch.
 */
export function parsePricingPage(markdown: string, known: ReadonlySet<string>): Rates | ParseError {
  const lines = markdown.split('\n');
  const header = lines.findIndex((line) => cellsOf(line).join('|') === HEADER.join('|'));
  if (header === -1) return new ParseError('header not found');

  const table = new Map<string, Rate>();
  const ambiguous = new Set<string>();
  let rows = 0;
  // The line after the header is the alignment row.
  for (const line of lines.slice(header + 2)) {
    if (!line.trim().startsWith('|')) break;
    const [first = '', ...prices] = cellsOf(line);
    const name = modelName(first);
    if (name === '') continue;
    if (prices.length !== HEADER.length - 1) return new ParseError(`malformed row for ${name}`);
    const rate = rateFrom(name, prices);
    if (rate instanceof ParseError) return rate;
    rows += 1;
    const id = modelId(name);
    const listed = table.get(id);
    if (listed !== undefined && !samePrices(listed, rate)) ambiguous.add(id);
    table.set(id, rate);
  }
  if (rows < MIN_ROWS) return new ParseError(`too few rows (${String(rows)})`);

  for (const id of ambiguous) table.delete(id);
  const missing = [...known].filter((id) => !table.has(id)).length;
  if (missing * 2 > known.size) {
    return new ParseError(`${String(missing)} of ${String(known.size)} known models missing`);
  }
  return Object.fromEntries(table);
}
