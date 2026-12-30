import type { PickerChipOption } from '@/components/atoms/picker-chip';
import { PRIORITY_OPTIONS } from '@/lib/priority';
import type { Epic, Folder, Project } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * The option lists behind the label pickers — folder, project, epic, priority — in the one shape
 * every surface takes ({@link PickerChipOption}). The detail/row chips and the row's ⋯ menu build
 * their lists from these, so a picker opened from either place offers the same entries in the
 * same order with the same names and hints.
 *
 * Each builder takes an optional `clearLabel`: pass one ("No folder") and the list leads with
 * the `value: null` clear entry; omit it and there is none. That is the only axis on which the
 * call sites differ — Folder offers the clear only while the row is undispatched (a
 * dispatched task must keep a folder), Project and Epic always do.
 *
 * A `.tsx` because the priority labels carry their glyphs. Pure functions of their inputs, so
 * they unit-test without rendering.
 */

/** The `value: null` clear entry every list may lead with, or nothing when unlabelled. */
function clearEntry(clearLabel: string | undefined): PickerChipOption[] {
  return clearLabel === undefined ? [] : [{ value: null, label: clearLabel }];
}

/** The folder rows: the folder name alone, in the sidebar's own order. */
export function folderOptions(folders: readonly Folder[], clearLabel?: string): PickerChipOption[] {
  return [...clearEntry(clearLabel), ...folders.map((f) => ({ value: f.id, label: f.name }))];
}

/** The priority rows: the clear entry, then the levels from high to low, each with its glyph. */
export function priorityOptions(): PickerChipOption[] {
  return [
    { value: null, label: <span className="text-muted-foreground">No priority</span> },
    ...PRIORITY_OPTIONS.map((option) => ({
      value: option.value,
      label: (
        <>
          <option.icon size={12} className={cn('shrink-0', option.iconClass)} />
          {option.label}
        </>
      ),
    })),
  ];
}

/** The project rows: name, with the key as its hint — the gate's own listbox convention. */
export function projectOptions(
  projects: readonly Project[],
  clearLabel?: string,
): PickerChipOption[] {
  return [
    ...clearEntry(clearLabel),
    ...projects.map((p) => ({ value: p.id, label: p.name, hint: p.key })),
  ];
}

/**
 * The epic rows: name, with the ref as its hint — the project list's sibling. An epic with no ref
 * yet (one created before its first story numbered it) carries an empty hint, so no second
 * column is drawn.
 *
 * Pass `selectedId` and that epic is hoisted to the very top — above the clear entry — so the
 * current choice is the first thing the picker shows, not something to scroll to in a long
 * project. The rest keep their order. A `selectedId` not among `epics` (an archived hint the
 * caller filtered out) hoists nothing.
 */
export function epicOptions(
  epics: readonly Epic[],
  clearLabel?: string,
  selectedId?: string | null,
): PickerChipOption[] {
  const selected = epics.find((e) => e.id === selectedId);
  const ordered =
    selected === undefined ? epics : [selected, ...epics.filter((e) => e !== selected)];
  const rows = ordered.map((e) => ({ value: e.id, label: e.name, hint: e.ref }));
  return selected === undefined
    ? [...clearEntry(clearLabel), ...rows]
    : [...rows.slice(0, 1), ...clearEntry(clearLabel), ...rows.slice(1)];
}
