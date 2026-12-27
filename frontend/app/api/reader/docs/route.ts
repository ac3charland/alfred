import { withSession } from '@/lib/api/auth';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getReaderDocs } from '@/lib/data/reader-docs';

// GET /api/reader/docs — the Specs & spikes view's own re-read. The shell seeds the first paint;
// this serves the refresh when the tab returns. No row carries its text.
export const GET = withSession(async (session) => {
  const { data, error } = await getReaderDocs(session.supabase);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }
  return jsonOk(data);
});
