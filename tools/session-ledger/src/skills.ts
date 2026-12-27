const SKILL_PATH_RE = /\.claude\/skills\/[a-z0-9-]+\/SKILL\.md/g;

/** Every distinct skill path a prompt names, in order of first appearance. */
export function skillPathsIn(prompt: string): string[] {
  return [...new Set(prompt.match(SKILL_PATH_RE))];
}
