/**
 * Text as Postgres will take it. Two things a JavaScript string can hold that `text` and `jsonb`
 * refuse, failing the whole statement — and since the same input comes back on every run, failing
 * it for good.
 */

/** NUL (22P05). A JSON `"\u0000"` or a YAML `"\0"` decodes to one. */
const NUL = '\u0000';

/**
 * A lone surrogate: a high half with no low half after it, or a low half with no high half before
 * it, as an escape like `"\ud800"` decodes to. Each is replaced by U+FFFD, exactly as
 * `String.prototype.toWellFormed` would (ES2024, outside this package's `lib`).
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `value` as Postgres will store it: every NUL removed, every lone surrogate replaced. */
export function storable(value: string): string {
  return value.replaceAll(NUL, '').replaceAll(LONE_SURROGATE, '\uFFFD');
}
