/**
 * Shared constants + seed builders for the Playwright integration suite.
 *
 * The mock Supabase backend (scripts/mock-supabase.mjs) and these tests must agree
 * on the port and the single-user credentials. The mock reads the same defaults
 * from its own env, so keeping them in sync here is enough.
 */
import path from 'node:path';
import process from 'node:process';

import { resetCommFixtureClock } from '@/lib/comms/fixtures';
import { resetReaderFixtureClock } from '@/lib/reader/fixtures';
import type {
  CodeItem,
  CodeSessionLink,
  CommAccount,
  CommClassifierHealth,
  CommCorrection,
  CommHandle,
  CommMessage,
  CommPerson,
  CommRubric,
  CommVerdict,
  Epic,
  Folder,
  Habit,
  HabitEntry,
  Item,
  Project,
  ProjectDoc,
  ReaderHealth,
  ReaderPost,
  ReaderPublication,
  WeeklyPlan,
  WikiPageRow,
  WikiSync,
} from '@/lib/types';
import { resetWikiFixtureClock } from '@/lib/wiki/fixtures';

/**
 * The comms seed builders are the SAME ones the unit tests and stories use — re-exported here
 * rather than re-declared, so a column added to the migration is answered in one place.
 */
export {
  makeCommAccount,
  makeCommCorrection,
  makeCommHandle,
  makeCommHealth,
  makeCommMessage,
  makeCommPerson,
  makeCommRubric,
  makeCommVerdict,
} from '@/lib/comms/fixtures';

/** Likewise the Reader seed builders — the same ones the unit tests and stories use. */
export {
  makeFurtherReading,
  makeInstapaperHealth,
  makeReaderArticle,
  makeReaderFeed,
  makeReaderFeedPost,
  makeReaderHealth,
  makeReaderOverview,
  makeReaderPost,
  makeReaderPublication,
  readerFixtureSet,
} from '@/lib/reader/fixtures';

export { makeProjectDoc } from '@/lib/reader/doc-fixtures';

/** And the wiki's. */
export { makeWikiPage, makeWikiSync, wikiFixtureSet, wikiWebFixtureSet } from '@/lib/wiki/fixtures';

export const MOCK_PORT = 54_331;
export const MOCK_URL = `http://localhost:${String(MOCK_PORT)}`;

/** The wiki writer's harness config: the mock's token, repo and API origin (playwright.config). */
export const WIKI_GITHUB_TOKEN = 'mock_wiki_token';
export const WIKI_REPO = 'ac3charland/knowledge';
export const WIKI_GITHUB_API_URL = `${MOCK_URL}/__mock__/github`;

/**
 * The research feature's harness config (playwright.config): the mock's Routine trigger, a fake
 * fire token, and the delivery key a test PUTs a report with.
 */
export const RESEARCH_ROUTINE_FIRE_URL = `${MOCK_URL}/__mock__/routine/fire`;
export const RESEARCH_ROUTINE_FIRE_TOKEN = 'mock_routine_token';
export const RESEARCH_DELIVERY_KEY = 'mock_research_delivery_key';

// Resolved against the Playwright working directory (frontend/, where the config
// lives). Avoids import.meta, which Playwright's CJS config loader can't transpile.
export const AUTH_FILE = path.join(process.cwd(), 'e2e', '.auth', 'user.json');

export const E2E_USER = {
  email: 'demo@alfred.test',
  password: 'demo-password-123',
};

/** The ingest key this deployment is configured with — the credential a keyed caller sends. */
export const INGEST_API_KEY = 'mock_ingest_key';

/** The session-ledger key — accepted by the two ledger routes and nothing else. */
export const LEDGER_API_KEY = 'mock_ledger_key';

/** The alfred connector's key — accepted by /api/mcp and nothing else. */
export const MCP_API_KEY = 'mock_mcp_key';

/** A seed payload: the rows the mock should hold for a test. */
export interface SeedState {
  folders?: Folder[];
  items?: Item[];
  projects?: Project[];
  epics?: SeededEpic[];
  codeItems?: CodeItem[];
  weeklyPlans?: WeeklyPlan[];
  habits?: Habit[];
  habitEntries?: HabitEntry[];
  commAccounts?: CommAccount[];
  commMessages?: CommMessage[];
  commVerdicts?: CommVerdict[];
  commPeople?: CommPerson[];
  commHandles?: CommHandle[];
  commRubrics?: CommRubric[];
  commCorrections?: CommCorrection[];
  /** The singleton classifier-health row, as a list so the seed shape stays uniform. */
  commHealth?: CommClassifierHealth[];
  readerPublications?: ReaderPublication[];
  readerPosts?: ReaderPost[];
  /**
   * The singleton tick-health row, as a list so the seed shape stays uniform — and because an
   * EMPTY list is a state of its own: the tick has never run.
   */
  readerHealth?: ReaderHealth[];
  /** Answer every Instapaper `bookmarks/add` with this error code instead of a bookmark. */
  instapaperErrorCode?: number;
  /** The owner's Instapaper folders `folders/list` answers with; defaults to one "To Reader". */
  instapaperFolders?: { folder_id: number; title: string }[];
  /** Answer every research Routine fire with this status (200, the default, accepts it). */
  routineFireStatus?: number;
  /** The wiki's page snapshot, bodies included (the mock serves the body route from them). */
  wikiPages?: WikiPageRow[];
  /** The singleton sync row, as a list: an EMPTY list is "never synced". */
  wikiSync?: WikiSync[];
  /** Folder names already taken in the wiki repo's inbox/ when the test starts. */
  githubInbox?: string[];
  /** The wiki repo's pull requests, newest first, as GitHub lists them. */
  githubPulls?: {
    number: number;
    html_url: string;
    state: 'open' | 'closed';
    merged_at: string | null;
    head: { ref: string; repo: { full_name: string } };
  }[];
  /** Session-ledger rows (`code_sessions`); the story detail links those naming a ticket. */
  codeSessions?: (CodeSessionLink & { prompt?: string | null })[];
  /** The specs and spike findings the Reader lists. */
  projectDocs?: ProjectDoc[];
  /** The morning digest's pause: the single row, or absent for not paused. */
  digestPause?: { resume_on: string | null; paused_at?: string };
}

