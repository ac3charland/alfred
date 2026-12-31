'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import * as React from 'react';

import { IconButton } from '@/components/atoms/icon-button';
import { monthGridDays, parseDueDate, todayISODate } from '@/lib/date-utils';
import { cn } from '@/lib/utils';

interface CalendarProperties {
  /** The currently-selected date (`YYYY-MM-DD`), or null when none is set. */
  selected: string | null;
  /** Apply a picked date. */
  onSelect: (iso: string) => void;
  /**
   * Clear the date entirely (the footer's "Clear"). Without it there is no Clear / Today footer —
   * for a picker where neither is a valid answer.
   */
  onClear?: (() => void) | undefined;
  /** The earliest pickable day (`YYYY-MM-DD`); earlier days are disabled. */
  min?: string | undefined;
  /** The latest pickable day (`YYYY-MM-DD`); later days are disabled. */
  max?: string | undefined;
  /** Take the container's full width (a bottom sheet) rather than a popover's own. */
  fill?: boolean | undefined;
  /** Extra controls rendered between the grid and the footer (the due-date picker's time row). */
  children?: React.ReactNode;
}

const DAY_HEADERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

/**
 * Full month name + day for a day cell's accessible label (e.g. `July 2, 2025`).
 * Long-form so screen-reader users hear an unambiguous date, not a bare number.
 */
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * The due-date picker's month-grid calendar (the design's "Due → calendar" popover). A header
 * with prev/next month navigation, a 7-column Sunday-first grid built by the pure
 * {@link monthGridDays}, and a Clear / Today footer (only when `onClear` is given). The selected
 * day reads filled-blue, today reads tinted-blue, in-month days are bright and spill days dim;
 * days outside `min` / `max` are disabled and drawn in the spill colour.
 *
 * Stateless about persistence: it reports picks via `onSelect` / `onClear` and lets the caller
 * auto-save. Only the *visible* month is local state, seeded from the selection (or today).
 */
export function Calendar({
  selected,
  onSelect,
  onClear,
  min,
  max,
  fill = false,
  children,
}: CalendarProperties) {
  const today = todayISODate();
  // The month in view — seeded from the selection so opening a dated chip lands on its month.
  const [view, setView] = React.useState(() => {
    const anchor = parseDueDate(selected ?? today);
    return { year: anchor.getFullYear(), month: anchor.getMonth() };
  });

  const cells = React.useMemo(() => monthGridDays(view.year, view.month), [view]);

  const step = (delta: number) => {
    setView((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  return (
    <div
      className={cn(
        'p-2',
        fill ? 'w-full touch:w-full' : 'w-64 touch:w-[21.5rem] touch:max-w-full',
      )}
    >
      {/* Header: month + year, with prev/next navigation. */}
      <div className="flex items-center justify-between px-1 pb-2">
        <IconButton
          size="sm"
          className="touch:size-11"
          aria-label="Previous month"
          onClick={() => {
            step(-1);
          }}
        >
          <ChevronLeft size={16} />
        </IconButton>
        <span className="text-sm font-medium text-foreground">
          {`${FULL_MONTHS[view.month] ?? ''} ${String(view.year)}`}
        </span>
        <IconButton
          size="sm"
          className="touch:size-11"
          aria-label="Next month"
          onClick={() => {
            step(1);
          }}
        >
          <ChevronRight size={16} />
        </IconButton>
      </div>

      {/* Weekday headers. */}
      <div className="grid grid-cols-7 gap-0.5 px-1 pb-1">
        {DAY_HEADERS.map((label, index) => (
          <span
            key={index}
            aria-hidden="true"
            className="flex h-6 items-center justify-center text-[11px] font-medium touch:text-xs text-[#5A677C]"
          >
            {label}
          </span>
        ))}
      </div>

      {/* Day grid. */}
      <div className="grid grid-cols-7 gap-0.5 px-1">
        {cells.map((cell) => {
          const isToday = cell.iso === today;
          const isSelected = cell.iso === selected;
          const outOfRange =
            (min !== undefined && cell.iso < min) || (max !== undefined && cell.iso > max);
          return (
            <button
              key={cell.iso}
              type="button"
              disabled={outOfRange}
              aria-label={`${FULL_MONTHS[parseDueDate(cell.iso).getMonth()] ?? ''} ${String(cell.day)}, ${cell.iso.slice(0, 4)}`}
              aria-pressed={isSelected}
              onClick={() => {
                onSelect(cell.iso);
              }}
              className={cn(
                'flex h-8 items-center justify-center rounded-md text-[13px] transition-colors motion-reduce:transition-none touch:h-11',
                outOfRange ? 'cursor-not-allowed' : 'hover:bg-white/[0.07]',
                isSelected
                  ? 'bg-accent-blue font-semibold text-background'
                  : outOfRange
                    ? 'text-[#46526c]'
                    : isToday
                      ? 'bg-[rgba(96,165,250,0.28)] font-semibold text-white'
                      : cell.inMonth
                        ? 'text-[#cdd6e4]'
                        : 'text-[#46526c]',
              )}
            >
              {cell.day}
            </button>
          );
        })}
      </div>

      {children}

      {/* Footer: Clear (left) · Today (right) — only where clearing is an answer. */}
      {onClear === undefined ? null : (
        <div className="mt-2 flex items-center justify-between px-1">
          <button
            type="button"
            onClick={onClear}
            className="rounded px-2 py-1 text-xs font-medium text-accent-blue hover:bg-white/[0.06] touch:min-h-11 touch:px-3"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => {
              onSelect(today);
            }}
            className="rounded px-2 py-1 text-xs font-medium text-accent-blue hover:bg-white/[0.06] touch:min-h-11 touch:px-3"
          >
            Today
          </button>
        </div>
      )}
    </div>
  );
}
