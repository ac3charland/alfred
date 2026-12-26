import { decideScope } from './scope.ts';

describe('decideScope', () => {
  it('skips when every change on the branch is under docs/', () => {
    const decision = decideScope(['docs/specs/ALF-176.md', 'docs/demos/x/y.md']);
    expect(decision.run).toBe(false);
    expect(decision.reason).toContain('prose');
  });

  it('skips a skill-and-hygiene-only branch, the same prose definition demo-lint uses', () => {
    const changed = ['.claude/skills/jest/assets/template.html', '.gitignore'];
    expect(decideScope(changed).run).toBe(false);
  });

  it('runs when a single change falls outside docs/', () => {
    expect(decideScope(['frontend/app/page.tsx']).run).toBe(true);
  });

  it('runs when docs changes are mixed with code changes', () => {
    const decision = decideScope(['docs/specs/ALF-176.md', 'frontend/lib/tree.ts']);
    expect(decision.run).toBe(true);
  });

  it('names an offending path so the reason is actionable', () => {
    expect(decideScope(['docs/a.md', 'workers/src/index.ts']).reason).toContain(
      'workers/src/index.ts',
    );
  });

  it('runs when the diff vs trunk is unknown', () => {
    // Conservative: git gave us nothing, so never skip a gate on a guess.
    expect(decideScope().run).toBe(true);
  });

  it('runs when nothing changed vs trunk', () => {
    // An empty diff is trunk itself (or an unrecognizable checkout) — not a prose-only branch.
    expect(decideScope([]).run).toBe(true);
  });

  it('runs a prose-only branch anyway when the full tier is forced', () => {
    const decision = decideScope(['docs/specs/ALF-176.md'], true);
    expect(decision.run).toBe(true);
    expect(decision.reason).toContain('CHECK_SCOPE_ALL');
  });
});
