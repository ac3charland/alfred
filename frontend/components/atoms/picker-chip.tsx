'use client';

import { Check } from 'lucide-react';
import * as React from 'react';

import { OptionButton } from '@/components/atoms/option-button';
import { PickerSheet, SheetOptionList, useSheetTrigger } from '@/components/atoms/picker-sheet';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/atoms/popover';
import { TOUCH_QUERY, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

/**
 * A row in a picker popover's list: a left-aligned option with an optional leading icon and a
 * trailing teal check when it's the current value — and nothing else (no fill on the selected
 * row; that teal wash belongs to the gate's `OptionRow`, a different component). Built on the
 * shared `OptionButton` list-row atom.
 */
export function PickerListItem({
  active,
  onSelect,
  children,
}: {
  active: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <OptionButton onClick={onSelect} className="text-[13px] text-card-foreground">
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      {active && <Check size={14} className="shrink-0 text-accent-teal" />}
    </OptionButton>
  );
}

/** One selectable entry. `value: null` is a clear entry ("No folder" / "No project" / "Never"). */
export interface PickerChipOption {
  value: string | null;
  label: React.ReactNode;
  /**
   * A short code set beside the name (a project key, an epic ref). Its presence, even as `''`,
   * makes the name a truncating column in a popover or submenu.
   */
  hint?: string;
}

/** An option's content as a popover or submenu row draws it. */
export function OptionLabel({ option }: { option: PickerChipOption }) {
  if (option.hint === undefined) return option.label;
  return (
    <>
      <span className="truncate">{option.label}</span>
      {option.hint !== '' && (
        <span className="shrink-0 font-mono text-xs text-muted-foreground/70">{option.hint}</span>
      )}
    </>
  );
}

interface PickerChipProperties {
  /** The chip/badge button that opens the picker — becomes the Popover trigger (`asChild`). */
  trigger: React.ReactElement;
  options: PickerChipOption[];
  /** The current value, ticked in the list. */
  value: string | null;
  /** A pick auto-saves and closes the popover. */
  onSelect: (value: string | null) => void;
  /** Extra classes for the popover, for options that need more room than the default size. */
  contentClassName?: string;
  /** On a touch device, open a bottom sheet under this heading instead of the popover. */
  sheetTitle?: string;
}

/**
 * The shared chip-plus-popover single-select primitive behind the detail/row picker chips
 * (Folder, Project, Epic, Repeat): a trigger chip opening a compact popover of
 * {@link PickerListItem} rows, the active one marked by a trailing teal check. Picking calls
 * `onSelect` and closes — the auto-save chip contract the Due / Repeat / Priority chips set.
 * Given a `sheetTitle`, a touch device gets the same list in a bottom sheet.
 */
export function PickerChip({
  trigger,
  options,
  value,
  onSelect,
  contentClassName,
  sheetTitle,
}: PickerChipProperties) {
  const [open, setOpen] = React.useState(false);
  const isTouch = useMediaQuery(TOUCH_QUERY);
  const asSheet = isTouch && sheetTitle !== undefined;
  const sheet = useSheetTrigger(asSheet);
  return (
    <>
      <Popover
        open={!asSheet && open}
        onOpenChange={(next) => {
          if (!asSheet) setOpen(next);
        }}
      >
        <PopoverTrigger asChild {...sheet.triggerProps}>
          {trigger}
        </PopoverTrigger>
        <PopoverContent className={cn('max-h-[264px] w-[186px] overflow-y-auto', contentClassName)}>
          {options.map((option) => (
            <PickerListItem
              key={option.value ?? '(none)'}
              active={option.value === value}
              onSelect={() => {
                onSelect(option.value);
                setOpen(false);
              }}
            >
              <OptionLabel option={option} />
            </PickerListItem>
          ))}
        </PopoverContent>
      </Popover>
      {sheet.sheetProps !== null && (
        <PickerSheet {...sheet.sheetProps} title={sheetTitle ?? ''}>
          <SheetOptionList
            options={options}
            value={value}
            onSelect={(next) => {
              onSelect(next);
              sheet.close();
            }}
          />
        </PickerSheet>
      )}
    </>
  );
}
