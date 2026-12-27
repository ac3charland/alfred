/**
 * The skills a launch prompt names. Its own file because two callers share it: the backfill, on a
 * rebuilt prompt, and the recording hook, on the prompt as sent.
 */

const SKILL_PATH_RE = /\.claude\/skills\/[a-z0-9-]+\/SKILL\.md/g;

/** Every distinct skill path a prompt names, in order of first appearance. */
export function skillPathsIn(prompt: string): string[] {
  return [...new Set(prompt.match(SKILL_PATH_RE))];
}
