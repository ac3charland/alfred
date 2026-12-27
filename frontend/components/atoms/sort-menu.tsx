'use client';

import { ArrowUpDown, Check, type LucideIcon } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/atoms/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';

/** One ordering a sort menu offers: the value it picks, its label and its lucide glyph. */
export interface SortOption<TValue extends string> {
  value: TValue;
  label: string;
  icon: LucideIcon;
}

export interface SortMenuProperties<TValue extends string> {
  /** The orderings offered, in menu order. */
  options: readonly SortOption<TValue>[];
  /** The ordering the list is showing. */
  value: TValue;
  /** The ordering the list rests at — any other highlights the trigger. */
  defaultValue: TValue;
  /** Switch the list to another ordering. */
  onChange: (next: TValue) => void;
}

/**
 * The shared "Sort by" control: an outline trigger naming the current ordering over a
 * single-choice menu, check-marking the active one. The trigger takes the teal treatment once the
 * list is off its default ordering — the same "this view is not at rest" signal
 * `CheckboxFilterMenu` gives while filtering. The caller owns the choice and the options.
 */
export function SortMenu<TValue extends string>({
  options,
  value,
  defaultValue,
  onChange,
}: SortMenuProperties<TValue>) {
  const isCustomSort = value !== defaultValue;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={isCustomSort ? 'outlineActive' : 'outline'} size="sm" className="gap-1.5">
          <ArrowUpDown size={14} />
          Sort by: {options.find((option) => option.value === value)?.label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onSelect={() => {
              onChange(option.value);
            }}
            className="justify-between gap-6"
          >
            <span className="flex items-center gap-2">
              <option.icon size={12} className="shrink-0 text-muted-foreground" />
              {option.label}
            </span>
            {value === option.value && <Check size={12} className="text-accent-teal" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
