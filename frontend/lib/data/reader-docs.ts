import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import 'server-only';

import type { PatchReaderDocInput } from '@/lib/api/reader-schemas';
import { toLaunchLane } from '@/lib/code/launch-lane';
import { sessionsForStory } from '@/lib/code/session-links';
import { SESSION_LINK_COLUMNS } from '@/lib/data/code-columns';
import { type ListResult, readAllPages } from '@/lib/data/read-all-pages';
import type { Database } from '@/lib/database.types';
import { documentLane } from '@/lib/reader/docs';
import { createClient } from '@/lib/supabase/server';
import type {
  CodeSessionLink,
  CodeStory,
  DocActionItemsResult,
  DocStory,
  ProjectDocBody,
  ProjectDocListItem,
  ProjectDocRow,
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

/** The most ids one `.in()` filter carries, so the request's URL stays a sane length. */
const FILTER_CHUNK = 100;

function chunked(values: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let start = 0; start < values.length; start += FILTER_CHUNK) {
    chunks.push(values.slice(start, start + FILTER_CHUNK));
  }
  return chunks;
}

/** A listed document's story, with what places its sessions. */
type StoryOfDoc = DocStory & Pick<CodeStory, 'item_id' | 'repo_owner' | 'repo_name'>;

/** One paged read per chunk of ids, joined. */
async function readByChunks<Row>(
  values: readonly string[],
  read: (chunk: string[]) => Promise<ListResult<Row>>,
): Promise<ListResult<Row>> {
  const results = await Promise.all(chunked(values).map((chunk) => read(chunk)));
  const rows: Row[] = [];
  for (const result of results) {
    if (result.error) return result;
    rows.push(...result.data);
  }
  return { data: rows, error: null };
}

function readDocStories(
  supabase: SupabaseClient<Database>,
  itemIds: readonly string[],
): Promise<ListResult<StoryOfDoc>> {
  return readByChunks<StoryOfDoc>(itemIds, (chunk) =>
    readAllPages<StoryOfDoc>((from, to) =>
      supabase
        .from('v_code_stories')
        .select('item_id,ref,title,factory_state,blocked_from,repo_owner,repo_name')
        .in('item_id', chunk)
        .order('item_id', { ascending: true })
        .range(from, to)
        .overrideTypes<StoryOfDoc[], { merge: false }>(),
    ),
  );
}

async function readDocSessions(
  supabase: SupabaseClient<Database>,
  refs: readonly string[],
): Promise<ListResult<CodeSessionLink>> {
  const result = await readByChunks<CodeSessionLink>(refs, (chunk) =>
    readAllPages<CodeSessionLink>((from, to) =>
      supabase
        .from('code_sessions')
        .select(SESSION_LINK_COLUMNS)
        .in('ref', chunk)
        .order('session_id', { ascending: true })
        .range(from, to)
        .overrideTypes<CodeSessionLink[], { merge: false }>(),
    ),
  );
  if (result.error) return result;
  return {
    data: result.data.map((row) => ({ ...row, launch_lane: toLaunchLane(row.launch_lane) })),
    error: null,
  };
}

/**
 * Every document, each with what it needs of its own story: the ref, title and state its tab and
 * badge are worked out from, and the session that wrote it. The Code store holds no finished
 * story until a screen asks for one, and a built spec whose story is missing would read as unread.
 * Unordered: the view sorts what it lists, by a date a refetch can change.
 */
export async function getReaderDocs(
  supabase: SupabaseClient<Database>,
): Promise<{ data: ProjectDocListItem[] | null; error: PostgrestError | null }> {
  const docs = await readAllPages<ProjectDocRow>((from, to) =>
    supabase
      .from('project_docs')
      .select(READER_DOC_LIST_COLUMNS)
      .order('id', { ascending: true })
      .range(from, to)
      .overrideTypes<ProjectDocRow[], { merge: false }>(),
  );
  if (docs.error) return docs;

  const itemIds = [
    ...new Set(docs.data.flatMap((doc) => (doc.item_id === null ? [] : [doc.item_id]))),
  ];
  const stories = await readDocStories(supabase, itemIds);
  if (stories.error) return stories;
  const refs = stories.data.flatMap((story) => (story.ref === null ? [] : [story.ref]));
  // A session is only a link on the row, so failing to read them costs the links, not the list.
  const sessions = await readDocSessions(supabase, refs);
  if (sessions.error) console.error('reader docs: could not read code_sessions', sessions.error);

  const storyById = new Map(stories.data.map((story) => [story.item_id, story]));
  return {
    data: docs.data.map((doc) => {
      const story = doc.item_id === null ? undefined : storyById.get(doc.item_id);
      if (story === undefined) return { ...doc, story: null, session: null };
      const { ref, title, factory_state, blocked_from } = story;
      const lane = documentLane(doc.kind);
      const session = sessionsForStory(sessions.data ?? [], story).find(
        (candidate) => candidate.launch_lane === lane,
      );
      return {
        ...doc,
        story: { ref, title, factory_state, blocked_from },
        session: session ?? null,
      };
    }),
    error: null,
  };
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
): Promise<{ data: ProjectDocRow | null; error: PostgrestError | null }> {
  const write = supabase.from('project_docs').update(docUpdate(patch, now)).eq('id', id);
  const guarded =
    'resummarize' in patch ? write.eq('kind', 'spike').neq('summary_state', 'pending') : write;
  return guarded.select(READER_DOC_LIST_COLUMNS).maybeSingle<ProjectDocRow>();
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
