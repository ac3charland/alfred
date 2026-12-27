import { isProsePath } from './prose.ts';

describe('isProsePath', () => {
  it.each([
    'docs',
    'docs/specs/ALF-176.md',
    'docs/demos/foo/bar.png',
    '.claude/skills/supabase/SKILL.md',
    '.claude/skills/refinement/assets/spec-template.html',
    '.gitignore',
    '.gitattributes',
    '.nvmrc',
    '.editorconfig',
  ])('counts %s as prose', (p) => {
    expect(isProsePath(p)).toBe(true);
  });

  it.each([
    'docsy/notes.md',
    'docs.md',
    'frontend/docs/readme.md',
    '.claude/skills/batch-commits/scripts/batch-commit.mjs',
    '.claude/skills/batch-commits/scripts/README.md',
    '.claude/settings.json',
    '.claude/agents/reviewer.md',
    'frontend/.gitignore',
    '.gitignore.bak',
    'package.json',
    'wrangler.toml',
    'tools/demo-lint/src/rules.ts',
  ])('counts %s as code', (p) => {
    expect(isProsePath(p)).toBe(false);
  });
});
