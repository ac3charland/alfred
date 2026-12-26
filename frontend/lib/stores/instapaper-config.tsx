'use client';

import * as React from 'react';

/**
 * Whether this deployment can save to the owner's Instapaper — all four credentials set on the
 * server (`lib/instapaper/config.ts`), which is the only thing about them the browser ever learns.
 * The shell layout computes the flag and seeds it here. Off, the Reader draws its Send verbs
 * disabled, the Inbox offers no Article anywhere, and an article row already there reads
 * "Instapaper not connected".
 *
 * A context of its own rather than a field on a store: the tasks store (capture and readiness),
 * both Classify menus and the Reader all read it, and it never changes while the page is open.
 */
const InstapaperConfigContext = React.createContext<boolean | undefined>(undefined);

export function InstapaperConfigProvider({
  configured,
  children,
}: {
  configured: boolean;
  children: React.ReactNode;
}) {
  return <InstapaperConfigContext value={configured}>{children}</InstapaperConfigContext>;
}

/** Whether Instapaper is configured on this deployment. Throws outside an InstapaperConfigProvider. */
export function useInstapaperConfigured(): boolean {
  const configured = React.useContext(InstapaperConfigContext);
  if (configured === undefined) {
    throw new Error('useInstapaperConfigured must be used within an InstapaperConfigProvider');
  }
  return configured;
}
