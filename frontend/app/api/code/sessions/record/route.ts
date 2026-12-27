import { resolveLedgerClient } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { recordedRowSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { recordCodeSession } from '@/lib/data/code';

// ---------------------------------------------------------------------------
// POST /api/code/sessions/record — one write from a session's own recording hook: the row's
// first version at session start, then the whole picture so far at the end of every turn.
//
// Body `RecordedRow` (strict; never a cost). `record_code_session` decides which columns the
// write may change and prices the usage, and answers whether it created the row.
//
// The ledger key OR the owner's session (`resolveLedgerClient`); the ingest key is refused.
// ---------------------------------------------------------------------------

export async function POST(request: Request): Promise<Response> {
  const supabase = await resolveLedgerClient(request);
  if (supabase instanceof Response) return supabase;

  const row = await parseRequestBody(request, recordedRowSchema, 'Invalid recorded row');
  if (row instanceof Response) return row;

  const { data, error } = await recordCodeSession(supabase, row);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk({ inserted: data[0]?.inserted ?? false });
}
