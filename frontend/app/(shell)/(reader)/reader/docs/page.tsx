import * as React from 'react';

import { ModuleRouter } from '@/components/shell/module-router';

/**
 * Specs & spikes (`/reader/docs`). Renders the shared `ModuleRouter` like every other page under
 * `(shell)`, so a hard load or deep link server-renders the view a client-side switch would show.
 */
export default function ReaderDocsPage() {
  return <ModuleRouter />;
}
