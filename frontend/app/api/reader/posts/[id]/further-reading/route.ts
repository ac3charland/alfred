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
  sendFailureCause,
  sendFailureResponse,
} from '@/lib/instapaper/bookmark';
import { getInstapaperConfig } from '@/lib/instapaper/config';
import { furtherReading, isReaderOverview } from '@/lib/reader/overview';

// ---------------------------------------------------------------------------
// POST /api/reader/posts/[id]/further-reading — send ticked further-reading links on
//
// `instapaper` saves each link to the owner's Unread list. `reader` saves it into the Instapaper
// folder "To Reader", which the Worker's Reader tick already takes in and summarises — so the
// whole back half of "send to the Reader" is that leg, and nothing here fetches a page.
//
// A URL is sent only if the post's CURRENT overview lists it (a re-summarise can rewrite the list
// under an open tab) and neither destination has it already; with none left, the row is answered
// unchanged. Links are saved one at a time, in the order the post links them, and only confirmed
// saves are recorded: a partial send answers 200 with what did not go, a send where nothing landed
// answers the first failure. No new save starts after SAVE_WINDOW_MS, so the route answers inside
// its function limit however slow Instapaper is.
//
// Node runtime, for `node:crypto`. Logging names the post and Instapaper's error code — never a
// credential or a signed header.
// ---------------------------------------------------------------------------

export const runtime = 'nodejs';

/** A folder listing, then saves for up to SAVE_WINDOW_MS, then one last save's own timeout. */
export const maxDuration = 60;

const SAVE_WINDOW_MS = 20_000;

/** Matched exactly, as the Worker's leg matches it. */
const TO_READER_FOLDER = 'To Reader';

const NO_FOLDER = `There is no “${TO_READER_FOLDER}” folder in Instapaper`;

export const POST = withSession(
  async (session, request, context: { params: Promise<{ id: string }> }) => {
    const startedAt = Date.now();
    const config = getInstapaperConfig();
    if (config === null) return jsonError(501, "Instapaper isn't set up on this deployment");

    const { id: rawId } = await context.params;
    const id = parseUUID(rawId);
    if (id instanceof Response) return id;

    const input = await parseRequestBody(request, sendFurtherReadingSchema);
    if (input instanceof Response) return input;
    const { destination, urls } = input;

    const { data: post, error: readError } = await getReaderPostForFurtherReading(
      session.supabase,
      id,
    );
    if (readError) {
      const { status, message } = mapSupabaseError(readError);
      return jsonError(status, message);
    }
    if (post === null) return jsonError(404, 'Post not found');

    const offered = isReaderOverview(post.overview) ? furtherReading(post.overview) : [];
    const wanted = new Set(urls);
    const sent = new Set([...post.further_sent_reader, ...post.further_sent_instapaper]);
    const picks = offered.filter((item) => wanted.has(item.url) && !sent.has(item.url));

    if (picks.length === 0) {
      const { data: row, error } = await getReaderPostListItem(session.supabase, id);
      if (error) {
        const { status, message } = mapSupabaseError(error);
        return jsonError(status, message);
      }
      if (row === null) return jsonError(404, 'Post not found');
      return jsonOk({ post: row, unsent: [] });
    }

    let folderId: number | undefined;
    if (destination === 'reader') {
      const listing = await listFolders(config);
      if (listing.kind !== 'listed') return failed(id, listing);
      folderId = listing.folders.find((folder) => folder.title === TO_READER_FOLDER)?.folderId;
      if (folderId === undefined) return jsonError(409, NO_FOLDER);
    }

    const landed: string[] = [];
    const unsent: string[] = [];
    let failure: InstapaperFailure | undefined;
    for (const pick of picks) {
      if (Date.now() - startedAt >= SAVE_WINDOW_MS) {
        unsent.push(pick.url);
        continue;
      }
      const outcome = await addBookmark(config, buildLinkBookmarkParams(pick, folderId));
      if (outcome.kind === 'saved') {
        landed.push(pick.url);
      } else {
        unsent.push(pick.url);
        failure ??= outcome;
      }
    }

    if (landed.length === 0) {
      return failed(id, failure ?? { kind: 'unavailable', code: undefined });
    }

    const { data: saved, error: appendError } = await appendFurtherReadingSent(
      session.supabase,
      id,
      destination,
      landed,
    );
    if (appendError || saved === null) {
      // The links are in Instapaper; only the marks are missing, and a second send of one moves
      // the bookmark it already made rather than making another.
      console.error('reader further reading: saved, but could not record the links', appendError);
      return jsonError(500, "Saved to Instapaper, but couldn't mark the links as sent");
    }

    if (unsent.length === 0) return jsonOk({ post: saved, unsent });
    console.warn('reader: further reading send saved only some links', {
      postId: id,
      unsent: unsent.length,
      code: failure?.code,
    });
    const detail = failure === undefined ? 'Instapaper was too slow' : sendFailureCause(failure);
    return jsonOk({ post: saved, unsent, detail });
  },
);

/** The answer to a send that saved nothing: Instapaper's status and the owner's sentence. */
function failed(postId: string, outcome: InstapaperFailure): Response {
  console.warn('reader: further reading send saved nothing', {
    postId,
    outcome: outcome.kind,
    code: outcome.code,
  });
  const { status, detail } = sendFailureResponse(outcome);
  return jsonError(status, detail);
}
