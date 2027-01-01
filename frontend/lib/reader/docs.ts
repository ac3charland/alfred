import { launchPhasesFor } from '@/lib/code/launch';
import { type LaunchLane, sessionLabel } from '@/lib/code/launch-lane';
import { sessionsForStory } from '@/lib/code/session-links';
import type { Json } from '@/lib/database.types';
import { readerCaptureNotes } from '@/lib/reader/capture';
import type {
  CodeFactoryState,
  CodeSessionLink,
  CodeStory,
  DocStory,
  Project,
  ProjectDocListItem,
} from '@/lib/types';

/**
 * The rules of the Specs & spikes view, kept pure: which tab a document is in, what its row says
 * and which verbs it offers.
 *
 * Whether a spec is unread depends on its story — starting its implementation clears it — so
 * nothing stores that answer. Each document is joined to the code store's live copy of its story
 * and the tab is worked out from the pair, which is what lets a launch on the board clear a row
 * here with no refetch.
 */

/** A document with the story and project it belongs to. */
export interface DocEntry {
  doc: ProjectDocListItem;
  /**
   * The store's live story when it holds it, else the copy the document was read with.
   * Undefined for a document from before tickets, and for one read with no story.
   */
  story: CodeStory | DocStory | undefined;
  project: Project | undefined;
}

export type DocTab = 'unread' | 'read';

/** Whether this is the store's own row, which alone carries what a launch is built from. */
function isHeldStory(story: CodeStory | DocStory): story is CodeStory {
  return 'item_id' in story;
}

/** Join each document to its story and project. */
export function joinDocs(
  docs: readonly ProjectDocListItem[],
  stories: readonly CodeStory[],
  projects: readonly Project[],
): DocEntry[] {
  const storyById = new Map(stories.map((story) => [story.item_id, story]));
  const projectById = new Map(projects.map((project) => [project.id, project]));
  return docs.map((doc) => ({
    doc,
    story:
      (doc.item_id === null ? undefined : storyById.get(doc.item_id)) ?? doc.story ?? undefined,
    project: projectById.get(doc.project_id),
  }));
}

/** The states a merged spec's story passes through once somebody has started building it. */
const BUILDING: ReadonlySet<CodeFactoryState> = new Set([
  'in_development',
  'in_agent_review',
  'ready_for_review',
  'done',
]);

/**
 * Where a document stands before its own read mark is considered: `open` waits for the owner,
 * `built` is a spec whose implementation has started (which reads it), and `unlisted` is in neither
 * tab — its PR closed unmerged, its story was abandoned, or it went back to refinement.
 */
function standing({ doc, story }: DocEntry): 'open' | 'built' | 'unlisted' {
  if (doc.state === 'closed') return 'unlisted';
  if (doc.kind === 'spike') return 'open';
  // A story created on another device since this tab loaded. Listing its spec beats hiding it.
  if (story === undefined) return 'open';
  if (story.factory_state === 'abandoned') return 'unlisted';
  if (doc.state === 'in_review') return 'open';
  const state = story.factory_state === 'blocked' ? story.blocked_from : story.factory_state;
  if (state === null) return 'unlisted';
  if (state === 'ready_for_dev') return 'open';
  return BUILDING.has(state) ? 'built' : 'unlisted';
}

export function isUnread(entry: DocEntry): boolean {
  return entry.doc.read_at === null && standing(entry) === 'open';
}

export function inReadTab(entry: DocEntry): boolean {
  const stands = standing(entry);
  return stands === 'built' || (stands === 'open' && entry.doc.read_at !== null);
}

/** Whether Mark unread would move the row: a spec already being built stays read whatever is set. */
export function canMarkUnread(entry: DocEntry): boolean {
  return entry.doc.read_at !== null && standing(entry) === 'open';
}

export interface DocGroups {
  specs: DocEntry[];
  spikes: DocEntry[];
}

/** Newest first, undated last; the id settles a tie, so a refetch never reshuffles. */
function byDate(a: DocEntry, b: DocEntry): number {
  const at = a.doc.landed_at;
  const bt = b.doc.landed_at;
  if (at !== null && bt !== null && at !== bt) return Date.parse(bt) - Date.parse(at);
  if ((at === null) !== (bt === null)) return at === null ? 1 : -1;
  return a.doc.id.localeCompare(b.doc.id);
}

/** One tab's documents, in its two groups. */
export function groupDocs(entries: readonly DocEntry[], tab: DocTab): DocGroups {
  const listed = entries
    .filter((entry) => (tab === 'unread' ? isUnread(entry) : inReadTab(entry)))
    .toSorted(byDate);
  return {
    specs: listed.filter(({ doc }) => doc.kind === 'spec'),
    spikes: listed.filter(({ doc }) => doc.kind === 'spike'),
  };
}

/** The story's title without a spike's prefix; a ticketless document's own; else the file's name. */
export function docTitle({ doc, story }: DocEntry): string {
  const title = (story?.title ?? doc.title)?.replace(/^\s*spike:\s*/i, '').trim();
  return title === undefined || title === '' ? (doc.path.split('/').pop() ?? doc.path) : title;
}

/** What a row says about its document: its gist, or why there isn't one. */
export interface DocLine {
  /** `superseded` is a gist being replaced: still shown, dimmed. */
  tone: 'gist' | 'superseded' | 'placeholder';
  text: string;
}

