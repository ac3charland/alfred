/**
 * The class strings the publications roster's cards use, kept out of the component so each
 * state is declared once and can be pinned in a unit test rather than eyeballed in JSX — the
 * same reasoning as `post-row.styles.ts`'s own placement.
 *
 * The three strings below (`PUBLICATION_CARD`, `PAUSED_CARD`, `PUBLICATION_CAPTION`) mirror
 * comms' `settings.styles.ts` exactly, by design: a settings card reads the same wherever it
 * sits. They are restated here rather than imported because this story deliberately doesn't edit
 * comms' own files (the epic caps how much of comms this story touches), so consolidating onto
 * one shared source would mean touching comms too. Promoting these strings to
 * `components/atoms/` / `lib/`, alongside comms' own `AccountDot` → `StatusDot` consolidation,
 * is the named follow-up.
 *
 * Every string is written out in full — never assembled from a colour name — because Tailwind
 * scans source text for complete utility names and an interpolated class compiles to nothing.
 */

/** A roster card: the bordered surface one publication sits on. */
export const PUBLICATION_CARD =
  'flex flex-col gap-3 rounded-xl border border-border bg-surface p-4';

/** A paused publication — still legible, visibly out of the roster's rotation. */
export const PAUSED_CARD = 'opacity-55';

/** The candidates section's small-caps label above its list. */
export const PUBLICATION_CAPTION =
  'text-xs font-medium uppercase tracking-wide text-muted-foreground/70';

/**
 * The kind chip: the provenance chip's muted pill, with room for its caret, taking the Reader's
 * green while its picker is open (Radix marks the trigger `data-state="open"`).
 */
export const KIND_CHIP =
  'inline-flex items-center gap-1 data-[state=open]:border-accent-green/60 data-[state=open]:text-accent-green';

/** The kind picker: roomier than the default, so all four options show without scrolling. */
export const KIND_PICKER = 'max-h-[360px] w-[300px]';

/** The amber line a failing feed's card shows under its sub-line. */
export const FEED_FAILURE_LINE = 'text-xs text-accent-amber';

/** The red line under the Add-a-feed field when a URL is refused. */
export const FEED_FIELD_ERROR = 'text-xs text-accent-red';
