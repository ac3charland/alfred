'use client';

import { Check } from 'lucide-react';
import { Slot } from 'radix-ui';
import * as React from 'react';

import { BottomSheetDialog, DialogCloseButton } from '@/components/atoms/dialog';
import { OptionButton } from '@/components/atoms/option-button';
import type { PickerChipOption } from '@/components/atoms/picker-chip';

/**
 * Stop a press or key from reaching the React ancestors of whatever opened the sheet. Events
 * bubble through portals by React tree, not DOM tree, so without this a 250ms hold on the
 * sheet's title would lift the task row behind it, and Space would start a keyboard drag.
 */
const stop = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

interface PickerSheetProperties {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The heading, which is also the dialog's accessible name. */
  title: string;
  /** Where focus goes once the sheet has closed. */
  onCloseAutoFocus?: ((event: Event) => void) | undefined;
  children: React.ReactNode;
}

/**
 * A picker as a bottom sheet: a title and a 44px × that stay put over a body that scrolls, no
 * taller than 60% of the screen, so the row it was opened from stays in view behind it.
 */
export function PickerSheet({
  open,
  onOpenChange,
  title,
  onCloseAutoFocus,
  children,
}: PickerSheetProperties) {
  return (
    // `contents`: the wrapper only intercepts events; it takes no part in the row's layout.
    <div
      role="presentation"
      className="contents"
      onMouseDown={stop}
      onTouchStart={stop}
      onKeyDown={stop}
    >
      <BottomSheetDialog
        open={open}
        onOpenChange={onOpenChange}
        label={title}
        {...(onCloseAutoFocus !== undefined && { onCloseAutoFocus })}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border py-1 pl-4 pr-2">
          {/* The dialog is already named by its hidden title; this is the drawn copy. */}
          <span aria-hidden="true" className="text-base font-semibold text-foreground">
            {title}
          </span>
          <DialogCloseButton />
        </div>
        <div className="flex max-h-[60dvh] min-h-0 flex-col overflow-y-auto overscroll-contain py-1">
          {children}
        </div>
      </BottomSheetDialog>
    </div>
  );
}

interface SheetOptionListProperties {
  options: readonly PickerChipOption[];
  /** The ticked value. `null` ticks the clear entry; `undefined` ticks nothing. */
  value: string | null | undefined;
  onSelect: (value: string | null) => void;
  /** Draw a divider after this option index (0-based). */
  separatorAfter?: number | undefined;
}

/**
 * The sheet's option rows: thumb-sized, the name wrapping to two lines, its hint and the tick on
 * the right.
 */
export function SheetOptionList({
  options,
  value,
  onSelect,
  separatorAfter,
}: SheetOptionListProperties) {
  return options.map((option, index) => {
    const ticked = option.value === value;
    return (
      <React.Fragment key={option.value ?? '(none)'}>
        <OptionButton
          aria-current={ticked ? 'true' : undefined}
          onClick={() => {
            onSelect(option.value);
          }}
          className="min-h-11 shrink-0 gap-3 rounded-none px-4 text-[15px] text-card-foreground"
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {typeof option.label === 'string' ? (
              <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
            ) : (
              option.label
            )}
          </span>
          {option.hint !== undefined && option.hint !== '' && (
            <span className="shrink-0 font-mono text-xs text-muted-foreground/70">
              {option.hint}
            </span>
          )}
          {ticked && <Check size={16} className="shrink-0 text-accent-teal" />}
        </OptionButton>
        {index === separatorAfter && (
          <div role="separator" className="my-1 h-px shrink-0 bg-border" />
        )}
      </React.Fragment>
    );
  });
}

interface SheetPickerProperties {
  /** The chip or badge that opens the sheet. */
  trigger: React.ReactElement;
  title: string;
  /** The sheet's body; call `close` once a pick has been made. */
  children: (close: () => void) => React.ReactNode;
}

/**
 * A chip that opens a {@link PickerSheet}, and takes focus back when the sheet closes. It opens
 * on `click`, never `pointerdown`, so the opening tap can't also land on the sheet it raised.
 */
export function SheetPicker({ trigger, title, children }: SheetPickerProperties) {
  const [open, setOpen] = React.useState(false);
  // Mounted from the first opening: a list of rows would otherwise carry a dialog per chip.
  const [opened, setOpened] = React.useState(false);
  const triggerRef = React.useRef<HTMLElement>(null);
  return (
    <>
      <Slot.Root
        ref={triggerRef}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
      >
        {trigger}
      </Slot.Root>
      {opened && (
        <PickerSheet
          open={open}
          onOpenChange={setOpen}
          title={title}
          onCloseAutoFocus={(event) => {
            // A pick can remove the chip itself; then focus is left where the browser puts it.
            if (triggerRef.current?.isConnected !== true) return;
            event.preventDefault();
            triggerRef.current.focus();
          }}
        >
          {children(() => {
            setOpen(false);
          })}
        </PickerSheet>
      )}
    </>
  );
}
