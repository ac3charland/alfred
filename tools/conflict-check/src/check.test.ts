import { checkPulls } from './check.ts';
import type { CheckRun, Pull } from './check.ts';

interface Scenario {
  pulls: Pull[];
  /** Conflicting files by pull request number; a missing one merges cleanly. */
  conflicts?: Record<number, string[]>;
  /** Newest existing conclusion by commit. */
  existing?: Record<string, string>;
  /** Pull requests git can't attempt to merge. */
  broken?: number[];
}

async function run({ pulls, conflicts = {}, existing = {}, broken = [] }: Scenario) {
  const created: CheckRun[] = [];
  const lines: string[] = [];
  const ok = await checkPulls({
    base: 'main',
    github: {
      openPulls: () => Promise.resolve(pulls),
      lastConclusion: (sha) => Promise.resolve(existing[sha]),
      createCheck: (check) => {
        created.push(check);
        return Promise.resolve();
      },
    },
    conflicts: ({ number }) => {
      if (broken.includes(number)) throw new Error('no shared history');
      return conflicts[number] ?? [];
    },
    log: (line) => lines.push(line),
  });
  return { ok, created, lines };
}

describe('checkPulls', () => {
  it('fails a check on the conflicting pull request only, naming the files', async () => {
    const { ok, created } = await run({
      pulls: [
        { number: 1, sha: 'aaa' },
        { number: 2, sha: 'bbb' },
      ],
      conflicts: { 2: ['CLAUDE.md', 'package.json'] },
    });
    expect(ok).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      sha: 'bbb',
      conclusion: 'failure',
      title: 'Conflicts with main',
    });
    expect(created[0]?.summary).toContain('- `CLAUDE.md`\n- `package.json`');
  });

  it('does not flag the same commit twice, so a watcher is woken once per conflict', async () => {
    const { created } = await run({
      pulls: [{ number: 1, sha: 'aaa' }],
      conflicts: { 1: ['a.txt'] },
      existing: { aaa: 'failure' },
    });
    expect(created).toEqual([]);
  });

  it('flags a conflict that comes back after being cleared', async () => {
    const { created } = await run({
      pulls: [{ number: 1, sha: 'aaa' }],
      conflicts: { 1: ['a.txt'] },
      existing: { aaa: 'success' },
    });
    expect(created).toMatchObject([{ conclusion: 'failure' }]);
  });

  it('clears the flag when a later merge removes the conflict', async () => {
    const { created } = await run({
      pulls: [{ number: 1, sha: 'aaa' }],
      existing: { aaa: 'failure' },
    });
    expect(created).toMatchObject([{ sha: 'aaa', conclusion: 'success' }]);
  });

  it('carries on past a pull request it cannot check, and reports the run as failed', async () => {
    const { ok, created, lines } = await run({
      pulls: [
        { number: 1, sha: 'aaa' },
        { number: 2, sha: 'bbb' },
      ],
      broken: [1],
      conflicts: { 2: ['a.txt'] },
    });
    expect(ok).toBe(false);
    expect(created).toMatchObject([{ sha: 'bbb', conclusion: 'failure' }]);
    expect(lines[0]).toBe('#1: could not check: no shared history');
  });
});
