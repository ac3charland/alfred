import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type { HookWarning, Usage, UsageByModel } from './types.ts';

/**
 * Reads a Claude Code session's transcripts: the main `<uuid>.jsonl` and every subagent's
 * `<uuid>/subagents/agent-<id>.jsonl` beside it. The format is a CLI internal, so anything
 * unrecognised degrades to an absent value, never a throw. Facts it relies on:
 *
 * - One API response is written as several `assistant` entries (one per content block), each
 *   repeating the same `message.usage`, so usage is kept once per `message.id` — the last seen.
 * - The main transcript carries none of a subagent's usage; each subagent file carries its own.
 * - `<synthetic>` assistant entries are the CLI's own (error notices), not API calls.
 */

type Entry = Record<string, unknown>;

function isObject(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Every parseable JSON object line. The file may be mid-write, so a bad line is skipped. */
export function parseJsonl(text: string): Entry[] {
  const entries: Entry[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isObject(parsed)) entries.push(parsed);
    } catch {
      // A half-written last line, or a format this reader doesn't know.
    }
  }
  return entries;
}

interface AssistantMessage {
  id: string;
  model: string;
  usage: Entry;
}

function assistantMessage(entry: Entry): AssistantMessage | undefined {
  if (entry['type'] !== 'assistant' || !isObject(entry['message'])) return undefined;
  const { id, model, usage } = entry['message'];
  if (typeof id !== 'string' || typeof model !== 'string' || model === '<synthetic>') {
    return undefined;
  }
  return isObject(usage) ? { id, model, usage } : undefined;
}

function emptyUsage(): Usage {
  return {
    requests: 0,
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    web_search: 0,
  };
}

/** Usage per model, one count per API response. */
export function usageByModel(entries: readonly Entry[]): UsageByModel {
  const latest = new Map<string, AssistantMessage>();
  for (const entry of entries) {
    const message = assistantMessage(entry);
    if (message) latest.set(message.id, message);
  }
  const byModel: UsageByModel = {};
  for (const { model, usage } of latest.values()) {
    const total = (byModel[model] ??= emptyUsage());
    const written = count(usage['cache_creation_input_tokens']);
    const split = usage['cache_creation'];
    total.requests += 1;
    total.input += count(usage['input_tokens']);
    total.output += count(usage['output_tokens']);
    total.cache_read += count(usage['cache_read_input_tokens']);
    if (isObject(split)) {
      total.cache_write_5m += count(split['ephemeral_5m_input_tokens']);
      total.cache_write_1h += count(split['ephemeral_1h_input_tokens']);
    } else {
      total.cache_write_5m += written;
    }
    const tools = usage['server_tool_use'];
    if (isObject(tools)) total.web_search += count(tools['web_search_requests']);
  }
  return byModel;
}

/** The text of a user entry, when it is a message the owner typed (not meta, not a tool result). */
function typedText(entry: Entry): string | undefined {
  if (entry['type'] !== 'user' || entry['isMeta'] === true || entry['isSidechain'] === true) {
    return undefined;
  }
  const message = entry['message'];
  if (!isObject(message)) return undefined;
  const { content } = message;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const blocks = content.filter((block) => isObject(block));
  if (blocks.length === 0 || blocks.some((block) => block['type'] === 'tool_result')) {
    return undefined;
  }
  const texts = blocks
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => String(block['text']));
  return texts.length > 0 ? texts.join('\n') : undefined;
}

export interface MainTranscript {
  /** The first message the owner sent, verbatim. */
  prompt?: string;
  /** The first and the last model that answered on the main thread. */
  model?: string;
  servedModel?: string;
  /** The last main-thread entry's effort level. */
  effort?: string;
  /** The first entry's timestamp — when the session started writing. */
  createdAt?: string;
  usage: UsageByModel;
}

/** What the main transcript says about the session, every field optional. */
export function readMain(entries: readonly Entry[]): MainTranscript {
  const main = entries.filter((entry) => entry['isSidechain'] !== true);
  const summary: MainTranscript = { usage: usageByModel(main) };

  const first = main.find((entry) => typeof entry['timestamp'] === 'string');
  if (first) summary.createdAt = String(first['timestamp']);

  for (const entry of main) {
    if (summary.prompt === undefined) {
      const text = typedText(entry);
      if (text !== undefined) summary.prompt = text;
    }
    const message = assistantMessage(entry);
    if (message) {
      summary.model ??= message.model;
      summary.servedModel = message.model;
    }
    if (typeof entry['effort'] === 'string') summary.effort = entry['effort'];
  }
  return summary;
}

export interface Transcripts {
  main?: MainTranscript;
  subagents: UsageByModel;
  subagentCount: number;
  warnings: HookWarning[];
}

/** The subagent files beside a main transcript: `<path minus .jsonl>/subagents/agent-*.jsonl`. */
function subagentFiles(transcriptPath: string): string[] {
  const dir = path.join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents');
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith('agent-') && name.endsWith('.jsonl'))
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function addInto(target: UsageByModel, source: UsageByModel): void {
  for (const [model, usage] of Object.entries(source)) {
    const total = (target[model] ??= emptyUsage());
    for (const key of Object.keys(usage) as (keyof Usage)[]) total[key] += usage[key];
  }
}

/** Reads the main transcript and every subagent transcript. An unreadable subagent is warned. */
export function readTranscripts(transcriptPath: string): Transcripts {
  const result: Transcripts = { subagents: {}, subagentCount: 0, warnings: [] };
  try {
    result.main = readMain(parseJsonl(readFileSync(transcriptPath, 'utf8')));
  } catch {
    // No main transcript: nothing to count, and the backfill fills what's missing.
  }
  const files = subagentFiles(transcriptPath);
  result.subagentCount = files.length;
  for (const file of files) {
    try {
      addInto(result.subagents, usageByModel(parseJsonl(readFileSync(file, 'utf8'))));
    } catch {
      if (!result.warnings.includes('subagents_unreadable')) {
        result.warnings.push('subagents_unreadable');
      }
    }
  }
  return result;
}
