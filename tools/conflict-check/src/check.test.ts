import { checkPulls } from './check.ts';
import type { CheckRun, Pull, PullMerge } from './check.ts';

const clean = (sha: string): PullMerge => ({
  sha,
  conflict: false,
  files: [],
  tree: `tree-${sha}`,
});
const clash = (sha: string, ...files: string[]): PullMerge => ({ sha, conflict: true, files });

interface Updating {
  /** What sets a pull request apart from one nobody has turned auto-merge on for. */
  waiting?: Record<number, Partial<Pull>>;
  /** The head commits that are behind the base branch. */
  behind?: string[];
  canUpdate?: boolean;
  /** The branches whose push is refused. */
  refuse?: string[];
}

/** Check the given pull requests; an `undefined` merge is one git can't attempt. */
async function run(
  merges: Record<number, PullMerge | undefined>,
  existing: Record<string, string> = {},
  { waiting = {}, behind = [], canUpdate = true, refuse = [] }: Updating = {},
) {
  const pushed: [string, string, string][] = [];
  const created: CheckRun[] = [];
  const lines: string[] = [];
  const ok = await checkPulls({
    base: 'main',
    pulls: Object.keys(merges).map((key) => ({
      number: Number(key),
      branch: `branch-${key}`,
      sameRepo: true,
      autoMerge: false,
      ...waiting[Number(key)],
    })),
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
    ...(canUpdate && {
      update: {
        isBehind: (sha: string) => behind.includes(sha),
        push: (branch: string, sha: string, tree: string) => {
          if (refuse.includes(branch)) throw new Error('non-fast-forward');
          pushed.push([branch, sha, tree]);
        },
      },
    }),
    log: (line) => lines.push(line),
  });
  return { ok, created, lines, pushed };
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

describe('checkPulls updating branches', () => {
  const autoMerge = { autoMerge: true };

  it('merges the base branch into a clean, behind branch that is waiting on auto-merge', async () => {
    const { ok, pushed, lines } = await run(
      { 1: clean('aaa') },
      {},
      { waiting: { 1: autoMerge }, behind: ['aaa'] },
    );
    expect(ok).toBe(true);
    expect(pushed).toEqual([['branch-1', 'aaa', 'tree-aaa']]);
    expect(lines).toEqual(['#1: merges cleanly', '#1: merged main into branch-1']);
  });

  it.each<[string, PullMerge, Partial<Pull>, string[]]>([
    ['without auto-merge', clean('aaa'), {}, ['aaa']],
    ['from a fork', clean('aaa'), { autoMerge: true, sameRepo: false }, ['aaa']],
    ['already up to date', clean('aaa'), autoMerge, []],
    ['in conflict', clash('aaa', 'a.txt'), autoMerge, ['aaa']],
  ])('never pushes to a pull request %s', async (_case, merge, pull, behind) => {
    const { ok, pushed } = await run({ 1: merge }, {}, { waiting: { 1: pull }, behind });
    expect(ok).toBe(true);
    expect(pushed).toEqual([]);
  });

  it('still flags a conflict on a pull request waiting on auto-merge', async () => {
    const { created } = await run(
      { 1: clash('aaa', 'a.txt') },
      {},
      { waiting: { 1: autoMerge }, behind: ['aaa'] },
    );
    expect(created).toMatchObject([{ sha: 'aaa', conclusion: 'failure' }]);
  });

  it('says updates are off without the key, still flags conflicts, and passes', async () => {
    const { ok, created, lines, pushed } = await run(
      { 1: clean('aaa'), 2: clash('bbb', 'a.txt') },
      {},
      { waiting: { 1: autoMerge }, behind: ['aaa'], canUpdate: false },
    );
    expect(ok).toBe(true);
    expect(pushed).toEqual([]);
    expect(created).toMatchObject([{ sha: 'bbb', conclusion: 'failure' }]);
    expect(lines[0]).toBe('Branch updates are off: BRANCH_UPDATE_KEY is not set.');
  });

  it('logs a refused update and carries on, without failing the run', async () => {
    const { ok, pushed, lines } = await run(
      { 1: clean('aaa'), 2: clean('bbb') },
      {},
      {
        waiting: { 1: autoMerge, 2: autoMerge },
        behind: ['aaa', 'bbb'],
        refuse: ['branch-1'],
      },
    );
    expect(ok).toBe(true);
    expect(pushed).toEqual([['branch-2', 'bbb', 'tree-bbb']]);
    expect(lines).toContain('#1: left branch-1 alone, the update was refused: non-fast-forward');
  });
});
