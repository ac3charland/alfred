'use client';

import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { Calendar } from '@/components/atoms/calendar';
import {
  DialogCloseButton,
  DialogDescription,
  DialogTitle,
  FormDialog,
} from '@/components/atoms/dialog';
import { OptionButton } from '@/components/atoms/option-button';
import { todayISODate } from '@/lib/date-utils';
import {
  digestPausePresets,
  earliestResumeOn,
  formatResumeLong,
  latestResumeOn,
} from '@/lib/digest-pause';

interface DigestPauseDialogProperties {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The resume date to open on (Tomorrow for a new pause, the stored one for a change). */
  initialResumeOn: string | null;
  /** Save the pause: a resume date, or `null` for no end date. */
  onPause: (resumeOn: string | null) => void;
  /** The day the presets and bounds count from; the browser's today unless pinned (stories). */
  today?: string | undefined;
  /** Where focus goes when the dialog closes (Radix's `onCloseAutoFocus`). */
  onCloseAutoFocus?: ((event: Event) => void) | undefined;
}

/** Both screens' heading: the title, the × dismiss, and what a pause leaves on. */
function Header({ title }: { title: string }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <DialogTitle className="text-base font-semibold text-foreground">{title}</DialogTitle>
        <DialogCloseButton />
      </div>
      <DialogDescription className="mt-1 text-sm text-muted-foreground">
        ASAP and due-time pings keep coming.
      </DialogDescription>
    </>
  );
}

/** The date screen: presets, a bounded calendar, and the quiet way to the no-end-date path. */
function DateScreen({
  today,
  selection,
  onSelect,
  onCancel,
  onPause,
  onNoEndDate,
}: {
  today: string;
  selection: string | null;
  onSelect: (iso: string) => void;
  onCancel: () => void;
  onPause: () => void;
  onNoEndDate: () => void;
}) {
  const presets = digestPausePresets(today);

  return (
    <>
      <Header title="Pause the morning digest" />

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-col gap-1 sm:w-44">
          {presets.map((preset) => (
            <OptionButton
              key={preset.label}
              selected={preset.resumeOn === selection}
              aria-pressed={preset.resumeOn === selection}
              onClick={() => {
                onSelect(preset.resumeOn);
              }}
            >
              <span>{preset.label}</span>
              <span className="text-xs text-muted-foreground">{preset.hint}</span>
            </OptionButton>
          ))}
        </div>
        <Calendar
          selected={selection}
          onSelect={onSelect}
          min={earliestResumeOn(today)}
          max={latestResumeOn(today)}
        />
      </div>

      <p className="mt-3 text-sm text-foreground">
        {selection === null
          ? 'Pick the day the digest comes back.'
          : `Next digest: ${formatResumeLong(selection)}`}
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {/* Kept quiet and away from the primary action: no end date is the deliberate path. */}
        <Button
          variant="link"
          size="sm"
          className="px-0 text-muted-foreground"
          onClick={onNoEndDate}
        >
          Pause with no end date…
        </Button>
        <div className="flex gap-3">
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="accent" size="sm" disabled={selection === null} onClick={onPause}>
            Pause
          </Button>
        </div>
      </div>
    </>
  );
}

/** The confirm screen: says plainly that nothing will remind you, with Back as the default. */
function ConfirmScreen({ onBack, onConfirm }: { onBack: () => void; onConfirm: () => void }) {
  const backRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    backRef.current?.focus();
  }, []);

  return (
    <>
      <Header title="Pause with no end date?" />
      <p className="mt-4 text-sm text-foreground">
        No morning digest will arrive until you come back to the account menu and choose Resume now.
        Nothing on Telegram will remind you.
      </p>
      <div className="mt-6 flex justify-end gap-3">
        <Button ref={backRef} variant="outline" size="sm" onClick={onBack}>
          Back
        </Button>
        <Button variant="destructive" size="sm" onClick={onConfirm}>
          Pause indefinitely
        </Button>
      </div>
    </>
  );
}

/**
 * The body, mounted fresh on every open (Radix renders Content only while open), so the screen
 * and selection reset without a state-sync effect.
 */
function DigestPauseForm({
  onOpenChange,
  initialResumeOn,
  onPause,
  today = todayISODate(),
}: Omit<DigestPauseDialogProperties, 'open'>) {
  const [screen, setScreen] = React.useState<'date' | 'confirm'>('date');
  const [selection, setSelection] = React.useState(initialResumeOn);

  const save = (resumeOn: string | null) => {
    onPause(resumeOn);
    onOpenChange(false);
  };

  return screen === 'date' ? (
    <DateScreen
      today={today}
      selection={selection}
      onSelect={setSelection}
      onCancel={() => {
        onOpenChange(false);
      }}
      onPause={() => {
        if (selection !== null) save(selection);
      }}
      onNoEndDate={() => {
        setScreen('confirm');
      }}
    />
  ) : (
    <ConfirmScreen
      onBack={() => {
        setScreen('date');
      }}
      onConfirm={() => {
        save(null);
      }}
    />
  );
}

/**
 * Pause the morning Telegram digest: pick the first day it comes back (tomorrow up to 90 days
 * out), or — two deliberate steps away, behind a quiet link and a confirm screen — pause it with
 * no end date. Escape or the overlay dismisses without saving from either screen.
 */
export function DigestPauseDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  ...rest
}: DigestPauseDialogProperties) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="lg"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DigestPauseForm onOpenChange={onOpenChange} {...rest} />
    </FormDialog>
  );
}
