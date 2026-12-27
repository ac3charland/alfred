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
  type FailedOutcome,
  addBookmark,
  buildLinkBookmarkParams,
  listFolders,
  sendFailureResponse,
} from '@/lib/instapaper/bookmark';
import { type InstapaperConfig, getInstapaperConfig } from '@/lib/instapaper/config';
import { furtherReadingOf } from '@/lib/reader/overview';

// ---------------------------------------------------------------------------
// POST /api/reader/posts/[id]/further-reading — save ticked Further reading links to Instapaper
//
// `destination: 'reader'` saves into the owner's "To Reader" folder, where the Worker's tick picks
// each one up and summarises it; `'instapaper'` saves to Unread. The requested URLs are cut down to
// those still in the post's overview (a re-summarise can rewrite it under an open tab) and not
// already sent to either place. Titles and notes come from the stored list, never the request.
//
// Links are saved one at a time, and no new save starts after `SEND_BUDGET_MS`, so the route
// answers inside its function limit. Only confirmed saves are recorded. A partial send answers 200
// with what didn't go; a send where nothing landed answers the first failure. Node runtime, for
// `node:crypto`.
// ---------------------------------------------------------------------------

export const runtime = 'nodejs';

/** The folder the Worker's tick takes articles from, matched exactly as it matches it. */
const TO_READER_FOLDER = 'To Reader';

const SEND_BUDGET_MS = 20_000;

/** A failure's sentence without its advice, to sit inside "… for the rest". */
function clause(sentence: string): string {
  return sentence.split(' — ', 1)[0] ?? sentence;
}

function refused(outcome: FailedOutcome): Response {
  const { status, detail } = sendFailureResponse(outcome);
  return jsonError(status, detail);
}

/** The "To Reader" folder's id, or the response that says why there isn't one. */
async function toReaderFolder(config: InstapaperConfig): Promise<number | Response> {
  const listed = await listFolders(config);
  if (listed.kind !== 'listed') return refused(listed);
  const folder = listed.folders.find((candidate) => candidate.title === TO_READER_FOLDER);
  return (
    folder?.folderId ?? jsonError(409, `There is no “${TO_READER_FOLDER}” folder in Instapaper`)
  );
}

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

    const offered = new Map(furtherReadingOf(post.overview).map((item) => [item.url, item]));
    const sent = new Set([...post.further_sent_reader, ...post.further_sent_instapaper]);
    const links = [...new Set(urls)].flatMap((url) => {
      const link = sent.has(url) ? undefined : offered.get(url);
      return link === undefined ? [] : [link];
    });

    if (links.length === 0) {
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
      const folder = await toReaderFolder(config);
      if (folder instanceof Response) return folder;
      folderId = folder;
    }

    const saved: string[] = [];
    const unsent: string[] = [];
    let failure: FailedOutcome | undefined;
    for (const link of links) {
      if (Date.now() - startedAt >= SEND_BUDGET_MS) {
        unsent.push(link.url);
        continue;
      }
      const outcome = await addBookmark(config, buildLinkBookmarkParams(link, folderId));
      if (outcome.kind === 'saved') {
        saved.push(link.url);
        continue;
      }
      console.warn('reader: further-reading send saved nothing for a link', {
        postId: id,
        outcome: outcome.kind,
        code: outcome.code,
      });
      failure ??= outcome;
      unsent.push(link.url);
    }

    if (saved.length === 0) return refused(failure ?? { kind: 'unavailable', code: undefined });

    const { data: row, error } = await appendFurtherReadingSent(
      session.supabase,
      id,
      destination,
      saved,
    );
    if (error || row === null) {
      console.error('reader: saved to Instapaper, but could not record the links', error);
      return jsonError(500, "Saved to Instapaper, but couldn't mark the links as sent");
    }

    if (unsent.length === 0) return jsonOk({ post: row, unsent });
    const detail =
      failure === undefined
        ? 'Instapaper was too slow'
        : clause(sendFailureResponse(failure).detail);
    return jsonOk({ post: row, unsent, detail });
  },
);
