import { resolveLedgerClient } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { recordedRowSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { recordCodeSession } from '@/lib/data/code';

// ---------------------------------------------------------------------------
// POST /api/code/sessions/record — one write from the recording hook, for the session it runs in.
//
// Lands through `record_code_session`, which owns the merge with the backfill and prices the
// usage, so a caller can send neither a cost nor a prompt source.
//
// The ledger key OR the owner's session (`resolveLedgerClient`); the ingest key is refused.
// ---------------------------------------------------------------------------

export async function POST(request: Request): Promise<Response> {
  const supabase = await resolveLedgerClient(request);
  if (supabase instanceof Response) return supabase;

  const row = await parseRequestBody(request, recordedRowSchema);
  if (row instanceof Response) return row;

  const { data, error } = await recordCodeSession(supabase, row);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk({ inserted: data[0]?.inserted ?? false });
}
