import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import 'server-only';

import type { ListCodeQuery, ListEpicsQuery } from '@/lib/api/schemas';
import { FINISHED_STATES } from '@/lib/code/finished';
import { toLaunchLane } from '@/lib/code/launch-lane';
import { CODE_STORY_COLUMNS, EPIC_COLUMNS, SESSION_LINK_COLUMNS } from '@/lib/data/code-columns';
import { type ListResult, readAllPages } from '@/lib/data/read-all-pages';
import type { Database } from '@/lib/database.types';
import type { MeasuredProject } from '@/lib/github/config';
import { createClient } from '@/lib/supabase/server';
import type {
  CodeSessionLink,
  CodeStory,
  Epic,
  EpicSpecText,
  Project,
  StoryDetail,
} from '@/lib/types';

/**
 * Server-only read layer for the Software Factory (the `code` module).
 *
 * The shell seeds the CodeProvider with the projects, epics and every OPEN story; finished
 * stories are read when a screen shows them, and a spec's text only for the ticket or epic being
 * opened. No list read here selects `spec_markdown` (see `code-columns.ts`), and every list is
 * paged under a total order. Client components never import this — they read the store.
 */

type Client = SupabaseClient<Database>;

/** Postgres's list syntax for a `not … in` filter on the finished states. */
const FINISHED_LIST = `(${FINISHED_STATES.join(',')})`;

/** All projects, oldest first (the ProjectNav display order). */
export async function getProjects(): Promise<Project[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('projects')
    .select('*')
    .order('created_at', { ascending: true });
  return data ?? [];
}

/** Every epic `?project=` allows, oldest first, without spec text. */
function listEpics(supabase: Client, query: ListEpicsQuery): Promise<ListResult<Epic>> {
  return readAllPages<Epic>((from, to) => {
    let builder = supabase.from('epics').select(EPIC_COLUMNS);
    if (query.project !== undefined) builder = builder.eq('project_id', query.project);
    return builder
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
      .overrideTypes<Epic[], { merge: false }>();
  });
}

/** Every open story: anything not done or abandoned. */
export function listOpenStories(supabase: Client): Promise<ListResult<CodeStory>> {
  return readAllPages<CodeStory>((from, to) =>
    supabase
      .from('v_code_stories')
      .select(CODE_STORY_COLUMNS)
      .not('factory_state', 'in', FINISHED_LIST)
      .order('ref_number', { ascending: true })
      .order('item_id', { ascending: true })
      .range(from, to)
      .overrideTypes<CodeStory[], { merge: false }>(),
  );
}

/** The done and abandoned stories, of one project when named. */
export function listFinishedStories(
  supabase: Client,
  projectId?: string,
): Promise<ListResult<CodeStory>> {
  return readAllPages<CodeStory>((from, to) => {
    let builder = supabase
      .from('v_code_stories')
      .select(CODE_STORY_COLUMNS)
      .in('factory_state', [...FINISHED_STATES]);
    if (projectId !== undefined) builder = builder.eq('project_id', projectId);
    return builder
      .order('ref_number', { ascending: true })
      .order('item_id', { ascending: true })
      .range(from, to)
      .overrideTypes<CodeStory[], { merge: false }>();
  });
}

/** The named stories, in whatever state they are. */
export function listStoriesByIds(
  supabase: Client,
  ids: readonly string[],
): Promise<ListResult<CodeStory>> {
  return readAllPages<CodeStory>((from, to) =>
    supabase
      .from('v_code_stories')
      .select(CODE_STORY_COLUMNS)
      .in('item_id', [...ids])
      .order('ref_number', { ascending: true })
      .order('item_id', { ascending: true })
      .range(from, to)
      .overrideTypes<CodeStory[], { merge: false }>(),
  );
}

/** The seed's fallback: a failed read costs the list, and says why in the server log. */
function seeded<Row>(result: ListResult<Row>, what: string): Row[] {
  if (result.error) console.error(`code seed: could not read ${what}`, result.error);
  return result.data ?? [];
}

/** All epics across every project, oldest first. The board filters by project_id. */
export async function getEpics(): Promise<Epic[]> {
  return seeded(await listEpics(await createClient(), {}), 'epics');
}

/** The shell's story seed: the open ones only. */
export async function getOpenStories(): Promise<CodeStory[]> {
  return seeded(await listOpenStories(await createClient()), 'v_code_stories');
}

// ---------------------------------------------------------------------------
// API readers — parallel to the seed readers above, but returning `{ data, error }` so the GET
// route handlers can map the error to a status (`mapSupabaseError`).
// ---------------------------------------------------------------------------

/** The GET /api/projects read: all projects, oldest first, with the raw error. */
export async function getProjectList(): Promise<{
  data: Project[] | null;
  error: PostgrestError | null;
}> {
  const supabase = await createClient();
  return supabase.from('projects').select('*').order('created_at', { ascending: true });
}

/**
 * Every project's repo, oldest first — the Dashboard's GitHub measurements measure exactly
 * these, less any the owner excluded from the PR ratio (the flag rides along for that). Oldest
 * first is the order `projectColorFor` indexes, so the ratio bar's left-to-right order is its
 * colour order.
 *
 * Unlike the readers around it, this takes the Supabase client rather than building a cookie
 * one: its routes also answer the ingest API key, whose caller has no cookie and is served by
 * the admin client (`resolveIngestClient`).
 */
