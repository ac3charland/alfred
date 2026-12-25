'use client';

import * as React from 'react';

import { watchDeployment } from '@/lib/deployment';
import { useToastActions } from '@/lib/stores/toast-store';

/** Mounts the deployment check for the whole shell. Draws nothing of its own. */
export function DeploymentWatch() {
  const { showToast } = useToastActions();
  React.useEffect(
    () =>
      watchDeployment({
        onDraftHold: () => {
          showToast('Alfred was updated. It will reload once you finish this draft.');
        },
      }),
    [showToast],
  );
  return null;
}
