import { resolveIngestClient, withSession } from '@/lib/api/auth';
import { parseQueryParams, parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { createItemSchema, listItemsQuerySchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getItems } from '@/lib/data/items';
import { getInstapaperConfig } from '@/lib/instapaper/config';
import { isBareLink } from '@/lib/tasks/article-link';
import type { ItemType } from '@/lib/types';

// ---------------------------------------------------------------------------
// GET /api/items
// ---------------------------------------------------------------------------

export const GET = withSession(async (_session, request) => {
  const query = parseQueryParams(request, listItemsQuerySchema);
  if (query instanceof Response) return query;

  const { data, error } = await getItems(query);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data);
});

// ---------------------------------------------------------------------------
// POST /api/items
// ---------------------------------------------------------------------------

/**
 * The type of a top-level capture that names none: an article when all it holds is a link and it
 * isn't being filed, so a link shared from Siri is ready to dispatch without a model call. Only
 * where Instapaper is configured — anywhere else an article could never leave the Inbox. The tasks
 * store's `addTask` applies the same rule, so the optimistic row agrees.
 */
function defaultItemType(title: string, folderId: string | null | undefined): ItemType {
  const isArticle = folderId == null && isBareLink(title) && getInstapaperConfig() !== null;
  return isArticle ? 'article' : 'unclassified';
}

export async function POST(request: Request): Promise<Response> {
  const clientResult = await resolveIngestClient(request);
  // resolveIngestClient returns a Response directly on auth failure
  if (clientResult instanceof Response) return clientResult;

  const { supabase } = clientResult;

  const input = await parseRequestBody(request, createItemSchema);
  if (input instanceof Response) return input;

  // Resolve title: use `text` as a fallback (Siri raw-capture path)
  // Stryker disable next-line StringLiteral: AT_CEILING — TS-type-safety guard, unreachable at runtime — the schema refine() guarantees title or text is present, so `input.title ?? input.text` is never undefined.
  const resolvedTitle = input.title ?? input.text ?? '';
  const resolvedRawCapture = input.raw_capture ?? input.text ?? null;

  const { data, error } = await supabase
    .from('items')
    .insert({
      title: resolvedTitle,
      notes: input.notes ?? null,
      source_url: input.source_url ?? null,
      raw_capture: resolvedRawCapture,
      // A child is forced to `task` — except a `code` child (a story under an epic being
      // constructed in the inbox), which keeps its family. The DB trigger rejects any
      // family-mixing this doesn't (a code child under a task, or vice versa).
      item_type:
        input.parent_id == null
          ? (input.item_type ?? defaultItemType(resolvedTitle, input.folder_id))
          : input.item_type === 'code'
            ? 'code'
            : 'task',
      due_date: input.due_date ?? null,
      due_time: input.due_time ?? null,
      folder_id: input.folder_id ?? null,
      parent_id: input.parent_id ?? null,
      // A row with a parent_id is forced to `task`, which may never carry an intended project
      // (the DB CHECK is code-only) — null it out when a parent is present (belt-and-braces).
      intended_project_id: input.parent_id == null ? (input.intended_project_id ?? null) : null,
      status: 'active',
    })
    .select()
    .single();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data, 201);
}
