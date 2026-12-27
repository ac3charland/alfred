import { withSession } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { sendArticlesSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import {
  type LinkSaveFailure,
  TO_READER_FOLDER,
  addBookmark,
  buildArticleBookmarkParams,
  listFolders,
  partialWords,
} from '@/lib/instapaper/bookmark';
import { type InstapaperConfig, getInstapaperConfig } from '@/lib/instapaper/config';
import { type ArticleSource, articleLink, articleNote, linkKey } from '@/lib/tasks/article-link';

// ---------------------------------------------------------------------------
// POST /api/reader/articles — dispatch article rows from the Inbox to the Reader
//
// Each row's link is saved into the owner's Instapaper folder "To Reader", which the Worker's tick
// already empties into the reading list, and the row is then deleted. Nothing here fetches the
// page or writes a Reader post.
//
// Every item is checked before anything leaves the building: an undispatched, childless ROOT
// article row holding exactly one link, or the first that isn't is named in a 409 (404 when it
// isn't there at all) and nothing is saved.
//
// Save first, then consume. Only the items whose link Instapaper confirmed are deleted, so a
// refusal loses nothing: the item is answered in `unsent` with the reason, and its row goes back
// to the Inbox. If the delete itself fails the rows are still there, and dispatching again saves
// the same URL, which Instapaper answers with the same bookmark. The reverse order could lose an
// article.
//
// Links are saved one at a time, each distinct link once: items sharing a link share its save, its
// outcome, and a note holding both items' words. Saves stop STARTING once SAVE_WINDOW_MS has gone
// by since the request arrived, folder listing included, so the route answers inside its limit.
// alfred never creates the folder: without it every item stays, and the reason says so.
//
// Logging names items, outcomes and Instapaper's error codes — never a link, a note or the
// credentials.
// ---------------------------------------------------------------------------

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * How long after the request arrives the route keeps starting saves. Each may take up to its own
 * 15 s timeout, so the last one ends by ~35 s — with room for the delete.
 */
const SAVE_WINDOW_MS = 20_000;

/** The columns the checks and the save read. */
const ITEM_COLUMNS = 'id,title,notes,source_url,item_type,parent_id,dispatched_at';

interface StoredArticle extends ArticleSource {
  id: string;
  item_type: string;
  parent_id: string | null;
  dispatched_at: string | null;
}

/** One distinct link, and the items it was found in. */
interface LinkToSave {
  url: string;
  items: StoredArticle[];
}

/** An item still in the Inbox, and why. */
interface UnsentItem {
  id: string;
  reason: string;
}

/** The link this item sends, or why it can't be sent. */
function linkOrRefusal(
  item: StoredArticle,
  hasChildren: boolean,
): { url: string } | { refusal: string } {
  if (item.item_type !== 'article') return { refusal: 'is not an article' };
  if (item.parent_id !== null) return { refusal: 'is a subtask' };
  if (hasChildren) return { refusal: 'has subtasks' };
  if (item.dispatched_at !== null) return { refusal: 'has already been dispatched' };
  const link = articleLink(item);
  if (link.kind === 'none') return { refusal: 'needs a link' };
  if (link.kind === 'many') return { refusal: 'has more than one link' };
  return { url: link.url };
}

/** Every item's words about a link, once each — two items can hold the same link. */
function sharedNote(items: readonly StoredArticle[]): string {
  const notes = items.map((item) => articleNote(item)).filter((note) => note !== '');
  return [...new Set(notes)].join('\n\n');
}

function logFailure(message: string, link: LinkToSave, failure: LinkSaveFailure): void {
  console.warn(message, {
    itemIds: link.items.map((item) => item.id),
    outcome: failure.kind,
    code: failure.kind === 'out-of-time' ? undefined : failure.code,
  });
}

/** Save each link into the To Reader folder; answers per item. Never throws. */
async function saveLinks(
  config: InstapaperConfig,
  links: readonly LinkToSave[],
  started: number,
): Promise<{ saved: string[]; unsent: UnsentItem[] }> {
  const allUnsent = (reason: string) => ({
    saved: [],
    unsent: links.flatMap((link) => link.items.map(({ id }) => ({ id, reason }))),
  });

  const listing = await listFolders(config);
  if (listing.kind !== 'listed') {
    for (const link of links) logFailure('reader: article folder listing failed', link, listing);
    return allUnsent(partialWords(listing));
  }
  const folder = listing.folders.find((candidate) => candidate.title === TO_READER_FOLDER);
  if (folder === undefined) {
    return allUnsent(`there is no “${TO_READER_FOLDER}” folder in Instapaper`);
  }

  const saved: string[] = [];
  const unsent: UnsentItem[] = [];
  for (const link of links) {
    const outcome =
      performance.now() - started >= SAVE_WINDOW_MS
        ? ({ kind: 'out-of-time' } as const)
        : await addBookmark(
            config,
            buildArticleBookmarkParams(link.url, sharedNote(link.items), folder.folderId),
          );
    if (outcome.kind === 'saved') {
      saved.push(...link.items.map((item) => item.id));
      continue;
    }
    logFailure('reader: article save failed', link, outcome);
    const reason = partialWords(outcome);
    unsent.push(...link.items.map(({ id }) => ({ id, reason })));
  }
  return { saved, unsent };
}

export const POST = withSession(async (session, request) => {
  const started = performance.now();
  // Checked first: a deployment without Instapaper has nothing to offer whatever the request says.
  const config = getInstapaperConfig();
  if (config === null) return jsonError(501, "Instapaper isn't set up on this deployment");

  const input = await parseRequestBody(request, sendArticlesSchema);
  if (input instanceof Response) return input;
  const ids = [...new Set(input.ids)];
  const { supabase } = session;

  const { data: rows, error: readError } = await supabase
    .from('items')
    .select(ITEM_COLUMNS)
    .in('id', ids);
  if (readError) {
    const { status, message } = mapSupabaseError(readError);
    return jsonError(status, message);
  }

  const { data: children, error: childrenError } = await supabase
    .from('items')
    .select('parent_id')
    .in('parent_id', ids);
  if (childrenError) {
    const { status, message } = mapSupabaseError(childrenError);
    return jsonError(status, message);
  }

  const byId = new Map<string, StoredArticle>(rows.map((row) => [row.id, row]));
  const parents = new Set(children.map((child) => child.parent_id));
  const links = new Map<string, LinkToSave>();
  for (const id of ids) {
    const item = byId.get(id);
    if (item === undefined) return jsonError(404, `Item ${id} not found`);
    const found = linkOrRefusal(item, parents.has(id));
    if ('refusal' in found) return jsonError(409, `Item ${id} ${found.refusal}`);
    const key = linkKey(found.url);
    const link = links.get(key);
    if (link === undefined) links.set(key, { url: found.url, items: [item] });
    else link.items.push(item);
  }

  const { saved, unsent } = await saveLinks(config, [...links.values()], started);

  if (saved.length > 0) {
    const { error } = await supabase.rpc('consume_article_items', { p_ids: saved });
    if (error) {
      // The code and message only: a constraint violation's `details` quotes the failing row.
      console.error('reader: articles saved, but could not be consumed', {
        itemIds: saved,
        code: error.code,
        message: error.message,
      });
      return jsonError(500, "Saved to Instapaper, but couldn't take the articles out of the Inbox");
    }
  }
  return jsonOk({ sent: saved, unsent });
});
