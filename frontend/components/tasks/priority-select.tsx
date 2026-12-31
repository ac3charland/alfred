'use client';

import { Check } from 'lucide-react';
import * as React from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';
import { PickerSheet, SheetOptionList, useSheetTrigger } from '@/components/atoms/picker-sheet';
import { TOUCH_QUERY, useMediaQuery } from '@/lib/hooks/use-media-query';
import { PRIORITY_OPTIONS, type TaskPriority } from '@/lib/priority';
import { priorityOptions } from '@/lib/tasks/label-options';

interface PriorityMenuProperties {
  /** The current level, or `null` for unprioritised. */
  value: TaskPriority | null;
  /** Persist a level, or `null` to clear. */
  onChange: (next: TaskPriority | null) => void;
  /** The trigger element (rendered via Radix `asChild`). */
  children: React.ReactElement;
  align?: 'start' | 'center' | 'end';
}

/**
 * The shared priority picker — "No priority" plus the three {@link PRIORITY_OPTIONS} levels,
 * check-marking the active one, as a dropdown or, on touch, a bottom sheet. Wraps any trigger
 * (`children`) so the By-Priority row's chip can re-prioritise in place from one menu.
 */
export function PriorityMenu({
  value,
  onChange,
  children,
  align = 'start',
}: PriorityMenuProperties) {
  const isTouch = useMediaQuery(TOUCH_QUERY);
  const [open, setOpen] = React.useState(false);
  const sheet = useSheetTrigger(isTouch);
  // Back through the level list rather than a cast: only a value that IS a level is written.
  const pick = (next: string | null) => {
    onChange(PRIORITY_OPTIONS.find((o) => o.value === next)?.value ?? null);
  };
  return (
    <>
      <DropdownMenu
        open={!isTouch && open}
        onOpenChange={(next) => {
          if (!isTouch) setOpen(next);
        }}
      >
        <DropdownMenuTrigger asChild {...sheet.triggerProps}>
          {children}
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align}>
          {priorityOptions().map((option, index) => (
            <React.Fragment key={option.value ?? '(none)'}>
              <DropdownMenuItem
                onSelect={() => {
                  pick(option.value);
                }}
                className="justify-between"
              >
                <span className="flex items-center gap-2">{option.label}</span>
                {value === option.value && <Check size={12} className="text-accent-teal" />}
              </DropdownMenuItem>
              {index === 0 && <DropdownMenuSeparator />}
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {sheet.sheetProps !== null && (
        <PickerSheet {...sheet.sheetProps} title="Priority">
          <SheetOptionList
            options={priorityOptions()}
            value={value}
            separatorAfter={0}
            onSelect={(next) => {
              pick(next);
              sheet.close();
            }}
          />
        </PickerSheet>
      )}
    </>
  );
}
