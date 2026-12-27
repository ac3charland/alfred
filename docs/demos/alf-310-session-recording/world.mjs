// Builds a throwaway world for the hook: a repo with one skill, and the invented transcript
// fixtures (a main thread and two subagents). Prints nothing that varies between runs.
import path from 'node:path';
import process from 'node:process';

import { buildHookRepo, copyTranscript } from '../../../tools/session-ledger/src/hook/test-support.ts';

const [dir] = process.argv.slice(2);
buildHookRepo(path.join(dir, 'repo'));
copyTranscript(path.join(dir, 'projects'));
