/**
 * Sets up one Stop event for the recording hook, the way a real session leaves it: a git checkout
 * (the hook's fixed-date two-commit test repo, so every sha is stable), the fixture transcript with
 * one readable subagent and one unreadable one, and the state file SessionStart would have written.
 * Writes the Stop payload Claude Code would pipe to the hook to `<dir>/stop.json`.
 *
 * Run from the repo root: `node docs/demos/ALF-310-record-session-metrics/hook-fixture.mjs <dir>`
 */
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { writeState } from '../../../tools/session-ledger/src/hook/start.ts';
import { buildTestRepo } from '../../../tools/session-ledger/src/hook/test-repo.ts';

const dir = path.resolve(process.argv[2] ?? '');
const repo = buildTestRepo(path.join(dir, 'repo'));
const transcripts = path.join(dir, 'transcript');
cpSync('tools/session-ledger/src/hook/__fixtures__/transcript', transcripts, { recursive: true });
mkdirSync(path.join(transcripts, 'session', 'subagents', 'agent-b2.jsonl'));
writeState(path.join(dir, 'tmp'), 'session_01Fixture', {
  repo: 'ac3charland/alfred',
  base_sha: repo.head,
  builder_sha: repo.builder,
});
writeFileSync(
  path.join(dir, 'stop.json'),
  JSON.stringify({
    hook_event_name: 'Stop',
    transcript_path: path.join(transcripts, 'session.jsonl'),
    cwd: path.join(dir, 'repo'),
  }),
);
