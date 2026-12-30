'use client';

import { Menu } from 'lucide-react';
import { usePathname } from 'next/navigation';
import * as React from 'react';

import {
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from '@/components/atoms/dialog';
import { IconButton } from '@/components/atoms/icon-button';
import { ProjectNav } from '@/components/code/project-nav';
import { CommsNav } from '@/components/comms/comms-nav';
import { ReaderNav } from '@/components/reader/reader-nav';
import { ActiveModuleLabel } from '@/components/shell/active-module-label';
import { ViewSwitcher } from '@/components/shell/view-switcher';
import { FolderNav } from '@/components/tasks/folder-nav';
import { WikiNav } from '@/components/wiki/wiki-nav';
import { type ModuleId, activeModule } from '@/lib/modules';
import { cn } from '@/lib/utils';

/**
 * The shell's mobile hamburger nav — a Dialog-based slide-in drawer for narrow viewports.
 * Replaces the per-module mobile-nav files: it carries the module switcher (which lives inside
 * the hamburger on small screens) above the module's nav, picked from the URL by
 * `activeModule` — `ProjectNav` for Code, `CommsNav` for Comms, `ReaderNav` for Reader,
 * `WikiNav` for Wiki, `FolderNav` for Tasks.
 *
 * Global search is not in here: on phones it has its own header icon and full-screen sheet.
 *
 * The sheet closes when the user *arrives* somewhere — a module-nav destination — but NOT when
 * the switcher flips module: that's still navigating the menu, so the drawer stays open and
 * swaps in the other module's nav to keep drilling in from (ALF-157).
 */
export function ShellMobileNav() {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const close = () => {
    setOpen(false);
  };

  return (
    <DialogRoot open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <IconButton size="lg" aria-label="Open navigation">
          <Menu size={18} />
        </IconButton>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay />
        <DialogContent
          // Keep focus on the trigger when the drawer opens: Radix otherwise auto-focuses the
          // first focusable child — the first switcher link — drawing a focus ring on it every
          // time the menu is opened by touch.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          className={cn(
            // Wider than the desktop sidebar, so names and count badges fit beside each other.
            'fixed left-0 top-0 bottom-0 z-50 flex w-[min(85vw,20rem)] flex-col bg-surface border-r border-border',
            'pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)]',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left',
            'duration-200 motion-reduce:animate-none',
          )}
        >
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <div className="flex shrink-0 flex-col gap-3 px-4 py-3 border-b border-border">
            <div className="flex items-baseline justify-between gap-2 min-w-0">
              <span className="font-serif text-xl text-foreground">alfred</span>
              <ActiveModuleLabel />
            </div>
            {/* No `onNavigate`: switching module is a move *within* this menu, not an arrival,
                so the drawer stays open and just re-derives which module's nav it shows. */}
            <ViewSwitcher />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[env(safe-area-inset-bottom)]">
            <ModuleNav active={activeModule(pathname)} onClose={close} />
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  );
}

/** The active module's nav, wired to the drawer's close-on-arrival callback. */
function ModuleNav({ active, onClose }: { active: ModuleId; onClose: () => void }) {
  if (active === 'code') return <ProjectNav onClose={onClose} />;
  if (active === 'comms') return <CommsNav onClose={onClose} />;
  if (active === 'reader') return <ReaderNav onClose={onClose} />;
  if (active === 'wiki') return <WikiNav onClose={onClose} />;
  return <FolderNav onClose={onClose} />;
}
