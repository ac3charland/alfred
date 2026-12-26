import { DraftTracker } from './drafts';
import { DeploymentGate } from './gate';

/** Past this the check gives up and data lands unchecked. */
const CHECK_TIMEOUT_MS = 3000;

async function fetchServerId(): Promise<string> {
  const response = await fetch('/api/deployment', {
    cache: 'no-store',
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Deployment check failed: ${String(response.status)}`);
  const body: unknown = await response.json();
  if (
    typeof body === 'object' &&
    body !== null &&
    'deploymentId' in body &&
    typeof body.deploymentId === 'string' &&
    body.deploymentId !== ''
  ) {
    return body.deploymentId;
  }
  throw new Error('Deployment check answered without an id');
}

const drafts = new DraftTracker();
let onDraftHold: (() => void) | undefined;

/** The page's one gate: `lib/api-client` and the Realtime handlers land server data through it. */
export const deploymentGate = new DeploymentGate({
  currentId: process.env.NEXT_PUBLIC_DEPLOYMENT_ID ?? '',
  fetchServerId,
  reload: () => {
    globalThis.location.reload();
  },
  hasDraft: () => drafts.hasDraft(),
  lastActivityAt: () => drafts.lastActivityAt,
  onDraftHold: () => {
    onDraftHold?.();
  },
});

function onVisibilityChange(): void {
  if (!document.hidden) deploymentGate.tabReturned();
}

/**
 * A window that sat visible behind another one never went hidden: a focus is all it hears, and the
 * Reader re-reads on it. A focus arriving beside a visibility change shares its check.
 */
function onFocus(): void {
  onVisibilityChange();
}

/** A page restored from the back/forward cache is old code coming back, too. */
function onPageShow(event: PageTransitionEvent): void {
  if (event.persisted) deploymentGate.tabReturned();
}

/** Watch for the tab returning, and for drafts. Returns the stop. */
export function watchDeployment(options: { onDraftHold: () => void }): () => void {
  onDraftHold = options.onDraftHold;
  const stopDrafts = drafts.start();
  document.addEventListener('visibilitychange', onVisibilityChange);
  globalThis.addEventListener('focus', onFocus);
  globalThis.addEventListener('pageshow', onPageShow);
  return () => {
    stopDrafts();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    globalThis.removeEventListener('focus', onFocus);
    globalThis.removeEventListener('pageshow', onPageShow);
  };
}
