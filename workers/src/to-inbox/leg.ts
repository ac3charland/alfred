/**
 * The To Inbox leg: an article the owner moves into an Instapaper folder named "To Inbox" has each
 * of its highlights noted "TODO …" turned into an ordinary Inbox item.
 *
 * It shares the one-minute notify cron (`index.ts` runs it after the tick, every fifth minute)
 * because the account has no trigger left. A run lists the folder, reads which highlights are
 * already recorded, and then does one of two things per article:
 *
 *   an unrecorded TODO    capture it, and leave the article where it is
 *   every TODO recorded   move the article to Reference
 *
 * So an article is always captured on one run and moved on a later one. An article with no TODO is
 * left alone and is not a failure: the folder that won't empty is the owner's sign of a typo or a
 * highlight that hasn't synced. Both folders are matched by exact title and never created.
 *
 * Every failure leaves the article in its folder and is stamped on `reader_health` in the owner's
 * words, which the Reader header quotes.
 */
import { instapaperClient, instapaperCredentials } from '../instapaper/client';
import type { InstapaperApi, InstapaperEnv } from '../instapaper/types';
import { instapaperFailureWords, stopsTheLeg } from '../reader/to-reader';
import type { SupabaseEnv } from '../supabase';
import { captureTodos, recordedHighlights, stampHealth } from './store';
import { type TodoArticle, planArticles, todoArticles } from './todo';

export const TO_INBOX_FOLDER = 'To Inbox';
export const REFERENCE_FOLDER = 'Reference';

/** At most this many captures and moves in one run, one subrequest each. */
export const ACTIONS_PER_RUN = 10;

/**
 * The most subrequests one run makes: the folder list, the listing, the ledger read, the actions
 * and the health stamp. The notify tick must have left this many of its 50 unspent.
 */
export const TO_INBOX_SUBREQUESTS = 3 + ACTIONS_PER_RUN + 1;

const LEDGER_ERROR = "alfred couldn't read its own records";

export interface ToInboxEnv extends SupabaseEnv, InstapaperEnv {}

/** What one run did, for its log line. `failures` are the technical words, not the stamped ones. */
export type ToInboxSummary =
  | { skipped: 'unconfigured' }
  | { listed: number; captured: number; moved: number; failures: string[] };

/** A run's tally, and the last failure in the owner's words. */
interface Run {
  listed: number;
  captured: number;
  moved: number;
  failures: string[];
  stamped: string | undefined;
}

/** Run the leg once. Never throws, and stamps nothing without the four Instapaper secrets. */
export async function runToInboxLeg(env: ToInboxEnv, now: Date): Promise<ToInboxSummary> {
  const credentials = instapaperCredentials(env);
  if (credentials === undefined) return { skipped: 'unconfigured' };

  const run: Run = { listed: 0, captured: 0, moved: 0, failures: [], stamped: undefined };
  await work(env, instapaperClient(credentials), run);
  await stampHealth(env, now, run.stamped);
  const { listed, captured, moved, failures } = run;
  return { listed, captured, moved, failures };
}

function fail(run: Run, words: string, detail = words): void {
  run.stamped = words;
  run.failures.push(detail);
}

async function work(env: ToInboxEnv, api: InstapaperApi, run: Run): Promise<void> {
  let referenceId: number | undefined;
  let articles: TodoArticle[];
  try {
    const folders = await api.listFolders();
    const folderId = (title: string) =>
      folders.find((candidate) => candidate.title === title)?.folderId;
    const toInboxId = folderId(TO_INBOX_FOLDER);
    if (toInboxId === undefined) {
      fail(run, noFolder(TO_INBOX_FOLDER));
      return;
    }
    referenceId = folderId(REFERENCE_FOLDER);
    const listing = await api.listWithHighlights(toInboxId);
    run.listed = listing.bookmarks.length;
    articles = todoArticles(listing);
  } catch (error) {
    fail(run, instapaperFailureWords(error), message(error));
    return;
  }
  if (articles.length === 0) return;

  let recorded: Set<number>;
  try {
    recorded = await recordedHighlights(
      env,
      articles.flatMap((article) => article.todos.map((todo) => todo.highlight_id)),
    );
  } catch (error) {
    fail(run, LEDGER_ERROR, message(error));
    return;
  }

  const plan = planArticles(articles, recorded);
  const captures = plan.capture.slice(0, ACTIONS_PER_RUN);
  for (const article of captures) {
    try {
      run.captured += await captureTodos(env, article);
    } catch (error) {
      fail(run, `alfred couldn't save the TODOs in “${article.title}”`, message(error));
    }
  }

  const moves = plan.move.slice(0, ACTIONS_PER_RUN - captures.length);
  if (moves.length === 0) return;
  if (referenceId === undefined) {
    fail(run, noFolder(REFERENCE_FOLDER));
    return;
  }
  for (const article of moves) {
    try {
      await api.move(article.bookmarkId, referenceId);
      run.moved += 1;
    } catch (error) {
      fail(run, instapaperFailureWords(error), message(error));
      if (stopsTheLeg(error)) return;
    }
  }
}

function noFolder(title: string): string {
  return `there is no “${title}” folder in Instapaper`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
