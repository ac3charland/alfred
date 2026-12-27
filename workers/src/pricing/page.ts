/**
 * Anthropic's pricing page, as markdown, into per-model rates — a port of the parser in the
 * owner's menu-bar usage widget. The page's format can change without notice, so anything
 * unexpected rejects the whole page: a kept table that is a day old beats a wrong one.
 */

/** USD per million tokens. `cw5m` / `cw1h` are cache writes, `read` a cache hit. */
export interface ModelRates {
  name: string;
  in: number;
  cw5m: number;
  cw1h: number;
  read: number;
  out: number;
}

export type Rates = Record<string, ModelRates>;

export type ParsedPage =
  /** `tiered` names the models the page prices by prompt size, which `rates` leaves out. */
  { rates: Rates; tiered: string[] } | { error: string };

const HEADER = [
  'Model',
  'Base input tokens',
  '5m cache writes',
  '1h cache writes',
  'Cache hits and refreshes',
  'Output tokens',
];

const MIN_ROWS = 5;

function cells(line: string): string[] {
  return line
    .trim()
    .replaceAll(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

const stripFootnotes = (cell: string): string => cell.replaceAll(/<sup>[^<]*<\/sup>/g, '').trim();

/** "Claude Opus 4.1 ([retired, …](url))" → "Claude Opus 4.1". */
function modelName(cell: string): string {
  let name = stripFootnotes(cell).replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Parentheticals nest ("(retired, except on … (Google managed))"), so strip from the inside.
  for (let previous = ''; previous !== name; ) {
    previous = name;
    name = name.replaceAll(/\s*\([^()]*\)/g, '');
  }
  return name.trim();
}

const modelId = (name: string): string => name.toLowerCase().replaceAll(/[\s.]+/g, '-');

function price(cell: string): number | undefined {
  const match = /^\$(\d+(?:\.\d+)?) \/ MTok$/.exec(stripFootnotes(cell));
  return match === null ? undefined : Number(match[1]);
}

/** One table row, or why it can't be trusted. */
function parseRow(row: string[]): { id: string; rates: ModelRates } | { error: string } {
  const name = modelName(row[0] ?? '');
  const [input, cw5m, cw1h, read, out] = [1, 2, 3, 4, 5].map((index) => price(row[index] ?? ''));
  if (
    name === '' ||
    input === undefined ||
    cw5m === undefined ||
    cw1h === undefined ||
    read === undefined ||
    out === undefined
  ) {
    return { error: `malformed price: ${name}` };
  }
  if (!(read < input && input < cw5m && cw5m < cw1h && input < out)) {
    return { error: `ordering violated: ${name}` };
  }
  return {
    id: modelId(name),
    rates: { name: name.replace(/^Claude /, ''), in: input, cw5m, cw1h, read, out },
  };
}

/**
 * Parse the model table. `known` is the ids already priced: a page that lost more than half of
 * them is a different table, not a price change. Two rows that name one model at different
 * rates (tiers by prompt size) can't be applied to a session's summed usage, so that model is
 * left out rather than priced at either.
 */
export function parsePricingPage(markdown: string, known: ReadonlySet<string>): ParsedPage {
  const lines = markdown.split('\n');
  const header = lines.findIndex(
    (line) => line.trim().startsWith('|') && cells(line).join('|') === HEADER.join('|'),
  );
  if (header === -1) return { error: 'header not found' };

  const rows: Rates = {};
  const tiered = new Set<string>();
  let count = 0;
  // Skip the header and its separator; the table ends at the first line that isn't a row.
  for (const line of lines.slice(header + 2)) {
    if (!line.trim().startsWith('|')) break;
    const row = parseRow(cells(line));
    if ('error' in row) return row;
    const earlier = rows[row.id];
    if (earlier !== undefined && JSON.stringify(earlier) !== JSON.stringify(row.rates)) {
      tiered.add(row.id);
    }
    rows[row.id] = row.rates;
    count += 1;
  }

  if (count < MIN_ROWS) return { error: `too few rows: ${String(count)}` };
  const missing = [...known].filter((id) => rows[id] === undefined).length;
  if (missing * 2 > known.size) {
    return { error: `known models missing: ${String(missing)} of ${String(known.size)}` };
  }
  const rates = Object.fromEntries(Object.entries(rows).filter(([id]) => !tiered.has(id)));
  return { rates, tiered: [...tiered] };
}
