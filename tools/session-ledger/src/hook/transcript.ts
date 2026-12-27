import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { byString, sortedBy } from '../sort.ts';
import type { Usage, UsageByModel } from './types.ts';

/**
 * Reading a Claude Code transcript: a JSONL file for the main thread, plus one per subagent under
 * `<transcript minus .jsonl>/subagents/`. The format is the CLI's own, so every field is checked
 * and anything unrecognised reads as absent rather than failing.
 *
 * One API response is written as several entries, one per content block, each repeating the same
 * usage: usage is therefore counted per `message.id`, never per entry.
 */

export interface TranscriptSummary {
  sessionCreatedAt: string | undefined;
  /** The first message the owner sent, verbatim. */
  prompt: string | undefined;
  model: string | undefined;
  servedModel: string | undefined;
  effort: string | undefined;
  usageByModel: UsageByModel;
  /** Main thread plus subagents. */
  totals: { input: number; output: number; cacheRead: number; cacheWrite: number };
  subagentCount: number;
  subagentsUnreadable: boolean;
}

/** The model the CLI names on entries it wrote itself (an API error, say): nothing served them. */
const SYNTHETIC_MODEL = '<synthetic>';

type Entry = Record<string, unknown>;

interface Response {
  model: string;
  usage: Entry;
}

function isObject(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objectAt(value: Entry, key: string): Entry {
  const child = value[key];
  return isObject(child) ? child : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

/** Every line that parses to an object; the file may be mid-write. */
function entriesOf(file: string): Entry[] {
  const entries: Entry[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isObject(parsed)) entries.push(parsed);
    } catch {
      // A partial or blank line.
    }
  }
  return entries;
}

/** The API responses in one file, by message id; the last entry of each wins. */
function responsesOf(entries: readonly Entry[], file: string): Map<string, Response> {
  const responses = new Map<string, Response>();
  for (const [index, entry] of entries.entries()) {
    if (entry['type'] !== 'assistant') continue;
    const message = objectAt(entry, 'message');
    const model = text(message['model']);
    const usage = message['usage'];
    if (model === undefined || model === SYNTHETIC_MODEL || !isObject(usage)) continue;
    const id = text(message['id']) ?? text(entry['requestId']) ?? `${file}:${String(index)}`;
    responses.set(id, { model, usage });
  }
  return responses;
}

function add(byModel: Record<string, Usage>, { model, usage }: Response): void {
  // Fast mode is priced differently, so it is kept apart: the price history lists no "/fast"
  // model, which leaves the session unpriced rather than under-priced.
  const key = usage['speed'] === 'fast' ? `${model}/fast` : model;
  const total = (byModel[key] ??= {
    requests: 0,
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    web_search: 0,
  });
  const split = objectAt(usage, 'cache_creation');
  const oneHour = count(split['ephemeral_1h_input_tokens']);
  const written =
    count(usage['cache_creation_input_tokens']) ||
    oneHour + count(split['ephemeral_5m_input_tokens']);
  total.requests += 1;
  total.input += count(usage['input_tokens']);
  total.output += count(usage['output_tokens']);
  total.cache_read += count(usage['cache_read_input_tokens']);
  total.cache_write_1h += Math.min(oneHour, written);
  total.cache_write_5m += written - Math.min(oneHour, written);
  total.web_search += count(objectAt(usage, 'server_tool_use')['web_search_requests']);
}

/** The text of a user entry the owner typed or launched with, or undefined for any other. */
function promptOf(entry: Entry): string | undefined {
  if (entry['type'] !== 'user' || entry['isSidechain'] === true) return undefined;
  if (entry['isMeta'] === true || entry['isCompactSummary'] === true) return undefined;
  const content = objectAt(entry, 'message')['content'];
  if (typeof content === 'string') return text(content);
  if (!Array.isArray(content)) return undefined;
  const blocks = content.filter((block) => isObject(block));
  if (blocks.some((block) => block['type'] === 'tool_result')) return undefined;
  const texts = blocks.flatMap((block) =>
    block['type'] === 'text' && typeof block['text'] === 'string' ? [block['text']] : [],
  );
  return text(texts.join('\n'));
}

function startOf(entries: readonly Entry[]): string | undefined {
  for (const entry of entries) {
    const at = Date.parse(text(entry['timestamp']) ?? '');
    if (!Number.isNaN(at)) return new Date(at).toISOString();
  }
  return undefined;
}

/** The subagent transcripts, nested folders included (workflow agents sit one deeper). */
function subagentFiles(transcript: string): { files: string[]; unreadable: boolean } {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  try {
    const names = readdirSync(dir, { recursive: true, encoding: 'utf8' });
    const files = names
      .filter((name) => /^agent-.*\.jsonl$/.test(path.basename(name)))
      .map((name) => path.join(dir, name));
    // Name order, so a recount always attributes a repeated message to the same file.
    return { files: sortedBy(files, byString), unreadable: false };
  } catch (error) {
    const missing = isObject(error) && error['code'] === 'ENOENT';
    return { files: [], unreadable: !missing };
  }
}

/** Summarise the transcript at `file`. Throws only when the main file cannot be read. */
export function readTranscript(file: string): TranscriptSummary {
  const entries = entriesOf(file);
  const mainThread = entries.filter(
    (entry) => entry['type'] === 'assistant' && entry['isSidechain'] !== true,
  );
  const models = mainThread
    .map((entry) => text(objectAt(entry, 'message')['model']))
    .filter((model) => model !== undefined && model !== SYNTHETIC_MODEL);

  const usageByModel: UsageByModel = { main: {}, subagents: {} };
  // A message id is one billed response, wherever its entries turn up: a forked agent's file
  // repeats its parent's history.
  const counted = new Set<string>();
  const tally = (responses: Map<string, Response>, into: Record<string, Usage>): void => {
    for (const [id, response] of responses) {
      if (counted.has(id)) continue;
      counted.add(id);
      add(into, response);
    }
  };
  tally(responsesOf(entries, file), usageByModel.main);

  const subagents = subagentFiles(file);
  let unreadable = subagents.unreadable;
  for (const subagent of subagents.files) {
    try {
      tally(responsesOf(entriesOf(subagent), subagent), usageByModel.subagents);
    } catch {
      unreadable = true;
    }
  }

  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const usage of [
    ...Object.values(usageByModel.main),
    ...Object.values(usageByModel.subagents),
  ]) {
    totals.input += usage.input;
    totals.output += usage.output;
    totals.cacheRead += usage.cache_read;
    totals.cacheWrite += usage.cache_write_5m + usage.cache_write_1h;
  }

  return {
    sessionCreatedAt: startOf(entries),
    prompt: entries.map((entry) => promptOf(entry)).find((prompt) => prompt !== undefined),
    model: models[0],
    servedModel: models.at(-1),
    effort: text(mainThread.at(-1)?.['effort']),
    usageByModel,
    totals,
    subagentCount: subagents.files.length,
    subagentsUnreadable: unreadable,
  };
}