const DIDNT_FIT = 'the model’s output didn’t fit the schema three times';

/** The recorded reasons that name a check in the code, as a sentence says them. */
const REASONS: ReadonlyMap<string, string> = new Map([
  ['schema', DIDNT_FIT],
  ['unparseable', DIDNT_FIT],
  ['max_tokens', 'the model ran out of room three times'],
]);

function whyNoSummary(doc: ProjectDocListItem): string {
  const recorded = doc.last_error?.trim().replace(/\.$/, '') ?? '';
  if (recorded !== '') return REASONS.get(recorded) ?? recorded;
  return doc.summary_state === 'refused'
    ? 'the model declined to summarise this one'
    : 'the model couldn’t produce one';
}

export function docLine({ doc }: DocEntry): DocLine | undefined {
  switch (doc.summary_state) {
    case 'pending': {
      return doc.gist === null
        ? {
            tone: 'placeholder',
            text: 'The summary is on its way. Read it now, or check back in a few minutes.',
          }
        : { tone: 'superseded', text: doc.gist };
    }
    case 'failed':
    case 'refused': {
      return {
        tone: 'placeholder',
        text: `No summary — ${whyNoSummary(doc)}. The document is still here; read it or mark it read.`,
      };
    }
    default: {
      return doc.gist === null ? undefined : { tone: 'gist', text: doc.gist };
    }
  }
}

/** The story state a merged spec's row names, once it is not simply waiting to be built. */
export function storyBadge({ doc, story }: DocEntry): CodeFactoryState | undefined {
  if (doc.kind !== 'spec' || doc.state !== 'merged') return undefined;
  const state = story?.factory_state ?? null;
  return state === null || state === 'ready_for_dev' ? undefined : state;
}

/** Whether the row offers the board's own implementation launch. Never on a spec in review. */
export function implementable(entry: DocEntry): entry is DocEntry & { story: CodeStory } {
  const { doc, story } = entry;
  return (
    doc.kind === 'spec' &&
    doc.state === 'merged' &&
    story !== undefined &&
    isHeldStory(story) &&
    launchPhasesFor(story).includes('implementation')
  );
}

/** The PR to review, while there is one. */
export function reviewPrUrl({ doc }: DocEntry): string | undefined {
  return doc.state === 'in_review' ? (doc.pr_url ?? undefined) : undefined;
}

export interface DocActionItem {
  title: string;
  notes: string;
}

function actionItemOf(value: Json | undefined): DocActionItem[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const { title, notes } = value;
  if (typeof title !== 'string' || title === '') return [];
  return [{ title, notes: typeof notes === 'string' ? notes : '' }];
}

/** The follow-ups the findings recommend, as stored; a malformed one is dropped. */
export function actionItemsOf(doc: ProjectDocListItem): DocActionItem[] {
  return Array.isArray(doc.action_items)
    ? doc.action_items.flatMap((value) => actionItemOf(value))
    : [];
}

const LANE: Readonly<Record<string, LaunchLane>> = { spec: 'refinement', spike: 'spike' };

/** The session lane that writes a document of this kind. */
export function documentLane(kind: string): LaunchLane | undefined {
  return LANE[kind];
}

/**
 * The Claude Code session that wrote the document: the newest one recorded for its story in the
 * matching lane, else the one its PR's description named. Named by the lane either way.
 */
export function docSession(
  { doc, story }: DocEntry,
  sessions: readonly CodeSessionLink[],
): { id: string; label: string } | undefined {
  const lane = documentLane(doc.kind);
  if (lane === undefined) return undefined;
  // The store holds only the sessions it has been told of since the page loaded, so the one the
  // document was read with stands beside them.
  const known = doc.session === null ? sessions : [...sessions, doc.session];
  const recorded =
    story !== undefined && isHeldStory(story)
      ? sessionsForStory(known, story).find((session) => session.launch_lane === lane)
      : (doc.session ?? undefined);
  const id = recorded?.session_id ?? doc.session_id;
  return id === null ? undefined : { id, label: sessionLabel(lane) };
}

/** The implementation PR of a spec moves it here, and nothing tells its row. */
function pathOnMain({ doc, story }: DocEntry): string {
  if (doc.kind !== 'spec' || story?.factory_state !== 'done') return doc.path;
  return doc.path.replace(/^docs\/specs\/(?=[^/]+$)/, 'docs/specs/archive/');
}

/** Where the document is on GitHub: its PR while in review, then the file on main. */
export function docGithubUrl(entry: DocEntry): string | undefined {
  const review = reviewPrUrl(entry);
  if (review !== undefined) return review;
  const { project } = entry;
  if (project === undefined) return undefined;
  return `https://github.com/${project.repo_owner}/${project.repo_name}/blob/main/${encodeURI(pathOnMain(entry))}`;
}

/** The ticket's ref, or the project's name for a document from before tickets. */
export function docEyebrow({ story, project }: DocEntry): string {
  return story?.ref ?? project?.name ?? '';
}

/** The notes on an Inbox item typed against the document. */
export function docCaptureNotes(entry: DocEntry): string {
  return readerCaptureNotes({ title: docTitle(entry) }, docEyebrow(entry), docGithubUrl(entry));
}
