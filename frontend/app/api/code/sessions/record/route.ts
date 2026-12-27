import { resolveLedgerClient } from '@/lib/api/auth';
import { parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { recordedRowSchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { recordCodeSession } from '@/lib/data/code';

// ---------------------------------------------------------------------------
// POST /api/code/sessions/record — one cloud session writing its own `code_sessions` row, from
// the recording hook (tools/session-ledger/src/hook).
//
// Body `RecordedRow`, strict: a cost is rejected like any unknown key, because alfred prices the
// tokens itself. `record_code_session` decides what each write may change (the column ownership
// lives in SQL, so no client can bypass it) and answers `{ inserted }`.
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

  return jsonOk({ inserted: data?.[0]?.inserted ?? false });
}
