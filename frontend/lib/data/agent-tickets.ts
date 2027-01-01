import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import 'server-only';
import { z } from 'zod';

import { MAX_INLINE_NOTES } from '@/lib/code/links';
import type { Database } from '@/lib/database.types';

/**
 * What a Claude session may do to alfred's code tickets through the MCP connector: file one into
 * the Inbox, and list the open ones so it doesn't file a duplicate. The `/api/mcp` tools are thin
 * wrappers over these two functions, which take the client because a connector has no cookie and
 * is served by the admin one.
 *
 * Every caller holds the same key and says for itself which session it is, so nothing here trusts
 * the session id: the daily ceiling counts every flagged item, whoever filed it.
 */

/** Agent-filed items allowed in any 24 hours, across every session. */
export const DAILY_FILING_CEILING = 30;
/** Most tickets one listing returns. */
export const OPEN_TICKET_LIMIT = 200;

const DAY_MS = 24 * 60 * 60 * 1000;
const TITLE_MAX = 200;

const projectReference = z
  .string()
  .trim()
  .min(1)
  .describe('The project: its GitHub repo as "owner/name", its three-letter key, or its name.');

export const fileTicketSchema = z.object({
  project: projectReference,
  title: z
    .string()
    .trim()
    .min(1)
    .max(TITLE_MAX)
    // Other sessions read titles as a list, so one must not be able to fake a second row.
    .regex(/^[^\n\v\f\r\u0085\u2028\u2029]*$/, 'must be one line')
    .describe(`One line, at most ${String(TITLE_MAX)} characters. A bug starts with "Bug: ".`),
  notes: z
    .string()
    .trim()
    .min(1)
    // A launch prompt clips longer notes, and the session reading them couldn't fetch the rest.
    .max(MAX_INLINE_NOTES)
    .describe(
      `At most ${String(MAX_INLINE_NOTES)} characters, for a reader with none of your context.`,
    ),
  epic_ref: z.string().trim().min(1).optional().describe('An epic of that project, e.g. ALF-12.'),
  session_id: z
    .string()
    // It ends up in a link, so nothing but an id gets through.
    .regex(/^(cse|session)_[A-Za-z0-9]+$/, 'must look like cse_… or session_…')
    .optional()
    .describe('In a Claude Code cloud session, the value of CLAUDE_CODE_REMOTE_SESSION_ID.'),
});

export type FileTicketInput = z.infer<typeof fileTicketSchema>;

export const listTicketsSchema = z.object({ project: projectReference });

/** What an outside session may learn about a ticket. */
export interface OpenTicket {
  title: string;
  /** Null until the owner dispatches it. */
  ref: string | null;
  /** `inbox`, or the story's factory state. */
  state: string;
}

export type FileTicketResult =
  | { outcome: 'filed'; projectKey: string }
  | { outcome: 'already_open'; projectKey: string; ticket: OpenTicket }
  | { outcome: 'already_filed' }
  | { outcome: 'refused'; reason: string };

export type ListTicketsResult =
  | { outcome: 'listed'; projectKey: string; tickets: OpenTicket[]; isCut: boolean }
  | { outcome: 'refused'; reason: string };

type Client = SupabaseClient<Database>;

interface ProjectMatch {
  id: string;
  key: string;
}

/** Unwrap a read, turning a database failure into a throw the route answers for. */
function rowsOf<T>({ data, error }: { data: T[] | null; error: PostgrestError | null }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}

function isSameText(a: string | null, b: string): boolean {
  return a?.toLowerCase() === b.toLowerCase();
}

/**
 * An `ilike` pattern matching at least every value equal to `text` ignoring case. PostgREST reads
 * `*` as a wildcard with no way to escape it, so it becomes the one-character wildcard and the
 * caller confirms each row with {@link isSameText}.
 */
function caseInsensitivePattern(text: string): string {
  return text.replaceAll(/[\\%_]/g, String.raw`\$&`).replaceAll('*', '_');
}

/** The project a caller named by repo, key or name, or the message to refuse with. */
async function matchProject(supabase: Client, reference: string): Promise<ProjectMatch | string> {
  const projects = rowsOf(
    await supabase
      .from('projects')
      .select('id, key, name, repo_owner, repo_name')
      .order('created_at', { ascending: true }),
  );
  const registered = projects
    .map(({ key, repo_owner, repo_name }) => `${key} (${repo_owner}/${repo_name})`)
    .join(', ');

  const byIdentity = projects.find(
    ({ key, repo_owner, repo_name }) =>
      isSameText(`${repo_owner}/${repo_name}`, reference) || isSameText(key, reference),
  );
  if (byIdentity !== undefined) return byIdentity;

  // Unlike a repo or key, nothing keeps a name unique.
  const [byName, ...others] = projects.filter(({ name }) => isSameText(name, reference));
  if (byName === undefined) {
    return `No project matches "${reference}". Registered projects: ${registered}.`;
  }
  if (others.length > 0) {
    return `More than one project is named "${reference}". Use a key or repo: ${registered}.`;
  }
  return byName;
}

/** The project's tickets waiting in the Inbox, newest first, optionally only those so titled. */
async function inboxTickets(
  supabase: Client,
  projectId: string,
  title?: string,
): Promise<OpenTicket[]> {
  let query = supabase
    .from('task_items')
    .select('title')
    .eq('item_type', 'code')
    .eq('status', 'active')
    .eq('intended_project_id', projectId)
    .is('dispatched_at', null);
  if (title !== undefined) query = query.ilike('title', caseInsensitivePattern(title));
  const rows = rowsOf(
    await query.order('created_at', { ascending: false }).limit(OPEN_TICKET_LIMIT + 1),
  );
  return rows.map((row) => ({ title: row.title ?? '', ref: null, state: 'inbox' }));
}

