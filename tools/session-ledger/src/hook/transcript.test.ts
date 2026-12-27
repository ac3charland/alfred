import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { copyTranscript } from './test-support.ts';
import { readTranscript } from './transcript.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'hook-transcript-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface EntryOptions {
  id?: string;
  model?: string;
  usage?: Record<string, unknown>;
}

function assistant({ id = 'msg_1', model = 'claude-opus-5-5', usage = {} }: EntryOptions = {}) {
  return {
    type: 'assistant',
    isSidechain: false,
    message: { id, model, usage: { input_tokens: 1, output_tokens: 1, ...usage } },
  };
}

function userEntry(content: unknown, extra: Record<string, unknown> = {}) {
  return { type: 'user', isSidechain: false, message: { content }, ...extra };
}

/** Write entries (or raw lines) as a transcript and read it back. */
function read(entries: readonly unknown[]) {
  const file = path.join(dir, 'session.jsonl');
  const lines = entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)));
  writeFileSync(file, `${lines.join('\n')}\n`);
  return readTranscript(file);
}

describe('usage', () => {
  it('counts one usage per message id, the last one seen', () => {
    const summary = read([
      assistant({ usage: { output_tokens: 5 } }),
      assistant({ usage: { output_tokens: 9 } }),
      assistant({ id: 'msg_2', usage: { output_tokens: 3 } }),
    ]);

    expect(summary.usageByModel.main['claude-opus-5-5']).toMatchObject({
      requests: 2,
      output: 12,
    });
    expect(summary.totals.output).toBe(12);
  });

  it('counts entries without any id once each, even at the same line of two files', () => {
    const anonymous = JSON.stringify({
      type: 'assistant',
      message: { model: 'claude-opus-5-5', usage: { output_tokens: 5 } },
    });
    const agents = path.join(dir, 'session', 'subagents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(path.join(agents, 'agent-a.jsonl'), anonymous);
    writeFileSync(path.join(agents, 'agent-b.jsonl'), anonymous);

    expect(read([anonymous]).totals.output).toBe(15);
  });

  it('splits the cache write by lifetime, counting an unsplit write as 5-minute', () => {
    const summary = read([
      assistant({
        usage: {
          cache_creation_input_tokens: 100,
          cache_creation: { ephemeral_1h_input_tokens: 70, ephemeral_5m_input_tokens: 30 },
        },
      }),
      assistant({ id: 'msg_2', usage: { cache_creation_input_tokens: 11 } }),
    ]);

    expect(summary.usageByModel.main['claude-opus-5-5']).toMatchObject({
      cache_write_5m: 41,
      cache_write_1h: 70,
    });
    expect(summary.totals.cacheWrite).toBe(111);
  });

  it('keeps fast-mode requests apart under <model>/fast, so they are never priced as standard', () => {
    const summary = read([assistant(), assistant({ id: 'msg_2', usage: { speed: 'fast' } })]);

    expect(Object.keys(summary.usageByModel.main)).toEqual([
      'claude-opus-5-5',
      'claude-opus-5-5/fast',
    ]);
    // The model columns name the model, not its price class.
    expect(summary.servedModel).toBe('claude-opus-5-5');
  });

  it('ignores the placeholder entries the CLI writes for errors, which no API served', () => {
    const summary = read([assistant(), assistant({ id: 'msg_2', model: '<synthetic>' })]);

    expect(Object.keys(summary.usageByModel.main)).toEqual(['claude-opus-5-5']);
    expect(summary.servedModel).toBe('claude-opus-5-5');
  });

  it('skips lines that do not parse — the file may be mid-write', () => {
    const summary = read([assistant(), '{"type":"assis', 'null', '7']);

    expect(summary.totals.output).toBe(1);
  });

  it('adds each subagent file, by model, and counts the files', () => {
    const summary = readTranscript(copyTranscript(dir));

    expect(summary.subagentCount).toBe(2);
    expect(summary.subagentsUnreadable).toBe(false);
    expect(Object.keys(summary.usageByModel.subagents)).toEqual([
      'claude-haiku-4-5-20251001',
      'claude-sonnet-5-5',
    ]);
    expect(summary.totals).toEqual({ input: 22, output: 1320, cacheRead: 3100, cacheWrite: 740 });
  });

  it('counts an unreadable subagent file, flags it, and keeps the rest', () => {
    const file = copyTranscript(dir);
    mkdirSync(path.join(dir, 'transcript', 'subagents', 'agent-c3.jsonl'));

    const summary = readTranscript(file);

    expect(summary.subagentsUnreadable).toBe(true);
    expect(summary.subagentCount).toBe(3);
    expect(summary.totals.output).toBe(1320);
  });

  it('counts workflow agents, which sit one folder deeper, and never a message twice', () => {
    const file = copyTranscript(dir);
    const nested = path.join(dir, 'transcript', 'subagents', 'workflows', 'wf_1');
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      path.join(nested, 'agent-d4.jsonl'),
      // `msg_01` is the main thread's own message, as a forked agent's history repeats it.
      [assistant({ id: 'msg_01', usage: { output_tokens: 500 } }), assistant({ id: 'msg_d4' })]
        .map((entry) => JSON.stringify(entry))
        .join('\n'),
    );

    const summary = readTranscript(file);

    expect(summary.subagentCount).toBe(3);
    expect(summary.totals.output).toBe(1321);
  });
});

describe('what the session was', () => {
  it('reads the start time, models and effort off the main thread', () => {
    const summary = readTranscript(copyTranscript(dir));

    expect(summary.sessionCreatedAt).toBe('2026-10-03T09:12:40.123Z');
    expect(summary.model).toBe('claude-opus-5-5');
    expect(summary.servedModel).toBe('claude-opus-5-5');
    expect(summary.effort).toBe('high');
  });

  it('takes the first message the owner sent: not a meta entry, not a tool result', () => {
    const summary = read([
      userEntry('injected', { isMeta: true }),
      userEntry('a summary', { isCompactSummary: true }),
      userEntry('from a subagent', { isSidechain: true }),
      userEntry([{ type: 'tool_result', content: 'ok' }]),
      userEntry('  the prompt, verbatim\n'),
      userEntry('a later message'),
    ]);

    expect(summary.prompt).toBe('  the prompt, verbatim\n');
  });

  it('joins the text blocks of a block-form prompt', () => {
    const summary = read([
      userEntry([
        { type: 'text', text: 'first' },
        { type: 'image', source: {} },
        { type: 'text', text: 'second' },
      ]),
    ]);

    expect(summary.prompt).toBe('first\nsecond');
  });

  it('leaves unknown what an unrecognised transcript does not say', () => {
    const summary = read([{ type: 'something-new' }]);

    expect(summary.prompt).toBeUndefined();
    expect(summary.model).toBeUndefined();
    expect(summary.sessionCreatedAt).toBeUndefined();
    expect(summary.subagentCount).toBe(0);
  });

  it('throws when the transcript itself cannot be read', () => {
    expect(() => readTranscript(path.join(dir, 'missing.jsonl'))).toThrow(/ENOENT/);
  });
});
