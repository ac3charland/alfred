import { withSession } from '@/lib/api/auth';
import { parseUUID } from '@/lib/api/params';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { sendDocActionItemsSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { sendDocActionItems } from '@/lib/data/reader-docs';

// POST /api/reader/docs/[id]/action-items — the ticked titles become Inbox items. The database
// function skips a title already sent, so a retry or a second tab can't make the same item twice.
export const POST = withSession(
  async (session, request, context: { params: Promise<{ id: string }> }) => {
    const { id: rawId } = await context.params;
    const id = parseUUID(rawId);
    if (id instanceof Response) return id;

    const input = await parseRequestBody(request, sendDocActionItemsSchema);
    if (input instanceof Response) return input;

    const { data, error } = await sendDocActionItems(session.supabase, id, input.titles);
    if (error) {
      const { status, message } = mapSupabaseError(error);
      return jsonError(status, message);
    }
    return data === null ? jsonError(404, 'Document not found') : jsonOk(data);
  },
);
