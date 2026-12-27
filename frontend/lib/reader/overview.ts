import type { Json } from '@/lib/database.types';
import type { ReaderFurtherReading, ReaderOverview } from '@/lib/types';

import { isWebUrl } from './web-url';

/**
 * The type guard over `reader_posts.overview`'s jsonb — the generated row type is `Json | null`,
 * since Postgres's jsonb column carries no type-level shape, so this is the one place the app
 * trusts a row's `overview` to actually be a {@link ReaderOverview}. A `done` post whose overview
 * fails the guard (a hand-edited row, a future schema change the model wasn't told about) still
 * renders its gist — the Overview verb is simply absent rather than a crash.
 */

function isStringArray(value: Json | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * `ReaderOverview` is a plain interface with no index signature, so it is not structurally
 * assignable to `Json` — TS2677 ("a type predicate's type must be assignable to its parameter's
 * type") on a bare `value is ReaderOverview`. Intersecting in an index signature makes the
 * predicate type itself Json-compatible without touching the shared `ReaderOverview` declaration
 * in `lib/types.ts`; every caller still narrows to (and can treat the result as) a plain
 * `ReaderOverview`, since this type is a structural subtype of it.
 */
type JsonReaderOverview = ReaderOverview & Record<string, Json | undefined>;

export function isReaderOverview(value: Json | null): value is JsonReaderOverview {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { novel_ideas, evidence, argument, who_should_read } = value;
  return (
    isStringArray(novel_ideas) &&
    isStringArray(evidence) &&
    typeof argument === 'string' &&
    typeof who_should_read === 'string'
  );
}

/**
 * A bullet worth showing, in either Novel ideas or Evidence: an empty or whitespace-only one is no
 * bullet, and the wiki send route refuses a blank string — kept in, it would fail every send that
 * Select all fed.
 */
export function isBullet(bullet: string): boolean {
  return bullet.trim() !== '';
}

function isFurtherReadingItem(
  value: unknown,
): value is ReaderFurtherReading & Record<string, Json | undefined> {
  if (typeof value !== 'object' || value === null) return false;
  const { url, title, note } = value as Record<string, unknown>;
  return (
    typeof url === 'string' &&
    isWebUrl(url) &&
    typeof title === 'string' &&
    typeof note === 'string'
  );
}

/**
 * The overview's Further reading list, or nothing. It is not part of {@link isReaderOverview}: a
 * missing list (a post summarised before there was one) or a malformed one hides its own section
 * and leaves the rest of the overview rendering. Only `http(s)` URLs pass, because each is drawn as
 * a link.
 */
export function furtherReadingOf(overview: Json | ReaderOverview | null): ReaderFurtherReading[] {
  if (typeof overview !== 'object' || overview === null || Array.isArray(overview)) return [];
  const list: unknown = overview.further_reading;
  return Array.isArray(list) && list.every((item) => isFurtherReadingItem(item)) ? list : [];
}
