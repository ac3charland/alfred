import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type { JsonObject, ModelUsage, RecordedUsage, UsageByModel } from '../types.ts';

/**
 * Reading a Claude Code transcript (JSONL, one entry per line). The format is a CLI internal, so
 * every read here tolerates a shape it doesn't recognise: a field that isn't there is left out,
 * never guessed.
 *
 * One API response is written as several entries, one per content block, each repeating the same
 * usage — so usage is kept per `message.id`, never summed per entry.
 */

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Every line that parses to an object; a half-written last line is skipped. */
export function parseEntries(contents: string): JsonObject[] {
  const entries: JsonObject[] = [];
  for (const line of contents.split('\n')) {
    try {
      const entry: unknown = JSON.parse(line);
      if (isObject(entry)) entries.push(entry);
    } catch {
      // Blank, or still being written.
    }
  }
  return entries;
}

/** A user message's text, or undefined for a tool result or a message with none. */
function userText(content: unknown): string | undefined {
  if (typeof content === 'string') return text(content);
  if (!Array.isArray(content)) return undefined;
  const blocks = content.filter((block) => isObject(block));
  if (blocks.some((block) => block['type'] === 'tool_result')) return undefined;
  const parts = blocks.flatMap((block) =>
    block['type'] === 'text' && typeof block['text'] === 'string' ? [block['text']] : [],
  );
  return text(parts.join('\n'));
}

/** The launch prompt, verbatim: the first main-thread user message the harness didn't write. */
export function firstPrompt(entries: readonly JsonObject[]): string | undefined {
  for (const entry of entries) {
    if (entry['type'] !== 'user' || entry['isMeta'] === true || entry['isSidechain'] === true) {
      continue;
    }
    const message = entry['message'];
    const prompt = isObject(message) ? userText(message['content']) : undefined;
    if (prompt !== undefined) return prompt;
  }
  return undefined;
}

interface Response {
  model: string;
  effort: string | undefined;
  usage: JsonObject;
}

/** One response per `message.id`, the last entry seen, in order of first appearance. */
function responses(entries: readonly JsonObject[]): Response[] {
  const byId = new Map<string, Response>();
  for (const entry of entries) {
    const message = entry['message'];
    if (entry['type'] !== 'assistant' || !isObject(message)) continue;
    const id = text(message['id']) ?? text(entry['requestId']);
    const model = text(message['model']);
    const usage = message['usage'];
    // `<synthetic>` is the CLI's own placeholder for an API error: no model served it.
    if (id === undefined || model === undefined || model === '<synthetic>' || !isObject(usage)) {
      continue;
    }
    byId.set(id, { model, effort: text(entry['effort']), usage });
  }
  return [...byId.values()];
}

function addUsage(into: Record<string, ModelUsage>, { model, usage }: Response): void {
  const sum = (into[model] ??= {
    requests: 0,
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    web_search: 0,
  });
  const split = usage['cache_creation'];
  const tools = usage['server_tool_use'];
  sum.requests += 1;
  sum.input += count(usage['input_tokens']);
  sum.output += count(usage['output_tokens']);
  sum.cache_read += count(usage['cache_read_input_tokens']);
  if (isObject(split)) {
    sum.cache_write_5m += count(split['ephemeral_5m_input_tokens']);
    sum.cache_write_1h += count(split['ephemeral_1h_input_tokens']);
  } else {
    sum.cache_write_5m += count(usage['cache_creation_input_tokens']);
  }
  if (isObject(tools)) sum.web_search += count(tools['web_search_requests']);
}

function totals(byModel: UsageByModel, subagentCount: number): RecordedUsage {
  const all = [...Object.values(byModel.main), ...Object.values(byModel.subagents)];
  const sum = (pick: (usage: ModelUsage) => number): number =>
    all.reduce((total, usage) => total + pick(usage), 0);
  return {
    input_tokens: sum((u) => u.input),
    output_tokens: sum((u) => u.output),
    cache_read_tokens: sum((u) => u.cache_read),
    cache_write_tokens: sum((u) => u.cache_write_5m + u.cache_write_1h),
    subagent_count: subagentCount,
    usage_by_model: byModel,
  };
}

/** Every `agent-*.jsonl` under the session's `subagents/` folder, at any depth. */
function agentFiles(transcript: string): string[] {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  try {
    return readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => /^agent-.*\.jsonl$/.test(path.basename(name)))
      .map((name) => path.join(dir, name));
  } catch {
    return []; // No subagent ran.
  }
}

export interface Session {
  prompt: string | undefined;
  createdAt: string | undefined;
  /** The first and last main-thread models. */
  model: string | undefined;
  servedModel: string | undefined;
  effort: string | undefined;
  usage: RecordedUsage | undefined;
  warnings: 'subagents_unreadable'[];
}

/** Everything the ledger records, from a session's main transcript and its subagents'. */
export function readSession(transcript: string): Session {
  const entries = parseEntries(readFileSync(transcript, 'utf8'));
  const main = responses(entries.filter((entry) => entry['isSidechain'] !== true));
  const byModel: UsageByModel = { main: {}, subagents: {} };
  for (const response of main) addUsage(byModel.main, response);

  const warnings = new Set<'subagents_unreadable'>();
  const agents = agentFiles(transcript);
  let answered = main.length;
  for (const file of agents) {
    try {
      const own = responses(parseEntries(readFileSync(file, 'utf8')));
      for (const response of own) addUsage(byModel.subagents, response);
      answered += own.length;
    } catch {
      warnings.add('subagents_unreadable');
    }
  }

  const started = entries.find((entry) => text(entry['timestamp']) !== undefined);
  return {
    prompt: firstPrompt(entries),
    createdAt: text(started?.['timestamp']),
    model: main[0]?.model,
    servedModel: main.at(-1)?.model,
    effort: main.at(-1)?.effort,
    usage: answered === 0 ? undefined : totals(byModel, agents.length),
    warnings: [...warnings],
  };
}
