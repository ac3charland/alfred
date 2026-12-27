import { withSession } from '@/lib/api/auth';
import { parseUUID } from '@/lib/api/params';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { sendFurtherReadingSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import {
  appendFurtherReadingSent,
  getReaderPostForFurtherReading,
  getReaderPostListItem,
} from '@/lib/data/reader';
import {
  type InstapaperFailure,
  addBookmark,
  buildLinkBookmarkParams,
  listFolders,
  sendFailureResponse,
} from '@/lib/instapaper/bookmark';
import { getInstapaperConfig } from '@/lib/instapaper/config';
import { furtherReadingOf, isReaderOverview } from '@/lib/reader/overview';
import type { ReaderFurtherReading } from '@/lib/types';

// ---------------------------------------------------------------------------
// POST /api/reader/posts/[id]/further-reading — send ticked Further reading links
//
// `{ destination: 'reader' | 'instapaper', urls }`. Each link is saved to Instapaper by URL, with
// the summariser's title and note: `instapaper` to Unread, `reader` into the folder titled exactly
// "To Reader", which the Worker's To Reader leg takes in and summarises like any article the owner
// files there by hand — so "Send to Reader" needs no Worker change and no page fetcher.
//
// Only URLs the post's CURRENT overview lists are sent (a re-summarise can reword the list under
// an open tab), and none already sent to either destination: a send with nothing left answers the
// row unchanged. Links are saved one at a time, and the route stops STARTING saves after
// `SEND_BUDGET_MS` so it answers inside the function's time limit. Only confirmed saves are
// recorded, in one atomic append. A partial send answers 200 with the row, how many links it
// tried, the URLs that didn't go and the reason; a send where nothing landed answers the first failure's status and sentence.
// Node runtime, for `node:crypto`.
// ---------------------------------------------------------------------------

export const runtime = 'nodejs';

/**
 * The function's own limit, set above the worst case rather than left to the platform default:
 * the folder list (up to 15 s) and saves started until `SEND_BUDGET_MS`, the last of which can
 * take Instapaper's full 15 s timeout — about 35 s in all.
 */
export const maxDuration = 60;

/** The folder Send to Reader files into, matched exactly as the Worker's To Reader leg does. */
const TO_READER_FOLDER = 'To Reader';

/** How long the route keeps starting saves; each one can take up to Instapaper's 15 s timeout. */
const SEND_BUDGET_MS = 20_000;

const NO_TO_READER_FOLDER = `There is no “${TO_READER_FOLDER}” folder in Instapaper`;

/**
 * The refusals whose post-send sentence talks about "this post": a link send words them for the
 * link. Every other failure (rate limit, credentials, Premium, no answer) reads the same either way.
 */
const LINK_FAILURES: Partial<Record<string, { status: 422; detail: string }>> = {
  'invalid-url': { status: 422, detail: "Instapaper didn't accept that link" },
  'needs-content': { status: 422, detail: "Instapaper couldn't fetch that link" },
  'opted-out': { status: 422, detail: "That link's publication has opted out of Instapaper" },
};

/** A failed link save as the route answers it: its status, and the sentence the toast says. */
function linkFailure(failure: InstapaperFailure): { status: number; detail: string } {
  const worded = failure.kind === 'refused' ? LINK_FAILURES[failure.refusal] : undefined;
  return worded ?? sendFailureResponse(failure);
}

/** What a link not started for want of time is reported as. */
const OUT_OF_TIME = 'alfred ran out of time';

/** A failure's sentence up to its advice — the reason, as a partial send's toast quotes it. */
function reasonOf(failure: InstapaperFailure | 'out-of-time'): string {
  if (failure === 'out-of-time') return OUT_OF_TIME;
  return linkFailure(failure).detail.split(' — ', 1)[0] ?? '';
}

export const POST = withSession(
  async (session, request, context: { params: Promise<{ id: string }> }) => {
    const startedAt = Date.now();
    const { id: rawId } = await context.params;
    const id = parseUUID(rawId);
    if (id instanceof Response) return id;

    const config = getInstapaperConfig();
    if (config === null) return jsonError(501, "Instapaper isn't set up on this deployment");

    const input = await parseRequestBody(request, sendFurtherReadingSchema);
    if (input instanceof Response) return input;

    const { data: post, error: readError } = await getReaderPostForFurtherReading(
      session.supabase,
      id,
    );
    if (readError) {
      const { status, message } = mapSupabaseError(readError);
      return jsonError(status, message);
    }
    if (post === null) return jsonError(404, 'Post not found');

    const offered = new Map<string, ReaderFurtherReading>(
      (isReaderOverview(post.overview) ? furtherReadingOf(post.overview) : []).map((item) => [
        item.url,
        item,
      ]),
    );
    const sent = new Set([...post.further_sent_reader, ...post.further_sent_instapaper]);
    const toSend = [...new Set(input.urls)]
      .filter((url) => !sent.has(url))
      .flatMap((url) => {
        const item = offered.get(url);
        return item === undefined ? [] : [item];
      });

    if (toSend.length === 0) {
      const { data: row, error } = await getReaderPostListItem(session.supabase, id);
      if (error) {
        const { status, message } = mapSupabaseError(error);
        return jsonError(status, message);
      }
      if (row === null) return jsonError(404, 'Post not found');
      return jsonOk({ post: row, attempted: 0, unsent: [] });
    }

    let folderId: number | undefined;
    if (input.destination === 'reader') {
      const folders = await listFolders(config);
      if (folders.kind !== 'listed') {
        const { status, detail } = sendFailureResponse(folders);
        return jsonError(status, detail);
      }
      folderId = folders.folders.find((folder) => folder.title === TO_READER_FOLDER)?.folderId;
      if (folderId === undefined) return jsonError(409, NO_TO_READER_FOLDER);
    }

    const landed: string[] = [];
    const unsent: string[] = [];
    let firstFailure: InstapaperFailure | 'out-of-time' | undefined;
    for (const item of toSend) {
      if (Date.now() - startedAt >= SEND_BUDGET_MS) {
        unsent.push(item.url);
        firstFailure ??= 'out-of-time';
        continue;
      }
      const outcome = await addBookmark(config, buildLinkBookmarkParams(item, folderId));
      if (outcome.kind === 'saved') {
        landed.push(item.url);
      } else {
        unsent.push(item.url);
        firstFailure ??= outcome;
        console.warn('reader: further reading send saved nothing', {
          postId: id,
          destination: input.destination,
          outcome: outcome.kind,
          code: outcome.code,
        });
      }
    }

    if (landed.length === 0) {
      const failure =
        firstFailure === undefined || firstFailure === 'out-of-time'
          ? ({ kind: 'unavailable', code: undefined } as const)
          : firstFailure;
      const { status, detail } = linkFailure(failure);
      return jsonError(status, detail);
    }

    const { data: saved, error: appendError } = await appendFurtherReadingSent(
      session.supabase,
      id,
      input.destination,
      landed,
    );
    if (appendError || saved === null) {
      console.error('reader further reading send: saved, but could not record it', appendError);
      return jsonError(500, "Sent to Instapaper, but couldn't mark the links as sent");
    }

    return jsonOk({
      post: saved,
      attempted: toSend.length,
      unsent,
      ...(firstFailure === undefined ? {} : { reason: reasonOf(firstFailure) }),
    });
  },
);