let sequence = 0;
/** Stable, increasing ISO timestamps so `order=created_at` is deterministic. */
function nextCreatedAt(): string {
  sequence += 1;
  return new Date(Date.UTC(2024, 0, 1, 0, 0, sequence)).toISOString();
}

let sortSequence = 0;
/** Increasing `sort_order` so a subtask group defaults to creation order (ALF-117), matching the
 *  DB backfill (row_number over created_at). Deterministic and overridable per item. */
function nextSortOrder(): number {
  sortSequence += 1;
  return sortSequence;
}

/** Reset every fixture sequence — the local ones plus the shared comms and reader clocks. */
export function resetSeedClock(): void {
  sequence = 0;
  sortSequence = 0;
  resetCommFixtureClock();
  resetReaderFixtureClock();
  resetWikiFixtureClock();
}

export function makeFolder(name: string, overrides: Partial<Folder> = {}): Folder {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    name,
    created_at: overrides.created_at ?? nextCreatedAt(),
    // Increasing rank, so a seeded folder list defaults to creation order in the sidebar
    // (ALF-153) — matching the DB backfill (row_number over created_at).
    sort_order: overrides.sort_order ?? nextSortOrder(),
    description: overrides.description ?? null,
  };
}

/** An archived week-plan document. `html` is the whole self-contained page, verbatim. */
export function makeWeeklyPlan(html: string, overrides: Partial<WeeklyPlan> = {}): WeeklyPlan {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    html,
    uploaded_at: overrides.uploaded_at ?? nextCreatedAt(),
  };
}

/**
 * The residency stamp a seeded FILED item carries. A fixed constant, never `new Date()` —
 * fixtures pin the clock rather than read it.
 */
export const DISPATCHED_AT = '2024-01-01T00:00:00.000Z';

export function makeItem(title: string, overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    created_at: overrides.created_at ?? nextCreatedAt(),
    title,
    notes: overrides.notes ?? null,
    source_url: overrides.source_url ?? null,
    raw_capture: overrides.raw_capture ?? title,
    item_type: overrides.item_type ?? 'unclassified',
    status: overrides.status ?? 'active',
    due_date: overrides.due_date ?? null,
    due_time: overrides.due_time ?? null,
    completed_at: overrides.completed_at ?? null,
    folder_id: overrides.folder_id ?? null,
    // Residency, derived rather than flat: a seed that says `folder_id: 'f1'` means "filed in
    // f1", and filing is what dispatches an item out of the Inbox — so the existing seeds keep
    // meaning what they meant with no edit. Tested against `undefined` rather than `??`, so a
    // seed can state `dispatched_at: null` explicitly and get the one state this story creates:
    // an item that already carries a folder but is still waiting in the Inbox.
    dispatched_at:
      overrides.dispatched_at === undefined
        ? overrides.folder_id == null
          ? null
          : DISPATCHED_AT
        : overrides.dispatched_at,
    parent_id: overrides.parent_id ?? null,
    intended_project_id: overrides.intended_project_id ?? null,
    intended_epic_id: overrides.intended_epic_id ?? null,
    occurrence_index: overrides.occurrence_index ?? null,
    priority: overrides.priority ?? null,
    recurrence: overrides.recurrence ?? null,
    recurrence_series_id: overrides.recurrence_series_id ?? null,
    sort_order: overrides.sort_order ?? nextSortOrder(),
    classified_at: overrides.classified_at ?? null,
    classified_provider: overrides.classified_provider ?? null,
    classified_model: overrides.classified_model ?? null,
    classified_prompt_version: overrides.classified_prompt_version ?? null,
    classified_guess: overrides.classified_guess ?? null,
    classify_attempts: overrides.classify_attempts ?? 0,
    weekly_plan_id: overrides.weekly_plan_id ?? null,
    created_by_agent: overrides.created_by_agent ?? false,
    source_session_id: overrides.source_session_id ?? null,
  };
}

// ── Software Factory seed builders (mirror makeItem/makeFolder). ──

