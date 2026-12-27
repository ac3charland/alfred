import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseJsonl, readMain, readTranscripts, usageByModel } from './transcript.ts';

const FIXTURE = path.join(import.meta.dirname, '__fixtures__', 'transcript');

function copyFixture(): { dir: string; transcript: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'ledger-transcript-'));
  cpSync(FIXTURE, dir, { recursive: true });
  return { dir, transcript: path.join(dir, 'session.jsonl') };
}

function assistant(id: string, model: string, usage: Record<string, unknown>) {
  return { type: 'assistant', message: { id, model, usage } };
}

describe('parseJsonl', () => {
  it('skips blank and half-written lines and keeps every object', () => {
    expect(parseJsonl('{"a":1}\n\n{"b":\n[1]\n{"c":3}')).toEqual([{ a: 1 }, { c: 3 }]);
  });
});

describe('usageByModel', () => {
  it('counts one usage per message id, the last seen, however many blocks repeat it', () => {
    const entries = [
      assistant('m1', 'x', { input_tokens: 1, output_tokens: 5 }),
      assistant('m1', 'x', { input_tokens: 1, output_tokens: 9 }),
      assistant('m2', 'x', { input_tokens: 2, output_tokens: 1 }),
    ];
    expect(usageByModel(entries)['x']).toMatchObject({ requests: 2, input: 3, output: 10 });
  });

  it('splits cache writes by TTL when present and counts them all as 5m otherwise', () => {
    const split = usageByModel([
      assistant('m1', 'x', {
        cache_creation_input_tokens: 30,
        cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 },
      }),
      assistant('m2', 'x', { cache_creation_input_tokens: 7 }),
    ]);
    expect(split['x']).toMatchObject({ cache_write_5m: 17, cache_write_1h: 20 });
  });

  it('counts web searches and ignores the CLI’s synthetic entries', () => {
    const byModel = usageByModel([
      assistant('m1', 'x', { server_tool_use: { web_search_requests: 3 } }),
      assistant('m2', '<synthetic>', { output_tokens: 0 }),
    ]);
    expect(Object.keys(byModel)).toEqual(['x']);
    expect(byModel['x']?.web_search).toBe(3);
  });
});

describe('readMain', () => {
  it('takes the first typed message as the prompt, joining text blocks with newlines', () => {
    const { prompt } = readMain([
      { type: 'user', isMeta: true, message: { content: 'meta' } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } },
      {
        type: 'user',
        message: {
          content: [
            { type: 'text', text: 'A' },
            { type: 'text', text: 'B' },
          ],
        },
      },
      { type: 'user', message: { content: 'later' } },
    ]);
    expect(prompt).toBe('A\nB');
  });

  it('takes a string message verbatim', () => {
    expect(readMain([{ type: 'user', message: { content: '  ALF-1: x\n' } }]).prompt).toBe(
      '  ALF-1: x\n',
    );
  });

  it('reads first and last model, last effort, and the first timestamp', () => {
    const summary = readMain([
      { type: 'user', timestamp: 't0', message: { content: 'hi' } },
      { ...assistant('m1', 'first', {}), effort: 'high' },
      { ...assistant('m2', 'last', {}), effort: 'low' },
    ]);
    expect(summary).toMatchObject({
      model: 'first',
      servedModel: 'last',
      effort: 'low',
      createdAt: 't0',
    });
  });

  it('degrades an unknown shape to absent values', () => {
    expect(readMain([{ type: 'mystery' }])).toEqual({ usage: {} });
  });
});

describe('readTranscripts', () => {
  let dir: string;
  let transcript: string;

  beforeEach(() => {
    ({ dir, transcript } = copyFixture());
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads the fixture session: main usage per model, subagent usage per model', () => {
    const result = readTranscripts(transcript);
    expect(result.main?.prompt).toBe(
      'ALF-9: A fixture story\nFollow `.claude/skills/implement-spec/SKILL.md` and `.claude/skills/jest/SKILL.md`.',
    );
    expect(result.main?.usage).toEqual({
      'claude-opus-5-5': {
        requests: 2,
        input: 30,
        output: 300,
        cache_read: 3000,
        cache_write_5m: 250,
        cache_write_1h: 300,
        web_search: 2,
      },
      'claude-opus-5-6': {
        requests: 1,
        input: 5,
        output: 50,
        cache_read: 3000,
        cache_write_5m: 0,
        cache_write_1h: 0,
        web_search: 0,
      },
    });
    expect(result.subagents).toEqual({
      'claude-haiku-4-5-20251001': {
        requests: 2,
        input: 10,
        output: 100,
        cache_read: 1000,
        cache_write_5m: 100,
        cache_write_1h: 0,
        web_search: 0,
      },
    });
    expect(result.subagentCount).toBe(1);
    expect(result.warnings).toEqual([]);
  });

  it('counts an unreadable agent file, warns, and still counts the rest', () => {
    mkdirSync(path.join(dir, 'session', 'subagents', 'agent-b2.jsonl'));
    const result = readTranscripts(transcript);
    expect(result.subagentCount).toBe(2);
    expect(result.warnings).toEqual(['subagents_unreadable']);
    expect(result.subagents['claude-haiku-4-5-20251001']?.output).toBe(100);
  });

  it('answers empty when no transcript exists', () => {
    expect(readTranscripts(path.join(dir, 'missing.jsonl'))).toEqual({
      subagents: {},
      subagentCount: 0,
      warnings: [],
    });
  });
});
