/**
 * Run the Reader's extractor and summariser over real mail — or over the committed fixtures.
 *
 * A MANUAL instrument, never part of any check: outside `--dry-run` it makes one real model call
 * per post, and no suite in this repo is allowed to spend money or depend on a network. It lives
 * outside `src/` so neither jest nor the Worker's tsconfig picks it up, and its results are
 * gitignored.
 *
 *   npm run eval:reader -w workers -- --query "from:substack.com newer_than:14d" --limit 5
 *   npm run eval:reader -w workers -- --ids 18f3a…,18f3b…
 *   npm run eval:reader -w workers -- --fixtures            # replay the committed set, still billed
 *   npm run eval:reader -w workers -- --fixtures --dry-run  # extraction only: no key, no bill, no file
 *   npm run eval:reader -w workers -- --query … --model claude-opus-5
 *   npm run eval:reader -w workers -- --instapaper --limit 1   # the To Reader folder, oldest first
 *   npm run eval:reader -w workers -- --instapaper --dry-run   # its text only: no key, no bill
 *   npm run eval:reader -w workers -- --kind alerts --query "from:shop@example.com newer_than:30d"
 *   npm run eval:reader -w workers -- --pick-only --query "from:substack.com newer_than:30d" --limit 40
 *
 * `--kind essay|roundup|alerts` (default essay) picks which summary kind's prompt and schema the
 * run uses — the choice the publications card makes per publication — and prints that kind's
 * overview. Live output is not deterministic, so this is how a kind's prompt is judged by eye.
 * `--kind auto` does what the tick does for a publication on Auto-pick: a small model picks essay
 * or roundup, the pick is printed, and the post is summarised as that. The pick runs on
 * `CLASSIFIER_MODEL` from `.dev.vars` or the environment, else the model `wrangler.toml` ships.
 *
 * `--pick-only` stops there: one line per post, the pick and the title, with no summary call and no
 * results file — about $0.001 a post, so a month of mail can be checked for pennies. There `--model`
 * names the picking model, the only one the run calls. Either flag with `--dry-run` prints the pick
 * request and calls nothing.
 *
 * `--instapaper` reads the Instapaper folder the Reader's To Reader leg takes articles from, with
 * the four `INSTAPAPER_*` values from `.dev.vars` or the environment, and prints what the tick
 * would store and summarise for each bookmark. It is the leg without its writes: it never archives
 * a bookmark, never inserts a post and writes no results file, so the articles are still in To
 * Reader, untouched, when it finishes — which is what makes it safe to run against the owner's
 * real folder before the Worker ever has the secrets. `INSTAPAPER_API_URL` points it at a
 * stand-in instead of Instapaper, as the app's own var of that name does for the E2E suite.
 *
 * Two modes matter for different reasons. Against the MAILBOX it is the only way to see the
 * extractor meet templates nobody hand-built — the checkpoint asks the owner for five real posts,
 * and this makes that a one-line command instead of an export chore. Against the FIXTURES with
 * `--dry-run` it is a pure function: no key, no network, no clock, no ids, stable ordering, so its
 * stdout is stable enough to be the demo doc's Worker-side evidence under `showboat verify`.
 * Anything non-deterministic printed in that mode is a bug in this file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { headerValue, parseAddress } from '../src/comms/email-text.ts';
import { type GmailMessage, gmailClient } from '../src/comms/gmail-api.ts';
import { fetchAccessToken } from '../src/comms/gmail-oauth.ts';
import { instapaperClient, instapaperCredentials } from '../src/instapaper/client.ts';
import { type ExtractedPost, extractPost } from '../src/reader/extract.ts';
import { READER_FIXTURES } from '../src/reader/fixtures/index.ts';
import {
  type KindPick,
  READER_PICK_SCHEMA,
  buildPickRequest,
  pickSummaryKind,
} from '../src/reader/pick.ts';
import { buildReaderRequest } from '../src/reader/prompt.ts';
import { summarizePost } from '../src/reader/summarize.ts';
import {
  NO_FOLDER_ERROR,
  articleHtml,
  articlePublication,
  articleText,
  articleTitle,
  articleUrl,
  listToReader,
  siteOf,
} from '../src/reader/to-reader.ts';
import {
  READER_SUMMARY_KINDS,
  type ReaderPostInput,
  type ReaderSummaryKind,
  type StoredReaderSummary,
  type SummaryInput,
  type SummaryOutcome,
} from '../src/reader/types.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEV_VARS = path.join(HERE, '..', '.dev.vars');
const RESULTS_DIR = path.join(HERE, '..', 'eval-results');

/** The model `wrangler.toml` ships as `READER_MODEL`. Override with `--model` to compare another. */
const DEFAULT_MODEL = 'claude-sonnet-5-5';

