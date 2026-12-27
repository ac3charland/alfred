import { MONTHS, addDays, toUtcMillis } from '@/lib/date-utils';
import type { DigestPause } from '@/lib/types';

/**
 * Pure rules for pausing the morning Telegram digest. `resume_on` is the FIRST local date the
 * digest arrives again (so "Monday" reads as the day it comes back); `null` means no end date.
 * The database enforces the pause; these helpers only decide what the UI shows and offers.
 */

/** How far ahead a resume date may be. Longer than this is the deliberate no-end-date path. */
export const MAX_PAUSE_DAYS = 90;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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
 * Whether a stored pause is still in force on `today`. A row whose `resume_on` is today or
 * earlier has expired: it is left in place (the claim ignores it too) but reads as not paused.
 */
export function isDigestPaused(pause: DigestPause | null, today: string): boolean {
  if (pause === null) return false;
  return pause.resume_on === null || pause.resume_on > today;
}

/** The earliest pickable resume date: resuming today is the same as not pausing. */
export function earliestResumeOn(today: string): string {
  return addDays(today, 1);
}

/** The latest pickable resume date. */
export function latestResumeOn(today: string): string {
  return addDays(today, MAX_PAUSE_DAYS);
}

export interface DigestPausePreset {
  label: string;
  /** The short date shown beside the label. */
  hint: string;
  resumeOn: string;
}

function weekday(iso: string): number {
  return new Date(toUtcMillis(iso)).getUTCDay();
}

function monthDay(iso: string): string {
  const date = new Date(toUtcMillis(iso));
  return `${MONTHS[date.getUTCMonth()] ?? ''} ${String(date.getUTCDate())}`;
}

/**
 * The dialog's quick picks, from the browser's `today`. "Monday" is the next Monday strictly
 * after today — on a Sunday that is tomorrow, and both presets then name the same day.
 */
export function digestPausePresets(today: string): DigestPausePreset[] {
  const tomorrow = addDays(today, 1);
  const monday = addDays(today, (8 - weekday(today)) % 7 || 7);
  const week = addDays(today, 7);
  const twoWeeks = addDays(today, 14);
  return [
    {
      label: 'Tomorrow',
      hint: (WEEKDAYS[weekday(tomorrow)] ?? '').slice(0, 3),
      resumeOn: tomorrow,
    },
    { label: 'Monday', hint: monthDay(monday), resumeOn: monday },
    { label: 'In a week', hint: monthDay(week), resumeOn: week },
    { label: 'In two weeks', hint: monthDay(twoWeeks), resumeOn: twoWeeks },
  ];
}

/** `Mon, Dec 7` — the menu's status line and the toasts. */
export function formatResumeShort(iso: string): string {
  return `${(WEEKDAYS[weekday(iso)] ?? '').slice(0, 3)}, ${monthDay(iso)}`;
}

/** `Monday, December 7` — the dialog's "Next digest" line. */
export function formatResumeLong(iso: string): string {
  const date = new Date(toUtcMillis(iso));
  return `${WEEKDAYS[weekday(iso)] ?? ''}, ${FULL_MONTHS[date.getUTCMonth()] ?? ''} ${String(date.getUTCDate())}`;
}

/**
 * The route's range check, against the SERVER's UTC today: the browser's earliest (tomorrow)
 * and latest (today + 90) widened by a day each way, so a browser in another zone near midnight
 * is never refused a date its own calendar offered.
 */
export function isResumeOnAccepted(resumeOn: string, utcToday: string): boolean {
  return resumeOn >= utcToday && resumeOn <= addDays(utcToday, MAX_PAUSE_DAYS + 1);
}