/** A project = a GitHub repo. `key` is the immutable 3-char ref prefix. */
export function makeProject(name: string, overrides: Partial<Project> = {}): Project {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    created_at: overrides.created_at ?? nextCreatedAt(),
    name,
    key: overrides.key ?? 'ALF',
    repo_owner: overrides.repo_owner ?? 'ac3charland',
    repo_name: overrides.repo_name ?? 'alfred',
    github_url: overrides.github_url ?? null,
    ref_seq: overrides.ref_seq ?? 0,
    description: overrides.description ?? null,
    color: overrides.color ?? null,
    cloud_environment: overrides.cloud_environment ?? null,
    exclude_from_pr_ratio: overrides.exclude_from_pr_ratio ?? false,
  };
}

/** An `epics` row as the mock stores it, spec text included. */
export type SeededEpic = Epic & { spec_markdown: string | null };

/** An epic = an organizing bucket; its `ref` is drawn from the project counter. */
export function makeEpic(name: string, overrides: Partial<SeededEpic> = {}): SeededEpic {
  const refNumber = overrides.ref_number ?? 1;
  return {
    id: overrides.id ?? crypto.randomUUID(),
    created_at: overrides.created_at ?? nextCreatedAt(),
    project_id: overrides.project_id ?? crypto.randomUUID(),
    name,
    notes: overrides.notes ?? null,
    ref_number: refNumber,
    ref: overrides.ref ?? `ALF-${String(refNumber)}`,
    archived_at: overrides.archived_at ?? null,
    // The epic-spec columns the Worker writes; a seeded epic carries them only when the test
    // is exercising an already-refined epic.
    spec_path: overrides.spec_path ?? null,
    spec_sha: overrides.spec_sha ?? null,
    spec_markdown: overrides.spec_markdown ?? null,
    refinement_pr_url: overrides.refinement_pr_url ?? null,
  };
}

/** A code story: the `code_items` sidecar row (1:1 on an `items` row). */
export function makeCodeStory(overrides: Partial<CodeItem> = {}): CodeItem {
  const refNumber = overrides.ref_number ?? 1;
  return {
    item_id: overrides.item_id ?? crypto.randomUUID(),
    project_id: overrides.project_id ?? crypto.randomUUID(),
    epic_id: overrides.epic_id ?? crypto.randomUUID(),
    ref_number: refNumber,
    ref: overrides.ref ?? `ALF-${String(refNumber)}`,
    factory_state: overrides.factory_state ?? 'needs_refinement',
    lane: overrides.lane ?? 'human',
    spec_path: overrides.spec_path ?? null,
    spec_sha: overrides.spec_sha ?? null,
    spec_markdown: overrides.spec_markdown ?? null,
    refinement_pr_url: overrides.refinement_pr_url ?? null,
    implementation_pr_url: overrides.implementation_pr_url ?? null,
    blocked_reason: overrides.blocked_reason ?? null,
    blocked_from: overrides.blocked_from ?? null,
    requires_refinement: overrides.requires_refinement ?? true,
    done_at: overrides.done_at ?? null,
    created_at: overrides.created_at ?? nextCreatedAt(),
    updated_at: overrides.updated_at ?? nextCreatedAt(),
    priority: overrides.priority ?? 1,
    priority_rev: overrides.priority_rev ?? 0,
  };
}

// ── Habit seed builders. ──

/**
 * The browser's own today — the day the grid rings and the sidebar badge counts. Local, not
 * UTC: a habit's day is the owner's calendar day, so a UTC date would name yesterday's square
 * for anyone west of Greenwich.
 */
export function localToday(): string {
  return formatLocal(new Date());
}

/** A local calendar date `count` days behind today — the same arithmetic the grid walks. */
export function localDaysAgo(count: number): string {
  const then = new Date();
  then.setDate(then.getDate() - count);
  return formatLocal(then);
}

function formatLocal(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

/** A habit definition. Defaults to the reference habit's cadence: every day, one miss a week. */
export function makeHabit(name: string, overrides: Partial<Habit> = {}): Habit {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    name,
    notes: overrides.notes ?? null,
    criteria: overrides.criteria ?? [{ key: 'light', label: 'Outside for light', kind: 'boolean' }],
    active_days: overrides.active_days ?? [1, 2, 3, 4, 5, 6, 7],
    allowance: overrides.allowance ?? 1,
    started_on: overrides.started_on ?? '2026-01-01',
    archived_at: overrides.archived_at ?? null,
    sort_order: overrides.sort_order ?? null,
    created_at: overrides.created_at ?? nextCreatedAt(),
  };
}

/** One logged day, carrying both the raw results and the status frozen from them. */
export function makeHabitEntry(
  habitId: string,
  entryDate: string,
  overrides: Partial<HabitEntry> = {},
): HabitEntry {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    habit_id: habitId,
    entry_date: entryDate,
    status: overrides.status ?? 'met',
    results: overrides.results ?? null,
    note: overrides.note ?? null,
    created_at: overrides.created_at ?? nextCreatedAt(),
    updated_at: overrides.updated_at ?? nextCreatedAt(),
  };
}