/** The model `wrangler.toml` ships as `CLASSIFIER_MODEL`, which picks a kind under `--kind auto`. */
const DEFAULT_PICK_MODEL = 'claude-haiku-5-5';

/** How many mailbox messages a run reads when `--limit` is not given. */
const DEFAULT_LIMIT = 5;

/**
 * List prices in dollars per MILLION tokens, keyed by model-id prefix and matched longest-first.
 *
 * A prefix rather than an exact id so a pinned snapshot (`claude-haiku-4-5-20251001`) prices the
 * same as its alias. An unrecognised model prints "unknown price" rather than a confident zero —
 * a cost line that silently reads $0.0000 for a model nobody priced is worse than no cost line.
 */
const PRICES: { prefix: string; input: number; output: number }[] = [
  { prefix: 'claude-opus-5', input: 5, output: 25 },
  { prefix: 'claude-sonnet-5', input: 2, output: 10 },
  // Haiku 5.5's rate for a prompt of 100K tokens or fewer; above that it is $0.50 / $2.50.
  { prefix: 'claude-haiku-5-5', input: 0.1, output: 0.5 },
  { prefix: 'claude-haiku-4-5', input: 1, output: 5 },
];

/** Read one key out of `.dev.vars`, which is dotenv format: `KEY=value`, `#` comments, blanks. */
function readDevVar(name: string): string | undefined {
  let contents: string;
  try {
    contents = readFileSync(DEV_VARS, 'utf8');
  } catch {
    return undefined;
  }
  for (const line of contents.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const at = trimmed.indexOf('=');
    if (at === -1) continue;
    if (trimmed.slice(0, at).trim() !== name) continue;
    return trimmed
      .slice(at + 1)
      .trim()
      .replaceAll(/^["']|["']$/gu, '');
  }
  return undefined;
}

/** `.dev.vars` first, then the environment — the same precedence `eval:comms` uses. */
function credential(name: string): string {
  return readDevVar(name) ?? process.env[name] ?? '';
}

/** Every flag this script knows, so a value can be told from the next flag by name. */
const FLAGS = new Set([
  '--query',
  '--limit',
  '--ids',
  '--fixtures',
  '--instapaper',
  '--dry-run',
  '--model',
  '--kind',
  '--pick-only',
]);

/**
 * The value after a flag, or undefined when the flag is absent, trailing, or followed by one of
 * this script's OWN flags: `--ids --dry-run` asks for no ids, not for an id called `--dry-run`.
 * Swallowing the next flag would otherwise turn a typo into a run that quietly reads the whole
 * mailbox.
 *
 * Anything else is a value, however it is spelled. A leading `-` is not the test: `-from:x` is a
 * legitimate Gmail negation, and `--limit -1` has to REACH the positive-integer check rather than
 * read as a missing limit and fall back to the default.
 */
function flagValue(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  if (at === -1) return undefined;
  const value = process.argv[at + 1];
  return value === undefined || FLAGS.has(value) ? undefined : value;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

/** True when a value-taking flag was given but its value is absent or shaped like another flag. */
function missingValue(name: string): boolean {
  return hasFlag(name) && flagValue(name) === undefined;
}

/** `--model <id>`, else `READER_MODEL` from `.dev.vars` or the environment, else the shipped default. */
function chosenModel(): string {
  const flag = flagValue('--model') ?? '';
  if (flag !== '') return flag;
  const configured = credential('READER_MODEL');
  return configured === '' ? DEFAULT_MODEL : configured;
}

/** `CLASSIFIER_MODEL` from `.dev.vars` or the environment, else the shipped default. */
function chosenPickModel(pickOnly: boolean): string {
  const flag = pickOnly ? (flagValue('--model') ?? '') : '';
  if (flag !== '') return flag;
  const configured = credential('CLASSIFIER_MODEL');
  return configured === '' ? DEFAULT_PICK_MODEL : configured;
}

/** What one run was asked to do. */
interface Options {
  fixtures: boolean;
  instapaper: boolean;
  dryRun: boolean;
  model: string;
  /** `auto` lets the small model pick essay or roundup for each post, as the tick does. */
  kind: ReaderSummaryKind | 'auto';
  /** Stop after the pick: no summary call. */
  pickOnly: boolean;
  pickModel: string;
  query?: string;
  ids: string[];
  limit: number;
}

/** A positive integer written in decimal digits and nothing else — as `config.ts` parses the cap. */
const POSITIVE_INTEGER = /^\d+$/;

/**
 * The options, or `undefined` — after printing why — when a flag was given a value the run must
 * not guess at.
 */
function readOptions(): Options | undefined {
  const rawLimit = flagValue('--limit');
  // A silent fallback to the default here reads a different mailbox slice than the one asked
  // for, and on a billed run that is real money spent on the wrong posts.
  if (
    rawLimit !== undefined &&
    (!POSITIVE_INTEGER.test(rawLimit) || Number.parseInt(rawLimit, 10) < 1)
  ) {
    console.error('--limit takes a positive integer, e.g. --limit 5.');
    return undefined;
  }
  // A trailing or flag-shaped value here would otherwise read as the flag being simply absent —
  // silently running the wrong query, ids or model instead of refusing the run.
  if (
    missingValue('--query') ||
    missingValue('--ids') ||
    missingValue('--model') ||
    missingValue('--kind')
  ) {
    console.error('--query, --ids, --model and --kind each take a value.');
    return undefined;
  }
  const rawKind = flagValue('--kind') ?? 'essay';
  const kinds = [...READER_SUMMARY_KINDS, 'auto'] as const;
  const kind = kinds.find((known) => known === rawKind);
  if (kind === undefined) {
    console.error(`--kind takes one of ${kinds.join(', ')}.`);
    return undefined;
  }
  const pickOnly = hasFlag('--pick-only');
  if (pickOnly && hasFlag('--kind') && kind !== 'auto') {
    console.error('--pick-only picks the kind itself; drop --kind, or pass --kind auto.');
    return undefined;
  }
  const ids = (flagValue('--ids') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Number.parseInt(rawLimit, 10);
  const query = flagValue('--query');
  return {
    fixtures: hasFlag('--fixtures'),
    instapaper: hasFlag('--instapaper'),
    dryRun: hasFlag('--dry-run'),
    model: chosenModel(),
    kind: pickOnly ? 'auto' : kind,
    pickOnly,
    pickModel: chosenPickModel(pickOnly),
    ...(query === undefined ? {} : { query }),
    ids,
    limit,
  };
}

/** One post to run, named by whatever identifies it in this mode. */
interface Candidate {
  label: string;
  message: GmailMessage;
}

/**
 * The publication name for a message read outside the tick.
 *
 * The tick gets this from the roster row; a script pointed at an arbitrary mailbox has no roster,
 * so it reads the `From` display name and falls back to the address's local part. That is exactly
 * what discovery would seed the roster with, so the extractor sees the same input either way.
 */
function publicationName(message: GmailMessage): string {
  const from = parseAddress(headerValue(message.payload?.headers, 'From'));
  if (from === undefined) return 'unknown';
  return from.name ?? from.handle.split('@', 1)[0] ?? from.handle;
}

/** `ExtractedPost` as the summariser's seam wants it. */
function toSummaryInput(post: ExtractedPost, publication: string): ReaderPostInput {
  return {
    publication,
    ...(post.author === undefined ? {} : { author: post.author }),
    title: post.title,
    receivedAt: post.received_at,
    wordCount: post.word_count,
    text: post.text,
    html: post.html,
    canonicalUrl: post.canonical_url,
  };
}

function pad(label: string): string {
  return label.padEnd(15);
}

/** The extraction block — all a `--dry-run` prints but its request, and the header of a billed post. */
function printExtraction(label: string, publication: string, post: ExtractedPost): void {
  console.log(label);
  console.log(`  ${pad('publication')}${publication}`);
  console.log(`  ${pad('title')}${post.title}`);
  console.log(`  ${pad('author')}${post.author ?? '(none)'}`);
  console.log(`  ${pad('canonical URL')}${post.canonical_url ?? 'none → mailbox'}`);
  console.log(`  ${pad('word count')}${String(post.word_count)}`);
  console.log(`  ${pad('html_extracted')}${String(post.html_extracted)}`);
}

/**
 * What the summariser would send for this post, read off the request `buildReaderRequest`
 * actually builds — the same call `summarizePost` makes — so a dry run shows the real prompt
 * choice rather than a second copy of it: the kind's system prompt (its first line), the
 * overview its schema asks for, and the numbered links — the only URLs a Further reading or Links
 * item can ever carry. `none` for a post with no stored HTML, and for every Alerts post.
 */
function printRequest(input: SummaryInput): void {
  const request = buildReaderRequest(input);
  const overviewKeys = Object.keys(request.schema.properties.overview.properties);
  console.log(`  ${pad('prompt')}${request.system.split('. ', 1)[0] ?? ''}`);
  console.log(`  ${pad('overview')}${overviewKeys.join(', ')}`);
  const { links } = request;
  console.log(`  ${pad('links')}${links.length === 0 ? 'none' : String(links.length)}`);
  for (const link of links) console.log(`    [${String(link.n)}] ${link.url}`);
}

/**
 * What the pick would send for this post, read off the request `pickSummaryKind` builds: its system
 * prompt (the first line), the answers its schema allows, and the post it would read.
 */
function printPickRequest(post: ReaderPostInput): void {
  const { system, user } = buildPickRequest(post);
  console.log(`  ${pad('pick prompt')}${system.split('. ', 1)[0] ?? ''}`);
  console.log(`  ${pad('pick answers')}${READER_PICK_SCHEMA.properties.kind.enum.join(', ')}`);
  console.log(`  ${pad('pick input')}${String(user.length)} characters`);
}

/** A pick in one phrase: the kind, or what it fell back to and why. */
function pickPhrase(pick: KindPick): string {
  return pick.pick === 'picked' ? pick.kind : `failed → essay (${pick.error})`;
}

/**
 * One post under `--pick-only`: a single line, the pick and the title. A dry run prints the
 * request instead of making it.
 */
async function runPickOnly(post: ReaderPostInput, options: Options, apiKey: string): Promise<void> {
  if (options.dryRun) {
    console.log(post.title);
    printPickRequest(post);
    return;
  }
  const phrase =
    post.text === ''
      ? 'skipped (no readable body)'
      : pickPhrase(await pickSummaryKind(post, { apiKey, model: options.pickModel }));
  console.log(`${phrase.padEnd(9)}${post.title}`);
}

/**
 * Print what one post would send, then — unless the run is dry or the post has no body — pick its
 * kind when the run asks for that, summarise it, and print the summary. `noBody` is what to print
 * for a post with no text; undefined prints nothing.
 */
async function runPost(
  post: ReaderPostInput,
  options: Options,
  apiKey: string,
  noBody: string | undefined,
): Promise<{ pick?: KindPick; outcome?: SummaryOutcome }> {
  if (options.kind === 'auto') printPickRequest(post);
  else printRequest({ ...post, kind: options.kind });

  if (post.text === '') {
    if (noBody !== undefined) console.log(`  ${pad('OUTCOME')}${noBody}`);
    return {};
  }
  if (options.dryRun) return {};

  const config = { apiKey, model: options.model };
  if (options.kind !== 'auto') {
    const outcome = await summarizePost({ ...post, kind: options.kind }, config);
    printSummary(options.model, outcome);
    return { outcome };
  }

  const pick = await pickSummaryKind(post, { apiKey, model: options.pickModel });
  console.log(`  ${pad('auto-pick')}${pickPhrase(pick)}`);
  const input: SummaryInput = { ...post, kind: pick.kind };
  printRequest(input);
  const outcome = await summarizePost(input, config);
  printSummary(options.model, outcome);
  return { pick, outcome };
}

/** The dollars one call cost at list price, or undefined for a model this file has no price for. */
function estimateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | undefined {
  const price = PRICES.find((entry) => model.startsWith(entry.prefix));
  if (price === undefined) return undefined;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

/** A list of Further reading items (an essay's) or Links (a roundup's). */
function printFurtherReading(
  heading: string,
  items: readonly { url: string; title: string; note: string }[],
): void {
  console.log(`  ${heading}`);
  for (const item of items) {
    console.log(`    - ${item.title} — ${item.note}`);
    console.log(`      ${item.url}`);
  }
  if (items.length === 0) console.log('    (none)');
}

/** A done summary's overview, in its kind's own sections. */
function printOverview(summary: StoredReaderSummary): void {
  switch (summary.kind) {
    case 'roundup': {
      console.log('  highlights');
      for (const bullet of summary.overview.highlights) console.log(`    - ${bullet}`);
      if (summary.overview.highlights.length === 0) console.log('    (none)');
      printFurtherReading('links', summary.overview.further_reading);
      break;
    }
    case 'alerts': {
      console.log('  findings');
      for (const finding of summary.overview.findings) {
        const by = finding.deadline === undefined ? '' : ` (by ${finding.deadline})`;
        console.log(`    - [${finding.category}] ${finding.detail}${by}`);
      }
      if (summary.overview.findings.length === 0) {
        console.log('    (none — nothing notable; the tick would archive this post)');
      }
      break;
    }
    default: {
      const { overview } = summary;
      console.log('  novel ideas');
      for (const bullet of overview.novel_ideas) console.log(`    - ${bullet}`);
      if (overview.novel_ideas.length === 0) console.log('    (none — a restatement)');
      console.log('  evidence');
      for (const bullet of overview.evidence) console.log(`    - ${bullet}`);
      if (overview.evidence.length === 0) console.log('    (none)');
      console.log(`  ${pad('argument')}${overview.argument}`);
      console.log(`  ${pad('who should read')}${overview.who_should_read}`);
      printFurtherReading('further reading', overview.further_reading);
    }
  }
}

/** Everything a billed run prints below the extraction block. */
function printSummary(model: string, outcome: SummaryOutcome): void {
  switch (outcome.kind) {
    case 'done': {
      console.log(`  ${pad('kind')}${outcome.summary.kind}`);
      console.log(`  ${pad('headline')}${outcome.summary.headline}`);
      console.log(`  ${pad('gist')}${outcome.summary.gist}`);
      printOverview(outcome.summary);

      break;
    }
    case 'refused': {
      console.log(`  ${pad('OUTCOME')}refused`);

      break;
    }
    case 'systemic': {
      console.log(`  ${pad('OUTCOME')}systemic ${outcome.reason}: ${outcome.error}`);

      break;
    }
    default: {
      console.log(`  ${pad('OUTCOME')}${outcome.kind}: ${outcome.error}`);
    }
  }

  const usage = 'usage' in outcome ? outcome.usage : undefined;
  if (usage === undefined) {
    console.log(`  ${pad('usage')}(none reported)`);
    return;
  }
  const cost = estimateCost(model, usage.inputTokens, usage.outputTokens);
  const priced = cost === undefined ? 'unknown price' : `$${cost.toFixed(4)}`;
  console.log(
    `  ${pad('usage')}in ${String(usage.inputTokens)} · out ${String(usage.outputTokens)} · ${priced}`,
  );
}

/** Mint a token and pull the requested messages out of the personal mailbox. */
async function mailboxCandidates(options: Options): Promise<Candidate[] | undefined> {
  const clientId = credential('GMAIL_OAUTH_CLIENT_ID');
  const clientSecret = credential('GMAIL_OAUTH_CLIENT_SECRET');
  const refreshToken = credential('GMAIL_PERSONAL_REFRESH_TOKEN');
  const missing = [
    clientId === '' ? 'GMAIL_OAUTH_CLIENT_ID' : '',
    clientSecret === '' ? 'GMAIL_OAUTH_CLIENT_SECRET' : '',
    refreshToken === '' ? 'GMAIL_PERSONAL_REFRESH_TOKEN' : '',
  ].filter((name) => name !== '');
  if (missing.length > 0) {
    console.error(
      `Missing ${missing.join(', ')} in workers/.dev.vars or the environment — cannot read the mailbox.`,
    );
    console.error('Use --fixtures to replay the committed set without a Gmail credential.');
    return undefined;
  }

  const token = await fetchAccessToken(
    { GMAIL_OAUTH_CLIENT_ID: clientId, GMAIL_OAUTH_CLIENT_SECRET: clientSecret },
    refreshToken,
  );
  if (!token.ok) {
    console.error(`Could not mint an access token (${token.reason}): ${token.detail}`);
    return undefined;
  }

  const gmail = gmailClient(token.token);
  let ids = options.ids;
  if (ids.length === 0) {
    const listed = await gmail.listMessageIds({ q: options.query });
    if (!listed.ok) {
      console.error(`messages.list failed (${listed.reason}): ${listed.detail}`);
      return undefined;
    }
    ids = listed.value.ids.slice(0, options.limit);
    console.log(`${String(listed.value.ids.length)} matched; reading ${String(ids.length)}\n`);
  }

  const candidates: Candidate[] = [];
  for (const id of ids) {
    const fetched = await gmail.getMessage(id);
    if (!fetched.ok) {
      console.error(`messages.get ${id} failed (${fetched.reason}): ${fetched.detail}`);
      continue;
    }
    candidates.push({ label: id, message: fetched.value });
  }
  return candidates;
}

/**
 * The To Reader folder, as the tick would take it: oldest first, `--limit` of them, each read
 * through get_text and stripped the way the tick strips it, then summarised under the same
 * publication name the tick would give it. Read-only from end to end.
 */
async function runInstapaper(options: Options, apiKey: string): Promise<boolean> {
  const credentials = instapaperCredentials({
    INSTAPAPER_CONSUMER_KEY: credential('INSTAPAPER_CONSUMER_KEY'),
    INSTAPAPER_CONSUMER_SECRET: credential('INSTAPAPER_CONSUMER_SECRET'),
    INSTAPAPER_ACCESS_TOKEN: credential('INSTAPAPER_ACCESS_TOKEN'),
    INSTAPAPER_ACCESS_TOKEN_SECRET: credential('INSTAPAPER_ACCESS_TOKEN_SECRET'),
  });
  if (credentials === undefined) {
    console.error(
      'Missing one of INSTAPAPER_CONSUMER_KEY, _CONSUMER_SECRET, _ACCESS_TOKEN, ' +
        '_ACCESS_TOKEN_SECRET in workers/.dev.vars or the environment.',
    );
    return false;
  }

  const baseUrl = credential('INSTAPAPER_API_URL');
  const api = instapaperClient(credentials, baseUrl === '' ? {} : { baseUrl });
  let listing: Awaited<ReturnType<typeof listToReader>>;
  try {
    listing = await listToReader(api, options.limit);
  } catch (error) {
    console.error(
      `Could not list To Reader: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
  if (listing.kind === 'no-folder') {
    console.error(`Nothing to read: ${NO_FOLDER_ERROR}.`);
    return false;
  }
  console.log(
    `${String(listing.listed)} in To Reader; reading ${String(listing.marks.length)}, oldest first\n`,
  );

  const receivedAt = new Date().toISOString();
  for (const bookmark of listing.marks) {
    let html: string | undefined;
    try {
      html = await api.getText(bookmark.bookmarkId);
    } catch (error) {
      console.error(
        `get_text ${String(bookmark.bookmarkId)} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    const site = siteOf(bookmark.url);
    const title = articleTitle(bookmark.title, site);
    const { text, word_count: wordCount } =
      html === undefined ? { text: '', word_count: 0 } : articleText(html);
    const publication = articlePublication(undefined, site, new Map());
    const input: ReaderPostInput = {
      publication,
      title,
      receivedAt,
      wordCount,
      text,
      html: articleHtml(html, text),
      canonicalUrl: articleUrl(bookmark.url),
    };
    if (options.pickOnly) {
      await runPickOnly(input, options, apiKey);
      continue;
    }
    console.log(`bookmark ${String(bookmark.bookmarkId)}`);
    console.log(`  ${pad('publication')}${publication}`);
    console.log(`  ${pad('title')}${title}`);
    console.log(`  ${pad('site')}${site ?? '(none)'}`);
    console.log(`  ${pad('URL')}${articleUrl(bookmark.url) ?? '(none)'}`);
    console.log(`  ${pad('word count')}${String(wordCount)}`);
    await runPost(
      input,
      options,
      apiKey,
      `no readable body${html === undefined ? ' (error 1550)' : ''}`,
    );
    console.log('');
  }
  return true;
}

/** One post's row in the results file. */
interface ResultRow {
  label: string;
  publication: string;
  extraction: {
    title: string;
    author?: string | undefined;
    canonical_url?: string | undefined;
    word_count: number;
    html_extracted: boolean;
  };
  pick?: KindPick;
  outcome?: SummaryOutcome;
  /** The summary call's cost; a pick's is not reported. */
  costUsd?: number | undefined;
}

async function main(): Promise<void> {
  const options = readOptions();
  if (options === undefined) {
    // readOptions() already named the offending flag.
    process.exitCode = 1;
    return;
  }

  if (
    !options.fixtures &&
    !options.instapaper &&
    options.ids.length === 0 &&
    options.query === undefined
  ) {
    console.error(
      'Nothing to read. Pass --fixtures, --instapaper, --query "<gmail search>", or --ids a,b,c.',
    );
    process.exitCode = 1;
    return;
  }

  // The key is read BEFORE anything else happens on a billed run, so a missing one costs a Gmail
  // read of nothing rather than being discovered post by post.
  const apiKey = options.dryRun ? '' : credential('ANTHROPIC_API_KEY');
  if (!options.dryRun && apiKey === '') {
    console.error('No ANTHROPIC_API_KEY in workers/.dev.vars or the environment.');
    console.error('Add one, or pass --dry-run to stop after extraction.');
    process.exitCode = 1;
    return;
  }

  const model = options.pickOnly ? `${options.pickModel}, picks only` : options.model;
  if (options.instapaper) {
    console.log(
      `reader eval — Instapaper To Reader${options.dryRun ? ', text only' : `, model ${model}`}`,
    );
    if (!(await runInstapaper(options, apiKey))) process.exitCode = 1;
    return;
  }

  let candidates: Candidate[] | undefined;
  if (options.fixtures) {
    // Deliberately the ONLY header line in fixtures mode, and free of anything that varies:
    // this stdout is diffed by the demo's `verify`.
    console.log(
      `reader eval — ${String(READER_FIXTURES.length)} fixtures${options.dryRun ? ', extraction only' : `, model ${model}`}\n`,
    );
    candidates = READER_FIXTURES.map((fixture) => ({
      label: fixture.name,
      message: fixture.message,
    }));
  } else {
    console.log(
      `reader eval — mailbox${options.dryRun ? ', extraction only' : `, model ${model}`}`,
    );
    candidates = await mailboxCandidates(options);
  }
  if (candidates === undefined) {
    process.exitCode = 1;
    return;
  }

  const rows: ResultRow[] = [];
  for (const candidate of candidates) {
    const publication = publicationName(candidate.message);
    const post = extractPost(candidate.message, { name: publication });
    const input = toSummaryInput(post, publication);
    if (options.pickOnly) {
      await runPickOnly(input, options, apiKey);
      continue;
    }
    printExtraction(candidate.label, publication, post);

    const row: ResultRow = {
      label: candidate.label,
      publication,
      extraction: {
        title: post.title,
        author: post.author,
        canonical_url: post.canonical_url,
        word_count: post.word_count,
        html_extracted: post.html_extracted,
      },
    };

    const ran = await runPost(
      input,
      options,
      apiKey,
      options.dryRun ? undefined : 'skipped — no readable body',
    );
    if (ran.pick !== undefined) row.pick = ran.pick;
    if (ran.outcome !== undefined) {
      row.outcome = ran.outcome;
      const usage = 'usage' in ran.outcome ? ran.outcome.usage : undefined;
      row.costUsd =
        usage === undefined
          ? undefined
          : estimateCost(options.model, usage.inputTokens, usage.outputTokens);
    }

    rows.push(row);
    console.log('');
  }

  // `--dry-run` writes nothing and prints no path: the file's name is a timestamp, which would be
  // the one non-deterministic line in the output the demo diffs.
  // A `--pick-only` run has already said everything it knows in its lines.
  if (options.dryRun || options.pickOnly) return;

  const at = new Date().toISOString();
  const file = path.join(RESULTS_DIR, `${at.replaceAll(':', '-')}.json`);
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ at, model: options.model, rows }, undefined, 2)}\n`,
    'utf8',
  );
  console.log(`wrote ${file}`);
}

await main();
