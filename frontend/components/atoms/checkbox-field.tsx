'use client';

import { Check } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/lib/utils';

interface CheckboxFieldProperties {
  /** The control's visible text, and — via `aria-labelledby` — its accessible name. */
  label: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  /** Greyed and inert, e.g. while a write is in flight. */
  disabled?: boolean;
  /** Optional line under the label explaining what the current setting does. */
  hint?: React.ReactNode;
  className?: string;
}

/**
 * A labelled checkbox — a framed check box paired with its label and an optional hint line
 * beneath it, so a boolean setting reads like the form's other fields.
 *
 * The whole row is the `<button role="checkbox">`, so the label and hint toggle it as the box
 * does: a 16px box alone is no target for a thumb. `aria-labelledby` names it by the label
 * only, leaving the hint as its description. The text is in spans because a `<label>` may not
 * sit inside a button.
 */
export function CheckboxField({
  label,
  checked,
  onCheckedChange,
  disabled = false,
  hint,
  className,
}: CheckboxFieldProperties) {
  const labelId = React.useId();
  const hintId = React.useId();

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={hint === undefined ? undefined : hintId}
      disabled={disabled}
      onClick={() => {
        onCheckedChange(!checked);
      }}
      className={cn(
        'group flex items-start gap-2.5 text-left focus:outline-none touch:min-h-11',
        hint === undefined ? 'touch:items-center' : 'touch:py-1.5',
        disabled && 'cursor-not-allowed',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded border',
          'group-focus-visible:ring-2 group-focus-visible:ring-accent-teal group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-background',
          checked ? 'border-accent-teal bg-accent-teal' : 'border-border',
          disabled ? 'opacity-50' : 'group-hover:border-accent-teal',
        )}
      >
        {checked && <Check size={11} className="text-background" strokeWidth={3} />}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={labelId} className="text-xs font-semibold text-foreground">
          {label}
        </span>
        {hint === undefined ? null : (
          <span id={hintId} className="text-xs text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </button>
  );
}
