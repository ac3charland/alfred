import type { SupabaseClient } from '@supabase/supabase-js';
import 'server-only';

import type { Database } from '@/lib/database.types';
import { createClient } from '@/lib/supabase/server';
import type { DigestPause } from '@/lib/types';

/**
 * The morning digest's stored pause, or `null`. A failed read degrades to `null` — the menu then
 * offers to pause, and the database still enforces whatever is stored — rather than taking the
 * whole shell down with it.
 */
export async function getDigestPause(
  client?: SupabaseClient<Database>,
): Promise<DigestPause | null> {
  const supabase = client ?? (await createClient());
  const { data, error } = await supabase
    .from('digest_pause')
    .select('paused_at, resume_on')
    .maybeSingle();
  if (error) {
    console.error('digest pause: could not read the pause', error);
    return null;
  }
  return data;
}