/** The project's stories still in play, newest first, optionally only those so titled. */
async function openStories(
  supabase: Client,
  projectId: string,
  title?: string,
): Promise<OpenTicket[]> {
  let query = supabase
    .from('v_code_stories')
    .select('title, ref, factory_state')
    .eq('project_id', projectId)
    .not('factory_state', 'in', '(done,abandoned)');
  if (title !== undefined) query = query.ilike('title', caseInsensitivePattern(title));
  const rows = rowsOf(
    await query.order('ref_number', { ascending: false }).limit(OPEN_TICKET_LIMIT + 1),
  );
  return rows.map((row) => ({
    title: row.title ?? '',
    ref: row.ref,
    state: row.factory_state ?? 'unknown',
  }));
}

/** Whether this session already filed this title, even if that ticket has since closed. */
async function hasSessionFiled(
  supabase: Client,
  sessionId: string,
  title: string,
): Promise<boolean> {
  const rows = rowsOf(
    await supabase
      .from('items')
      .select('title')
      .eq('source_session_id', sessionId)
      .ilike('title', caseInsensitivePattern(title)),
  );
  return rows.some((row) => isSameText(row.title, title));
}

/** A live epic of the project by ref, or undefined. */
async function findLiveEpic(
  supabase: Client,
  projectId: string,
  epicRef: string,
): Promise<string | undefined> {
  const rows = rowsOf(
    await supabase
      .from('epics')
      .select('id')
      .eq('project_id', projectId)
      .eq('ref', epicRef.toUpperCase())
      .is('archived_at', null),
  );
  return rows[0]?.id;
}

/** How many flagged items were created in the last 24 hours, whoever filed them. */
async function filedInLastDay(supabase: Client): Promise<number> {
  const { count, error } = await supabase
    .from('items')
    .select('id', { count: 'exact', head: true })
    .eq('created_by_agent', true)
    .gte('created_at', new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw new Error(error.message);
  // Fail closed: a missing count must not read as "none today".
  if (count === null) throw new Error('the daily count came back empty');
  return count;
}

/**
 * File one code ticket into the Inbox, flagged as an agent's. It stays undispatched and
 * unclassified, so the owner still decides on it and the classifier may still suggest an epic.
 */
export async function fileCodeTicket(
  supabase: Client,
  { project, title, notes, epic_ref, session_id }: FileTicketInput,
): Promise<FileTicketResult> {
  const match = await matchProject(supabase, project);
  if (typeof match === 'string') return { outcome: 'refused', reason: match };

  const epicId =
    epic_ref === undefined ? undefined : await findLiveEpic(supabase, match.id, epic_ref);
  if (epic_ref !== undefined && epicId === undefined) {
    return { outcome: 'refused', reason: `${epic_ref} is not a live epic of ${match.key}.` };
  }

  // claude.ai's page for a session is keyed `session_…`; the container only knows it as `cse_…`.
  const sessionId = session_id?.replace(/^cse_/, 'session_');
  if (sessionId !== undefined && (await hasSessionFiled(supabase, sessionId, title))) {
    return { outcome: 'already_filed' };
  }

  const sameTitle = [
    ...(await openStories(supabase, match.id, title)),
    ...(await inboxTickets(supabase, match.id, title)),
  ].find((ticket) => isSameText(ticket.title, title));
  if (sameTitle !== undefined) {
    return { outcome: 'already_open', projectKey: match.key, ticket: sameTitle };
  }

  if ((await filedInLastDay(supabase)) >= DAILY_FILING_CEILING) {
    return {
      outcome: 'refused',
      reason: `Claude sessions have already filed ${String(DAILY_FILING_CEILING)} tickets in the last 24 hours, the most alfred accepts. Show the owner the title and notes instead.`,
    };
  }

  const { error } = await supabase.from('items').insert({
    title,
    notes,
    item_type: 'code',
    status: 'active',
    intended_project_id: match.id,
    intended_epic_id: epicId ?? null,
    created_by_agent: true,
    source_session_id: sessionId ?? null,
  });
  if (error) {
    // Two copies of one call can both pass the check above; the unique index stops the second.
    const isRace =
      error.code === '23505' &&
      sessionId !== undefined &&
      (await hasSessionFiled(supabase, sessionId, title));
    if (isRace) return { outcome: 'already_filed' };
    throw new Error(error.message);
  }
  return { outcome: 'filed', projectKey: match.key };
}

/**
 * A project's open code tickets, Inbox first and each group oldest first. Past the limit the
 * oldest are dropped: a ticket about to be filed twice is most likely a recent one.
 */
export async function listOpenCodeTickets(
  supabase: Client,
  project: string,
): Promise<ListTicketsResult> {
  const match = await matchProject(supabase, project);
  if (typeof match === 'string') return { outcome: 'refused', reason: match };

  const inbox = await inboxTickets(supabase, match.id);
  const stories = await openStories(supabase, match.id);
  const shownInbox = inbox.slice(0, OPEN_TICKET_LIMIT);
  const shownStories = stories.slice(0, OPEN_TICKET_LIMIT - shownInbox.length);
  return {
    outcome: 'listed',
    projectKey: match.key,
    tickets: [...shownInbox.toReversed(), ...shownStories.toReversed()],
    isCut: inbox.length + stories.length > OPEN_TICKET_LIMIT,
  };
}
