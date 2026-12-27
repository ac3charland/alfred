/**
 * Parses Anthropic's public pricing page (served as markdown) into per-model rates. The page's
 * format can change without notice, so every guard here rejects rather than guesses: a rejected
 * page changes nothing, and the last good table keeps pricing sessions.
 */

/** One model's published rates, USD per million tokens. */
export interface ModelRates {
  /** The page's display name, e.g. "Claude Opus 5.5". */
  name: string;
  in: number;
  cw5m: number;
  cw1h: number;
  read: number;
  out: number;
}

export type Rates = Record<string, ModelRates>;

export type ParseResult = { ok: true; rates: Rates } | { ok: false; error: string };

/** The model table's header, exactly. Any other table on the page is ignored. */
const HEADER = [
  'Model',
  'Base input tokens',
  '5m cache writes',
  '1h cache writes',
  'Cache hits and refreshes',
  'Output tokens',
];

/** Fewer rows than this and the page is not the table it used to be. */
export const MIN_ROWS = 5;

const PRICE_RE = /^\$(\d+(?:\.\d+)?) \/ MTok$/;

function cells(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return undefined;
  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

function stripFootnotes(cell: string): string {
  return cell.replaceAll(/<sup>.*?<\/sup>/g, '').trim();
}

/**
 * The model's display name: footnotes stripped, links reduced to their text, and any
 * parenthetical ("(retired, …)", "(for prompts up to …)") dropped with everything after it.
 */
export function modelName(cell: string): string {
  const text = stripFootnotes(cell).replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const paren = text.indexOf('(');
  return (paren === -1 ? text : text.slice(0, paren)).trim();
}

/** "Claude Opus 5.5" → "claude-opus-5-5", the API's model id. */
export function modelId(name: string): string {
  return name.toLowerCase().replaceAll(/[\s.]+/g, '-');
}

function price(cell: string): number | undefined {
  const match = PRICE_RE.exec(stripFootnotes(cell));
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/**
 * The page's model table as rates keyed by model id. `known` is the set of ids the price history
 * already holds: a page missing more than half of them is rejected as a broken page, not read as
 * a mass retirement. Where two rows share a model (Haiku 5.5's per-prompt-size tiers), the first —
 * the standard tier — is kept.
 */
export function parsePricingPage(markdown: string, known: ReadonlySet<string>): ParseResult {
  const lines = markdown.split('\n');
  const headerAt = lines.findIndex((line) => {
    const row = cells(line);
    return row?.join('|') === HEADER.join('|');
  });
  if (headerAt === -1) return { ok: false, error: 'model table header not found' };

  const rates: Rates = {};
  let rows = 0;
  // Skip the header and its `| :--- |` separator; the table ends at the first non-table line.
  for (const line of lines.slice(headerAt + 2)) {
    const row = cells(line);
    if (row === undefined) break;
    rows += 1;
    const [modelCell = '', ...priceCells] = row;
    const name = modelName(modelCell);
    const values = priceCells.map((cell) => price(cell));
    const [input, cw5m, cw1h, read, out] = values;
    if (
      name === '' ||
      values.length !== 5 ||
      input === undefined ||
      cw5m === undefined ||
      cw1h === undefined ||
      read === undefined ||
      out === undefined
    ) {
      return { ok: false, error: `malformed row: ${line.trim().slice(0, 120)}` };
    }
    if (!(read < input && input < cw5m && cw5m < cw1h && input < out)) {
      return { ok: false, error: `ordering violated: ${name}` };
    }
    const id = modelId(name);
    rates[id] ??= { name, in: input, cw5m, cw1h, read, out };
  }

  if (rows < MIN_ROWS) return { ok: false, error: `only ${String(rows)} rows` };
  const missing = [...known].filter((id) => !(id in rates));
  if (missing.length * 2 > known.size) {
    return {
      ok: false,
      error: `${String(missing.length)} of ${String(known.size)} known models missing`,
    };
  }
  return { ok: true, rates };
}
