import { isProsePath } from './prose.ts';

/**
 * The decision: whether the wrapped command runs, and the one-line explanation the CLI
 * prints. Keeping it a value (rather than a bare boolean) means every skip is accounted
 * for in the push output — a gate that goes quiet without saying why is a gate nobody
 * trusts.
 */
export interface ScopeDecision {
  /** True to run the wrapped command; false to skip it. */
  readonly run: boolean;
  /** Why, phrased to follow "check-scope: " in the CLI's output. */
  readonly reason: string;
}

/**
 * Decide whether the slow tier needs to run for this branch's changes.
 *
 * A branch whose every change is prose (see {@link isProsePath}) — a refinement spec, a demo
 * doc, a skill edit — cannot break a Storybook snapshot, a Playwright flow, or the
 * database integration suite, so those minutes buy nothing. Everything else runs the
 * full tier.
 *
 * **Every uncertain case runs.** An unknown diff (`undefined` — no git, no trunk ref, a
 * failed command) and an empty one (trunk itself, or a checkout we can't read) both fall
 * through to running, because the cost of a needless slow run is minutes and the cost of
 * a wrongly-skipped gate is a broken main.
 */
export function decideScope(changedPaths?: readonly string[], forceAll = false): ScopeDecision {
  if (forceAll) {
    return { run: true, reason: 'CHECK_SCOPE_ALL is set — running the full tier.' };
  }
  if (changedPaths === undefined) {
    return { run: true, reason: 'the diff vs trunk is unknown — running the full tier.' };
  }
  if (changedPaths.length === 0) {
    return { run: true, reason: 'nothing changed vs trunk — running the full tier.' };
  }
  const code = changedPaths.filter((p) => !isProsePath(p));
  if (code.length === 0) {
    return {
      run: false,
      reason: `every change on this branch is prose (${String(changedPaths.length)} file(s)) — skipping.`,
    };
  }
  return {
    run: true,
    reason: `${String(code.length)} code change(s) (e.g. ${String(code[0])}) — running the full tier.`,
  };
}
