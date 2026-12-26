/**
 * The one definition of a **prose** path — a change with no runtime behaviour. Both `check:slow`
 * gates use it: `check-scope` skips the package suites, and `demo-lint` (which imports this
 * module) asks for no demo, when every change on a branch is prose. Two gates disagreeing about
 * what counts is the failure mode to avoid, so widen it here and nowhere else.
 */

const SKILLS_PREFIX = '.claude/skills/';

/**
 * Repo-root hygiene files. Enumerated and matched exactly, never by pattern: `package.json`
 * and `wrangler.toml` are config too, but they change behaviour and stay code.
 */
const HYGIENE_FILES: ReadonlySet<string> = new Set([
  '.gitignore',
  '.gitattributes',
  '.nvmrc',
  '.editorconfig',
]);

/**
 * True for `docs/**`, the root hygiene files, and everything in the skill library except what
 * sits under a skill's `scripts/` folder, which runs. Paths are repo-relative and POSIX (what
 * `git diff --name-only` emits), so a package's own nested `docs/` folder is not prose.
 */
export function isProsePath(p: string): boolean {
  if (p === 'docs' || p.startsWith('docs/') || HYGIENE_FILES.has(p)) return true;
  return p.startsWith(SKILLS_PREFIX) && !p.slice(SKILLS_PREFIX.length).includes('/scripts/');
}
