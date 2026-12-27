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
// recorded, in one atomic append. A partial send answers 200 with the row, the URLs that didn't go
// and the reason; a send where nothing landed answers the first failure's status and sentence.
// Node runtime, for `node:crypto`.
// ---------------------------------------------------------------------------

export const runtime = 'nodejs';

/** The folder Send to Reader files into, matched exactly as the Worker's To Reader leg does. */
const TO_READER_FOLDER = 'To Reader';

/** How long the route keeps starting saves; each one can take up to Instapaper's 15 s timeout. */
const SEND_BUDGET_MS = 20_000;

const NO_TO_READER_FOLDER = `There is no “${TO_READER_FOLDER}” folder in Instapaper`;

/** A send failure's sentence up to its advice — the reason, as a partial send's toast quotes it. */
function reasonOf(failure: InstapaperFailure): string {
  return sendFailureResponse(failure).detail.split(' — ', 1)[0] ?? '';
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
      return jsonOk({ post: row, unsent: [] });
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
    let firstFailure: InstapaperFailure | undefined;
    for (const item of toSend) {
      if (Date.now() - startedAt >= SEND_BUDGET_MS) {
        unsent.push(item.url);
        firstFailure ??= { kind: 'unavailable', code: undefined };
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
      const { status, detail } = sendFailureResponse(
        firstFailure ?? { kind: 'unavailable', code: undefined },
      );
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
      unsent,
      ...(firstFailure === undefined ? {} : { reason: reasonOf(firstFailure) }),
    });
  },
);
