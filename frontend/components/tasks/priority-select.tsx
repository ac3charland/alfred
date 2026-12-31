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
import { cn } from '@/lib/utils';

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
 * check-marking the active one, as a dropdown or, on touch, a bottom sheet. Wraps any trigger (`children`) so the By-Priority row's chip can
 * re-prioritise in place from one menu.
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
          <DropdownMenuItem
            onSelect={() => {
              onChange(null);
            }}
            className="justify-between"
          >
            <span className="text-muted-foreground">No priority</span>
            {value === null && <Check size={12} className="text-accent-teal" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {PRIORITY_OPTIONS.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => {
                onChange(option.value);
              }}
              className="justify-between"
            >
              <span className="flex items-center gap-2">
                <option.icon size={12} className={cn('shrink-0', option.iconClass)} />
                {option.label}
              </span>
              {value === option.value && <Check size={12} className="text-accent-teal" />}
            </DropdownMenuItem>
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
              onChange(PRIORITY_OPTIONS.find((o) => o.value === next)?.value ?? null);
              sheet.close();
            }}
          />
        </PickerSheet>
      )}
    </>
  );
}
