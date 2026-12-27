import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { gitIn } from '../git.ts';
import { captureStart, hookDir, readState, repoFromRemote, writeState } from './start.ts';
import { buildTestRepo } from './test-repo.ts';

describe('repoFromRemote', () => {
  it.each([
    ['https://github.com/ac3charland/alfred.git', 'ac3charland/alfred'],
    ['git@github.com:ac3charland/alfred.git', 'ac3charland/alfred'],
    ['http://local_proxy@127.0.0.1:12345/git/ac3charland/alfred', 'ac3charland/alfred'],
    ['https://github.com/ac3charland/alfred\n', 'ac3charland/alfred'],
  ])('normalises %s', (url, repo) => {
    expect(repoFromRemote(url)).toBe(repo);
  });

  it('rejects a URL with no owner/name tail', () => {
    expect(repoFromRemote('???')).toBeUndefined();
  });
});

describe('captureStart', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ledger-start-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('captures HEAD as base, the last builder change, and the repo', () => {
    const repo = buildTestRepo(path.join(dir, 'repo'));
    expect(captureStart(gitIn(path.join(dir, 'repo')))).toEqual({
      repo: 'ac3charland/alfred',
      base_sha: repo.head,
      builder_sha: repo.builder,
    });
  });

  it('answers a null builder when the builder file is outside the history', () => {
    const repoDir = path.join(dir, 'repo');
    buildTestRepo(repoDir);
    const git = gitIn(repoDir);
    git(['rm', '--quiet', 'frontend/lib/code/links.ts']);
    // A history with no commit touching the path at all: a fresh orphan branch.
    git(['checkout', '--quiet', '--orphan', 'bare']);
    git(['rm', '-r', '--quiet', '--cached', '.']);
    writeFileSync(path.join(repoDir, 'x'), 'x');
    git(['add', 'x']);
    git(['-c', 'user.name=F', '-c', 'user.email=f@example.com', 'commit', '--quiet', '-m', 'x']);
    expect(captureStart(git)?.builder_sha).toBeNull();
  });

  it('answers undefined outside a git repo', () => {
    expect(captureStart(gitIn(dir))).toBeUndefined();
  });
});

describe('the state file', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), 'ledger-state-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('round-trips under alfred-session-ledger/<session>.json', () => {
    const state = { repo: 'a/b', base_sha: 'base', builder_sha: null };
    writeState(tmp, 'session_01X', state);
    expect(path.basename(hookDir(tmp))).toBe('alfred-session-ledger');
    expect(readState(tmp, 'session_01X')).toEqual(state);
  });

  it('reads a missing or corrupt file as undefined', () => {
    expect(readState(tmp, 'session_none')).toBeUndefined();
    writeState(tmp, 'session_bad', { repo: 'a/b', base_sha: 'x', builder_sha: null });
    writeFileSync(path.join(hookDir(tmp), 'session_bad.json'), '{');
    expect(readState(tmp, 'session_bad')).toBeUndefined();
  });
});