export async function listProjectRepos(supabase: SupabaseClient<Database>): Promise<{
  data: MeasuredProject[] | null;
  error: PostgrestError | null;
}> {
  return supabase
    .from('projects')
    .select('name, repo_owner, repo_name, exclude_from_pr_ratio')
    .order('created_at', { ascending: true });
}

/** The GET /api/epics read: all epics oldest-first, optionally one project's. */
export async function getEpicList(query: ListEpicsQuery): Promise<ListResult<Epic>> {
  return listEpics(await createClient(), query);
}

/**
 * The GET /api/code read: the open stories; with `scope=finished`, the finished ones (of one
 * project when named); with `ids`, those stories in any state.
 */
export async function getCodeStoryList(query: ListCodeQuery): Promise<ListResult<CodeStory>> {
  const supabase = await createClient();
  if (query.ids !== undefined) return listStoriesByIds(supabase, query.ids);
  if (query.scope === 'finished') return listFinishedStories(supabase, query.project);
  return listOpenStories(supabase);
}

/** Every session recorded against `ref` in `repo` (`owner/name`), in the slim link shape. */
async function listSessionLinks(
  supabase: Client,
  ref: string,
  repo: string,
): Promise<ListResult<CodeSessionLink>> {
  const result = await readAllPages((from, to) =>
    supabase
      .from('code_sessions')
      .select(SESSION_LINK_COLUMNS)
      .eq('ref', ref)
      .eq('repo', repo)
      .order('session_id', { ascending: true })
      .range(from, to)
      .overrideTypes<CodeSessionLink[], { merge: false }>(),
  );
  if (result.error) return result;
  return {
    data: result.data.map((row) => ({ ...row, launch_lane: toLaunchLane(row.launch_lane) })),
    error: null,
  };
}

/**
 * What opening a ticket loads: its spec snapshot and its recorded sessions. `data` is null when no
 * story has the ref.
 */
export async function getStoryDetail(
  supabase: Client,
  ref: string,
): Promise<{ data: StoryDetail | null; error: PostgrestError | null }> {
  const story = await supabase
    .from('code_items')
    .select('spec_sha,spec_markdown,project_id')
    .eq('ref', ref)
    .maybeSingle();
  if (story.error || story.data === null) return { data: null, error: story.error };
  const project = await supabase
    .from('projects')
    .select('repo_owner,repo_name')
    .eq('id', story.data.project_id)
    .maybeSingle();
  if (project.error) return { data: null, error: project.error };

  let sessions: CodeSessionLink[] = [];
  if (project.data !== null) {
    const repo = `${project.data.repo_owner}/${project.data.repo_name}`;
    const links = await listSessionLinks(supabase, ref, repo);
    if (links.error) return { data: null, error: links.error };
    sessions = links.data;
  }
  const { spec_sha, spec_markdown } = story.data;
  return { data: { spec_sha, spec_markdown, sessions }, error: null };
}

/** An epic's spec snapshot. `data` is null when there is no such epic. */
export async function getEpicSpec(
  supabase: Client,
  id: string,
): Promise<{ data: EpicSpecText | null; error: PostgrestError | null }> {
  return supabase.from('epics').select('spec_sha,spec_markdown').eq('id', id).maybeSingle();
}

// ---------------------------------------------------------------------------
// Session-ledger inputs — what the backfill replays historical launch prompts against. Takes the
// client like `listProjectRepos`: the route also answers the ledger key, served by the admin
// client.
//
// The spec snapshots (`spec_markdown`) are left out of both reads. No launch prompt reads them,
// git holds every spec byte-for-byte, and a whole project's snapshots would push the response
// past what a serverless function may return.
// ---------------------------------------------------------------------------

/** The project whose repo is `owner/name`, or `null` data when none is. */
export async function findProjectByRepo(
  supabase: SupabaseClient<Database>,
  repoOwner: string,
  repoName: string,
): Promise<{ data: Project | null; error: PostgrestError | null }> {
  return supabase
    .from('projects')
    .select('*')
    .eq('repo_owner', repoOwner)
    .eq('repo_name', repoName)
    .maybeSingle();
}

/** Every story in one project, deleted-or-done included, by ref number. */
export function listLedgerStories(
  supabase: Client,
  projectId: string,
): Promise<ListResult<CodeStory>> {
  return readAllPages<CodeStory>((from, to) =>
    supabase
      .from('v_code_stories')
      .select(CODE_STORY_COLUMNS)
      .eq('project_id', projectId)
      .order('ref_number', { ascending: true })
      .order('item_id', { ascending: true })
      .range(from, to)
      .overrideTypes<CodeStory[], { merge: false }>(),
  );
}

/** Every epic in one project, archived included, by ref number. */
export function listLedgerEpics(supabase: Client, projectId: string): Promise<ListResult<Epic>> {
  return readAllPages<Epic>((from, to) =>
    supabase
      .from('epics')
      .select(EPIC_COLUMNS)
      .eq('project_id', projectId)
      .order('ref_number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
      .overrideTypes<Epic[], { merge: false }>(),
  );
}
