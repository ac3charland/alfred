import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { firstPrompt, parseEntries, readSession } from './transcript.ts';

const FIXTURES = fileURLToPath(new URL('__fixtures__', import.meta.url));
const MAIN = path.join(FIXTURES, 'session.jsonl');

const haiku = { requests: 1, input: 3, output: 30, cache_read: 300 };
const olderCli = { requests: 1, input: 7, output: 70, cache_read: 700 };

let scratch: string;

beforeAll(() => {
  scratch = mkdtempSync(path.join(os.tmpdir(), 'hook-transcript-'));
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function write(name: string, entries: readonly object[]): string {
  const file = path.join(scratch, name);
  writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join('\n'));
  return file;
}

describe('parseEntries', () => {
  it('skips lines that do not parse, such as one still being written', () => {
    expect(parseEntries('{"type":"a"}\n\n{"type":\n[1]\nnull\n{"type":"b"}')).toEqual([
      { type: 'a' },
      { type: 'b' },
    ]);
  });
});

const prompt = (entries: readonly object[]): string | undefined =>
  firstPrompt(entries as Record<string, unknown>[]);

describe('firstPrompt', () => {
  it('is the first main-thread user message that is not meta or a tool result', () => {
    expect(prompt(parseEntries(readFileSync(MAIN, 'utf8')))).toBe(
      'ALF-9: a fixture story\n\nImplement it, following `.claude/skills/implement-spec/SKILL.md` where present.',
    );
  });

  it('joins text blocks, skipping tool results and sidechains', () => {
    expect(
      prompt([
        { type: 'user', isSidechain: true, message: { content: 'a brief' } },
        { type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } },
        {
          type: 'user',
          message: {
            content: [
              { type: 'text', text: 'first' },
              { type: 'image' },
              { type: 'text', text: 'second ' },
            ],
          },
        },
      ]),
    ).toBe('first\nsecond ');
  });

  it('is undefined when no entry qualifies', () => {
    expect(prompt([{ type: 'assistant', message: { content: 'hi' } }])).toBeUndefined();
  });
});

describe('readSession', () => {
  it('counts each response once, split by thread and model, with totals over both', () => {
    const session = readSession(MAIN);

    expect(session.usage).toEqual({
      input_tokens: 25,
      output_tokens: 250,
      cache_read_tokens: 4000,
      cache_write_tokens: 670,
      subagent_count: 2,
      usage_by_model: {
        main: {
          'claude-opus-9': {
            requests: 2,
            input: 15,
            output: 150,
            cache_read: 3000,
            cache_write_5m: 200,
            cache_write_1h: 400,
            web_search: 2,
          },
        },
        subagents: {
          'claude-haiku-9-20251001': {
            ...haiku,
            cache_write_5m: 30,
            cache_write_1h: 0,
            web_search: 0,
          },
          // No 5m/1h split from this CLI: all of it counts as 5m.
          'claude-opus-9': { ...olderCli, cache_write_5m: 40, cache_write_1h: 0, web_search: 0 },
        },
      },
    });
    expect(session.warnings).toEqual([]);
  });

  it('takes the models, effort and start from the main thread', () => {
    expect(readSession(MAIN)).toMatchObject({
      model: 'claude-opus-9',
      servedModel: 'claude-opus-9',
      effort: 'max',
      createdAt: '2030-01-02T09:00:00.000Z',
    });
  });

  it('counts an unreadable agent file, warns, and still counts the rest', () => {
    const dir = path.join(scratch, 'unreadable');
    cpSync(FIXTURES, dir, { recursive: true });
    mkdirSync(path.join(dir, 'session', 'subagents', 'agent-broken.jsonl'));

    const session = readSession(path.join(dir, 'session.jsonl'));

    expect(session.warnings).toEqual(['subagents_unreadable']);
    expect(session.usage).toMatchObject({ subagent_count: 3, output_tokens: 250 });
  });

  it('counts agents a workflow nested under the subagents folder', () => {
    const main = write('nested.jsonl', []);
    const nested = path.join(scratch, 'nested', 'subagents', 'workflows', 'wf_1');
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      path.join(nested, 'agent-w.jsonl'),
      JSON.stringify({
        type: 'assistant',
        message: { id: 'm', model: 'claude-opus-9', usage: { output_tokens: 4 } },
      }),
    );

    expect(readSession(main).usage).toMatchObject({ subagent_count: 1, output_tokens: 4 });
  });

  it('has no usage at all for a transcript with no response it can read', () => {
    const session = readSession(write('empty.jsonl', [{ type: 'user', message: {} }]));

    expect(session.usage).toBeUndefined();
    expect(session.model).toBeUndefined();
  });

  it('throws when the main transcript cannot be read', () => {
    expect(() => readSession(path.join(scratch, 'missing.jsonl'))).toThrow('ENOENT');
  });
});
