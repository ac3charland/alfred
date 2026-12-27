import { withSession } from '@/lib/api/auth';
import { parseUUID } from '@/lib/api/params';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { patchReaderDocSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getReaderDocSummaryState, patchReaderDoc } from '@/lib/data/reader-docs';

const ALREADY_QUEUED = 'That summary is already queued';

// PATCH /api/reader/docs/[id] — `{ read }`, `{ seen: true }` or `{ resummarize: true }`. Nothing
// here commits to the document's repo. A re-summary of a spec is refused, because a spec's gist is
// its own sentence, and so is one that is already waiting for the Reader's tick.
export const PATCH = withSession(
  async (session, request, context: { params: Promise<{ id: string }> }) => {
    const { id: rawId } = await context.params;
    const id = parseUUID(rawId);
    if (id instanceof Response) return id;

    const input = await parseRequestBody(request, patchReaderDocSchema);
    if (input instanceof Response) return input;

    const resummarizing = 'resummarize' in input;
    if (resummarizing) {
      const { data: stored, error } = await getReaderDocSummaryState(session.supabase, id);
      if (error) {
        const { status, message } = mapSupabaseError(error);
        return jsonError(status, message);
      }
      if (stored === null) return jsonError(404, 'Document not found');
      if (stored.kind === 'spec') return jsonError(409, 'A spec has no summary to retry');
      if (stored.summary_state === 'pending') return jsonError(409, ALREADY_QUEUED);
    }

    const { data, error } = await patchReaderDoc(session.supabase, id, input, new Date());
    if (error) {
      const { status, message } = mapSupabaseError(error);
      return jsonError(status, message);
    }
    if (data === null) {
      // The pre-read found the row, so the write's own guard refused it: queued in between.
      return resummarizing ? jsonError(409, ALREADY_QUEUED) : jsonError(404, 'Document not found');
    }
    return jsonOk(data);
  },
);
