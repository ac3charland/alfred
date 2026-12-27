import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import 'server-only';

import type { PatchReaderDocInput } from '@/lib/api/reader-schemas';
import type { Database } from '@/lib/database.types';
import { createClient } from '@/lib/supabase/server';
import type {
  DocActionItemsResult,
  ProjectDocBody,
  ProjectDocListItem,
  ProjectDocUpdate,
} from '@/lib/types';

/** Server-only read/write layer for the Specs & spikes view (`project_docs`). */

/**
 * Every `project_docs` column except `body`, as the one list the seed, the re-read and each write
 * select. Hand-maintained; a test pins it against a fixture's own keys, so a migration that adds a
 * column fails there until it is listed.
 */
export const READER_DOC_LIST_COLUMNS = [
  'action_items',
  'attempts',
  'created_at',
  'gist',
  'id',
  'item_id',
  'kind',
  'landed_at',
  'last_error',
  'model',
  'model_called_at',
  'needs_fetch',
  'path',
  'pr_updated_at',
  'pr_url',
  'project_id',
  'prompt_version',
  'read_at',
  'seen_at',
  'sent_action_items',
  'session_id',
  'sha',
  'state',
  'summarized_at',
  'summarizing_since',
  'summary_state',
  'title',
  'updated_since_seen',
].join(',');

/** Every document. Unordered: the view sorts what it lists, by a date a refetch can change. */
export async function getReaderDocs(
  supabase: SupabaseClient<Database>,
): Promise<{ data: ProjectDocListItem[] | null; error: PostgrestError | null }> {
  return supabase
    .from('project_docs')
    .select(READER_DOC_LIST_COLUMNS)
    .overrideTypes<ProjectDocListItem[]>();
}

/** The shell's seed. A failed read costs this one list, as the other module seeds do. */
export async function getReaderDocsSeed(): Promise<ProjectDocListItem[]> {
  const { data, error } = await getReaderDocs(await createClient());
  if (error) console.error('reader docs seed: could not read project_docs', error);
  return data ?? [];
}

/**
 * One document's text: its own copy, which a spec in review and a ticketless document have, else
 * its story's. `data` is null when there is no such document or neither holds any text yet.
 */
export async function getReaderDocBody(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<{ data: ProjectDocBody | null; error: PostgrestError | null }> {
  const { data: doc, error } = await supabase
    .from('project_docs')
    .select('body,path,item_id')
    .eq('id', id)
    .maybeSingle();
  if (error || doc === null) return { data: null, error };
  if (doc.body !== null) return { data: { markdown: doc.body, path: doc.path }, error: null };
  if (doc.item_id === null) return { data: null, error: null };

  const { data: story, error: storyError } = await supabase
    .from('code_items')
    .select('spec_markdown')
    .eq('item_id', doc.item_id)
    .maybeSingle();
  const text = story?.spec_markdown ?? null;
  return { data: text === null ? null : { markdown: text, path: doc.path }, error: storyError };
}

/** What a re-summary has to know first. */
export async function getReaderDocSummaryState(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<{
  data: { kind: string; summary_state: string } | null;
  error: PostgrestError | null;
}> {
  return supabase.from('project_docs').select('kind,summary_state').eq('id', id).maybeSingle();
}

/**
 * Apply one mark. A re-summary carries "not already queued" in its WHERE clause as well as in the
 * route's pre-read, so a tick that takes the document in between is refused rather than having its
 * lease cleared mid-run; no row back means that, or no such document.
 */
export async function patchReaderDoc(
  supabase: SupabaseClient<Database>,
  id: string,
  patch: PatchReaderDocInput,
  now: Date,
): Promise<{ data: ProjectDocListItem | null; error: PostgrestError | null }> {
  const write = supabase.from('project_docs').update(docUpdate(patch, now)).eq('id', id);
  const guarded =
    'resummarize' in patch ? write.eq('kind', 'spike').neq('summary_state', 'pending') : write;
  return guarded.select(READER_DOC_LIST_COLUMNS).maybeSingle<ProjectDocListItem>();
}

function docUpdate(patch: PatchReaderDocInput, now: Date): ProjectDocUpdate {
  if ('resummarize' in patch) {
    // The old gist and action items stay until a new summary replaces them.
    return { summary_state: 'pending', attempts: 0, last_error: null, summarizing_since: null };
  }
  const at = now.toISOString();
  const seen = { seen_at: at, updated_since_seen: false };
  if ('seen' in patch) return seen;
  return patch.read ? { read_at: at, ...seen } : { read_at: null };
}

/**
 * Turn action items into Inbox items through `send_doc_action_items`, which creates them and marks
 * them sent in one transaction. `data` is null for an unknown document.
 */
export async function sendDocActionItems(
  supabase: SupabaseClient<Database>,
  id: string,
  titles: readonly string[],
): Promise<{ data: DocActionItemsResult | null; error: PostgrestError | null }> {
  const { data, error } = await supabase.rpc('send_doc_action_items', {
    p_doc_id: id,
    p_titles: [...titles],
  });
  // The function's jsonb, whose shape the generated types can't carry.
  return { data: data as DocActionItemsResult | null, error };
}
