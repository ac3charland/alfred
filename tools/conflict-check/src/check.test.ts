import { checkPulls } from './check.ts';
import type { CheckRun, PullMerge } from './check.ts';

const clean = (sha: string): PullMerge => ({ sha, conflict: false, files: [] });
const clash = (sha: string, ...files: string[]): PullMerge => ({ sha, conflict: true, files });

/** Check the given pull requests; an `undefined` merge is one git can't attempt. */
async function run(
  merges: Record<number, PullMerge | undefined>,
  existing: Record<string, string> = {},
) {
  const created: CheckRun[] = [];
  const lines: string[] = [];
  const ok = await checkPulls({
    base: 'main',
    pulls: Object.keys(merges).map((key) => ({ number: Number(key) })),
    github: {
      openPulls: () => Promise.resolve([]),
      lastConclusion: (sha) => Promise.resolve(existing[sha]),
      createCheck: (check) => {
        created.push(check);
        return Promise.resolve();
      },
    },
    merge: (pull) => {
      const merge = merges[pull];
      if (merge === undefined) throw new Error('no shared history');
      return merge;
    },
    log: (line) => lines.push(line),
  });
  return { ok, created, lines };
}

describe('checkPulls', () => {
  it('fails a check on the conflicting pull request only, naming the files', async () => {
    const { ok, created } = await run({
      1: clean('aaa'),
      2: clash('bbb', 'CLAUDE.md', 'package.json'),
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

  it('flags a conflict that names no file', async () => {
    const { created } = await run({ 1: clash('aaa') });
    expect(created).toMatchObject([{ sha: 'aaa', conclusion: 'failure' }]);
    expect(created[0]?.summary).toContain('Git names no single file');
  });

  it('does not flag the same commit twice, so a watcher is woken once per conflict', async () => {
    const { created } = await run({ 1: clash('aaa', 'a.txt') }, { aaa: 'failure' });
    expect(created).toEqual([]);
  });

  it('flags a conflict that comes back after being cleared', async () => {
    const { created } = await run({ 1: clash('aaa', 'a.txt') }, { aaa: 'success' });
    expect(created).toMatchObject([{ conclusion: 'failure' }]);
  });

  it('clears the flag when a later merge removes the conflict', async () => {
    const { created } = await run({ 1: clean('aaa') }, { aaa: 'failure' });
    expect(created).toMatchObject([{ sha: 'aaa', conclusion: 'success' }]);
  });

  it('carries on past a pull request it cannot check, and reports the run as failed', async () => {
    const { ok, created, lines } = await run({ 1: undefined, 2: clash('bbb', 'a.txt') });
    expect(ok).toBe(false);
    expect(created).toMatchObject([{ sha: 'bbb', conclusion: 'failure' }]);
    expect(lines[0]).toBe('#1: could not check: no shared history');
  });
});
