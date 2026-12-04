'use client';

import { BellOff, BellRing, CalendarClock, CircleUser, LogOut } from 'lucide-react';
import * as React from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';
import { IconButton } from '@/components/atoms/icon-button';
import { DigestPauseDialog } from '@/components/shell/digest-pause-dialog';
import { signOut } from '@/lib/auth/actions';
import { localISODate } from '@/lib/date-utils';
import { earliestResumeOn, formatResumeShort, isDigestPaused } from '@/lib/digest-pause';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import { useNow } from '@/lib/hooks/use-now';
import { useDigestPause, useDigestPauseActions } from '@/lib/stores/digest-pause-store';

export interface AccountMenuProperties {
  /** The signed-in user's email, shown in the menu header (null if unavailable). */
  email: string | null;
}

/** Swallow a store write's re-throw. */
function settle(write: Promise<unknown>): void {
  write.catch(() => {
    // The store has already rolled back and toasted.
  });
}

/**
 * Top-right account menu: an icon trigger revealing the signed-in email, the morning digest's
 * pause, and the Sign out server action. Sign out sits one deliberate step behind the trigger so
 * a stray header tap can't end the session.
 *
 * While the digest is paused an amber dot sits on the trigger and its label says so — an
 * indefinite pause is otherwise easy to forget, since nothing on Telegram says the digest is off.
 *
 * A client molecule because the Radix dropdown needs a client boundary; the enclosing Server
 * Component reads the session and hands the email in as a prop.
 */
export function AccountMenu({ email }: AccountMenuProperties) {
  const pause = useDigestPause();
  const { pause: savePause, resume } = useDigestPauseActions();
  // The browser's today, re-read on a tick so a pause that runs out overnight drops its dot.
  // Gated on hydration: the server's (UTC) date can be a day off the browser's, so the server and
  // the hydrating render both draw "not paused" and the browser's answer follows straight after.
  const today = localISODate(useNow(60_000));
  const paused = useHydrated() && isDigestPaused(pause, today);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  const [dialogOpen, setDialogOpen] = React.useState(false);
  // The dialog opens once the menu has closed — from `onCloseAutoFocus`, which is then kept from
  // handing focus back to the trigger underneath the dialog.
  const openDialogOnClose = React.useRef(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={triggerRef}
            size="lg"
            aria-label={paused ? 'Account menu — morning digest paused' : 'Account menu'}
            className="relative rounded-full"
          >
            <CircleUser size={18} aria-hidden />
            {paused ? (
              <span
                data-testid="digest-paused-dot"
                aria-hidden
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent-amber"
              />
            ) : null}
          </IconButton>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          className="min-w-56 motion-reduce:animate-none"
          onCloseAutoFocus={(event_) => {
            if (!openDialogOnClose.current) return;
            openDialogOnClose.current = false;
            event_.preventDefault();
            setDialogOpen(true);
          }}
        >
          {email ? (
            <>
              {/* Non-interactive header: who's signed in. */}
              <div className="px-2 py-1.5 text-xs text-muted-foreground">{email}</div>
              <DropdownMenuSeparator />
            </>
          ) : null}

          {paused ? (
            <>
              {/* Status, not a control: when the digest comes back. */}
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-accent-amber">
                <BellOff className="h-3.5 w-3.5" aria-hidden />
                {pause?.resume_on == null
                  ? 'Digest paused · no end date'
                  : `Digest paused · resumes ${formatResumeShort(pause.resume_on)}`}
              </div>
              {/* Resume needs no confirm: it restores the default. */}
              <DropdownMenuItem
                onSelect={() => {
                  settle(resume());
                }}
              >
                <BellRing className="h-4 w-4" aria-hidden />
                Resume now
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  openDialogOnClose.current = true;
                }}
              >
                <CalendarClock className="h-4 w-4" aria-hidden />
                Change pause…
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem
              onSelect={() => {
                openDialogOnClose.current = true;
              }}
            >
              <BellOff className="h-4 w-4" aria-hidden />
              Pause morning digest…
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />

          {/* Sign out — the existing server action (redirects to /login), invoked on select. The
              whole menu already requires JS to open, so a form's progressive enhancement adds nothing. */}
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              void signOut();
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DigestPauseDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        // The menu was kept from refocusing its trigger so the dialog could open; hand focus back
        // to it when the dialog closes.
        onCloseAutoFocus={(event_) => {
          event_.preventDefault();
          triggerRef.current?.focus();
        }}
        // A new pause starts on Tomorrow; a change starts on the stored date (none when indefinite).
        initialResumeOn={paused ? (pause?.resume_on ?? null) : earliestResumeOn(today)}
        onPause={(resumeOn) => {
          settle(savePause(resumeOn));
        }}
      />
    </>
  );
}
