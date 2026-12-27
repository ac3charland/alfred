import { withSession } from '@/lib/api/auth';
import { parseUUID } from '@/lib/api/params';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getReaderDocBody } from '@/lib/data/reader-docs';

// GET /api/reader/docs/[id]/body — one document's text, read when it is opened. 404 while neither
// the document nor its story holds any: the Reader's tick is still to fetch it.
export const GET = withSession(
  async (session, _request, context: { params: Promise<{ id: string }> }) => {
    const { id: rawId } = await context.params;
    const id = parseUUID(rawId);
    if (id instanceof Response) return id;

    const { data, error } = await getReaderDocBody(session.supabase, id);
    if (error) {
      const { status, message } = mapSupabaseError(error);
      return jsonError(status, message);
    }
    return data === null ? jsonError(404, 'That document has no text yet') : jsonOk(data);
  },
);
