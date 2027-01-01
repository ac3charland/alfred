// alfred — convenience aliases over the generated Supabase schema types.
import type { LaunchLane } from '@/lib/code/launch-lane';
import type { Database } from '@/lib/database.types';
import type { WeekWindow } from '@/lib/github/week';

export type ItemType = Database['public']['Enums']['item_type'];
export type ItemStatus = Database['public']['Enums']['item_status'];
export type ItemPriority = Database['public']['Enums']['task_priority'];

export type Item = Database['public']['Tables']['items']['Row'];
/**
 * What an item carries into the factory: the fields its story card shows before the next reload.
 * Who filed it is among them because a story launched straight after dispatch builds its prompt
 * from that card.
 */
export type FactoryCandidate = Pick<
  Item,
  'id' | 'title' | 'notes' | 'source_url' | 'created_by_agent' | 'source_session_id'
>;
export type ItemInsert = Database['public']['Tables']['items']['Insert'];
export type ItemUpdate = Database['public']['Tables']['items']['Update'];

export type Folder = Database['public']['Tables']['folders']['Row'];
export type FolderInsert = Database['public']['Tables']['folders']['Insert'];
export type FolderUpdate = Database['public']['Tables']['folders']['Update'];

// ── Habit tracker — definitions plus one row per logged day. ──

/** The four stored day verdicts. `skipped` is the only one a caller ever states. */
export type HabitDayStatus = Database['public']['Enums']['habit_day_status'];

export type Habit = Database['public']['Tables']['habits']['Row'];
export type HabitInsert = Database['public']['Tables']['habits']['Insert'];
export type HabitUpdate = Database['public']['Tables']['habits']['Update'];

export type HabitEntry = Database['public']['Tables']['habit_entries']['Row'];
export type HabitEntryInsert = Database['public']['Tables']['habit_entries']['Insert'];

// ── Software Factory (the `code` item type) — Project / Epic / Story model. ──

export type CodeFactoryState = Database['public']['Enums']['code_factory_state'];
export type CodeLane = Database['public']['Enums']['code_lane'];

export type Project = Database['public']['Tables']['projects']['Row'];
export type ProjectInsert = Database['public']['Tables']['projects']['Insert'];
export type ProjectUpdate = Database['public']['Tables']['projects']['Update'];

/**
 * An epic as every list and store holds it: the row without its spec snapshot, whose text is
 * read only when the spec is opened. Leaving it off the type makes a read that over-fetches it
 * fail to compile.
 */
export type Epic = Omit<Database['public']['Tables']['epics']['Row'], 'spec_markdown'>;
export type EpicInsert = Database['public']['Tables']['epics']['Insert'];
export type EpicUpdate = Database['public']['Tables']['epics']['Update'];

export type CodeItem = Database['public']['Tables']['code_items']['Row'];
/** The sidecar as a write replies with it: every column but the spec's text. */
export type CodeItemReply = Omit<CodeItem, 'spec_markdown'>;
export type CodeItemInsert = Database['public']['Tables']['code_items']['Insert'];
export type CodeItemUpdate = Database['public']['Tables']['code_items']['Update'];

/**
 * The flattened board read shape: a code story joined to its item, project, epic — without the
 * spec's text, which is read only when the ticket is opened.
 */
export type CodeStory = Omit<Database['public']['Views']['v_code_stories']['Row'], 'spec_markdown'>;

/**
 * A recorded Claude Code session as the story detail links it: the slim `code_sessions` columns
 * the store keeps. A session belongs to a story by `ref` AND `repo` (`owner/name`), since `ref`
 * has no foreign key and another repo's prompt could open with the same ref.
 */
export interface CodeSessionLink {
  session_id: string;
  ref: string;
  repo: string;
  launch_lane: LaunchLane | null;
  session_created_at: string | null;
}

/** A row returned by the `get_subtree` RPC: an item plus its depth in the tree. */
export type SubtreeRow = Database['public']['Functions']['get_subtree']['Returns'][number];

// ── PR ratio — the Dashboard's weekly merged-PR split across repos. ─────────

/** One project's slice of the week: its repo's merged-PR count and its share of the total. */
export interface PrRatioRepoCount {
  /** The project's repo as `owner/name` (`repo_owner/repo_name`), e.g. 'ac3charland/realplay'. */
  repo: string;
  /** The project's name — the bar segment's and legend's label. */
  label: string;
  count: number;
  /** Integer share of `total`; the percentages across all repos sum to exactly 100. */
  percentage: number;
}

/**
 * The catch-all bucket: merged PRs in every repo that is NOT a project's. It carries no
 * `repo` because it is not one repo, and its `percentage` shares the same 100 as `repos`.
 */
export interface PrRatioOtherCount {
  count: number;
  percentage: number;
}

/**
 * `GET /api/code/pr-ratio` — the merged-PR split for the seven days ending when the request
 * was made. `repos` holds one entry per Code module project, in project creation order (oldest
 * first), which is the bar's left-to-right order.
 * Computed live from GitHub, so it is neither persisted nor reconciled into any store.
 *
 * `other` is ABSENT when the deployment can't measure the bucket at all, and present at zero
 * when it measured and found nothing — a distinction the card needs, since only the second
 * one is honestly "no PRs merged elsewhere in the window".
 */
export interface PrRatioResponse {
  week: WeekWindow;
  total: number;
  repos: PrRatioRepoCount[];
  other?: PrRatioOtherCount;
}

// ── Lines-changed velocity — the Dashboard's weekly churn series. ───────────

/** One calendar week of the velocity series. */
export interface LocWeek {
  /** ISO date of the week's Sunday, in UTC — e.g. '2026-09-06'. */
  week: string;
  /** Lines added + removed that week across every measured repo, by every non-bot author. */
  lines: number;
  /**
   * Trailing mean of `lines` over this week and the `averageWeeks - 1` before it, rounded.
   * `null` on the in-progress week, so the trend line stops at the last COMPLETE week.
   */
  average: number | null;
  /** True for the calendar week still in progress — its `lines` is a partial count. */
  partial: boolean;
}

/**
 * `GET /api/code/loc-velocity` — lines changed per week across the project repos. Computed
 * live from GitHub, so it is neither persisted nor reconciled into any store.
 */
export interface LocVelocityResponse {
  /** One entry per week in the reported window, oldest first; the last is the week in progress. */
  weeks: LocWeek[];
  /** `owner/name` of every project repo counted, in project creation order (oldest first). */
  repos: string[];
  /** The trailing window the `average` field was computed over. */
  averageWeeks: number;
}

// ── Weekly plan archive — one uploaded HTML document per week. ──

/** One archived weekly plan, document included. */
export type WeeklyPlan = Database['public']['Tables']['weekly_plans']['Row'];

/**
 * A plan without its document — the picker index. The `html` column is deliberately absent:
 * each plan is tens of KB, so only the selected one's document is ever in memory.
 */
export type WeeklyPlanSummary = Omit<WeeklyPlan, 'html'>;

// ── Comms (the communication firewall) — mirrored messages, verdicts, the roster. ──

/** The four triage tiers. The first three are counted; `fyi` is the unbadged shelf. */
export type CommTier = Database['public']['Enums']['comm_tier'];
/** Which kind of source an account is polled from. */
export type CommAccountKind = Database['public']['Enums']['comm_account_kind'];

export type CommAccount = Database['public']['Tables']['comm_accounts']['Row'];
export type CommAccountInsert = Database['public']['Tables']['comm_accounts']['Insert'];
export type CommAccountUpdate = Database['public']['Tables']['comm_accounts']['Update'];

export type CommMessage = Database['public']['Tables']['comm_messages']['Row'];
export type CommMessageInsert = Database['public']['Tables']['comm_messages']['Insert'];
export type CommMessageUpdate = Database['public']['Tables']['comm_messages']['Update'];

export type CommVerdict = Database['public']['Tables']['comm_verdicts']['Row'];
export type CommVerdictInsert = Database['public']['Tables']['comm_verdicts']['Insert'];

export type CommPerson = Database['public']['Tables']['comm_people']['Row'];
export type CommPersonInsert = Database['public']['Tables']['comm_people']['Insert'];
export type CommPersonUpdate = Database['public']['Tables']['comm_people']['Update'];

export type CommHandle = Database['public']['Tables']['comm_handles']['Row'];
export type CommHandleInsert = Database['public']['Tables']['comm_handles']['Insert'];

export type CommRubric = Database['public']['Tables']['comm_rubrics']['Row'];
export type CommRubricInsert = Database['public']['Tables']['comm_rubrics']['Insert'];

export type CommCorrection = Database['public']['Tables']['comm_corrections']['Row'];
export type CommCorrectionInsert = Database['public']['Tables']['comm_corrections']['Insert'];
export type CommCorrectionUpdate = Database['public']['Tables']['comm_corrections']['Update'];

/** The module-level classifier state — a singleton row, absent until the sweep first runs. */
export type CommClassifierHealth = Database['public']['Tables']['comm_classifier_health']['Row'];

/**
 * A roster person with the handles that resolve to them. The people list is keyed on the
 * human, never the address, so the editor always reads the two together.
 */
export interface CommPersonWithHandles extends CommPerson {
  comm_handles: CommHandle[];
}

/**
 * What the Comms queue view holds, read in one go — by the shell on a first load and by a
 * long-lived tab re-establishing itself whenever it may have missed something (ALF-258).
 *
 * The client holds everything above FYI but only a PAGE of the shelf, so the shelf's size and the
 * Reader's share of it arrive as counts rather than as rows.
 */
export interface CommsSeed {
  accounts: CommAccount[];
  /** Everything above FYI (the queue and anything not yet judged), then the newest shelf page. */
  messages: CommMessage[];
  /** The current verdict behind each of those messages. */
  verdicts: CommVerdict[];
  /** Absent until the classifier sweep has run at least once. */
  health: CommClassifierHealth | undefined;
  /** Every row on the shelf, not just the page in `messages`. */
  shelfCount: number;
  /** Shelf-eligible newsletters the Reader claimed — counted beneath the shelf, never drawn. */
  readerClaimedCount: number;
  /** The newest verdict across the whole window: the classifier's proof of life. */
  lastClassifiedAt: string | null;
  /**
   * The rows the read was asked to `watch`, wherever they sit — a re-run can move a row onto a
   * shelf page that isn't loaded. Empty unless asked. Held apart from `messages` and never
   * rendered: it only lets the store say how a re-run ended.
   */
  watched: CommMessage[];
}

// ── Reader (newsletter posts pulled out of Comms and summarised) — ──

export type ReaderPublication = Database['public']['Tables']['reader_publications']['Row'];
export type ReaderPublicationInsert = Database['public']['Tables']['reader_publications']['Insert'];
export type ReaderPublicationUpdate = Database['public']['Tables']['reader_publications']['Update'];

export type ReaderPost = Database['public']['Tables']['reader_posts']['Row'];
export type ReaderPostInsert = Database['public']['Tables']['reader_posts']['Insert'];
export type ReaderPostUpdate = Database['public']['Tables']['reader_posts']['Update'];

/** The module-level tick state — a singleton row, seeded by the migration. */
export type ReaderHealth = Database['public']['Tables']['reader_health']['Row'];

/**
 * A post without its bodies — the list read's shape. The stored text and the email HTML are tens
 * to hundreds of KB each, times hundreds of rows, and the list renders neither (the owner reads in
 * Instapaper; the send's route reads the body server-side), so every list read and every row verb
 * selects the shared `READER_POST_LIST_COLUMNS` instead of `*`. A research post's brief stays
 * server-side too: only the routes that fire the research Routine read it.
 */
export type ReaderPostListItem = Omit<ReaderPost, 'text' | 'html' | 'research_brief'>;

/**
 * A research post's lifecycle, as `reader_posts.research_state` is CHECKed down to (null on every
 * other source). Separate from {@link ReaderSummaryState}: a delivered report then walks the
 * summary states like any post.
 */
export type ReaderResearchState = 'queued' | 'researching' | 'done' | 'failed';

/**
 * A roster row with the date of its newest post — what `v_reader_publications` returns and what
 * the roster renders. Derived rather than stored: nothing writes back to the roster per post, so
 * "last post" is a `max(received_at)` over that publication's posts, null for one with none.
 */
export type ReaderPublicationListItem = ReaderPublication & { last_post_at: string | null };

/**
 * A bulk sender not on the roster, as `v_reader_candidates` ranks them: how much they send,
 * when they last did, and the display name they last used.
 *
 * Spelled out rather than taken from `Views['v_reader_candidates']['Row']`, because Postgres
 * views carry no NOT NULL metadata and the generated Row types EVERY column nullable — including
 * `handle` and `message_count`, which the view's own `group by` and `count(*)` make impossible to
 * be null. Reads override the query result with `.overrideTypes<ReaderCandidate[]>()`; this is
 * the shape they override to. `name` stays genuinely nullable: a sender whose every message
 * arrived with no display name has none, and the UI falls back to the handle.
 */
export interface ReaderCandidate {
  handle: string;
  name: string | null;
  message_count: number;
  last_seen_at: string;
}

/**
 * Everything the Reader's health surface is derived from, read together: the tick's singleton
 * row and the Gmail account its mail arrives on. A dead summariser and a dead mailbox are
 * different failures with different fixes, so the surface needs both or it can only guess.
 */
export interface ReaderHealthSnapshot {
  /** Absent until the tick has run at least once — that state means the cron has never fired. */
  health: ReaderHealth | undefined;
  /** Absent if the personal Gmail account has never been provisioned. */
  account: CommAccount | undefined;
}

/**
 * The four summary states `reader_posts.summary_state` is CHECKed down to. The column is a plain
 * `text` in the generated Row type (Postgres CHECKs, unlike enums, carry no type-level metadata),
 * so the union is declared by hand here rather than read off `Database`.
 */
export type ReaderSummaryState = 'pending' | 'done' | 'refused' | 'failed';

/**
 * One Further reading item: a link the post itself contains, what the linked piece is called, and
 * what the post uses it for.
 */
export interface ReaderFurtherReading {
  url: string;
  title: string;
  note: string;
}

/** Where a Further reading link is sent: into the Reader (via Instapaper's "To Reader"), or to Unread. */
export type FurtherReadingDestination = 'reader' | 'instapaper';

/**
 * What a Further reading send answers: the post's row with its sent marks extended, the links
 * Instapaper confirmed and those that did not go, and — when some did not — what stopped them, in
 * words that finish the owner's toast ("Sent 1 of 2 to Reader — Instapaper didn't answer for the
 * other"). A ticked link a re-summarise has since dropped is in neither list.
 *
 * `articles` are the reading-list posts of the links sent to the Reader, there before their text
 * is. One whose post could not be written is simply missing: the link is saved, so the Worker's
 * tick brings it in. Empty for a send to Instapaper.
 */
export interface FurtherReadingSendResult {
  post: ReaderPostListItem;
  sent: string[];
  unsent: string[];
  articles: ReaderPostListItem[];
  failure?: string;
}

/**
 * Which question the summariser asks of a publication's posts — `reader_publications.summary_kind`,
 * null when none is pinned and each post's is picked — and the kind a post's summary was written under (`reader_posts.summary_kind`, null on one
 * written before kinds existed, read as `essay`). Both columns are CHECKed text, so the union is
 * declared by hand. Mirrors `workers/src/reader/types.ts`.
 */
export type ReaderSummaryKind = 'essay' | 'roundup' | 'alerts';

/** What `reader_posts.overview` holds for a `done` roundup — its highlights and its Links. */
export interface ReaderRoundupOverview {
  highlights: string[];
  /** The Links, under the essay's own key, so the Further reading checklist serves both. */
  further_reading: ReaderFurtherReading[];
}

/** What an Alerts finding is about. */
export type ReaderAlertCategory = 'sale' | 'security' | 'action' | 'change';

/** One thing in an Alerts post that requires or rewards the owner's attention. */
export interface ReaderAlertFinding {
  category: ReaderAlertCategory;
  detail: string;
  /** The date to act by, as the mail stated it; null when it stated none. */
  deadline: string | null;
}

/** What `reader_posts.overview` holds for a `done` Alerts post. Empty is "nothing notable". */
export interface ReaderAlertsOverview {
  findings: ReaderAlertFinding[];
}

/** The shape `reader_posts.overview` holds for a `done` essay — the model's structured take. */
export interface ReaderOverview {
  novel_ideas: string[];
  evidence: string[];
  argument: string;
  who_should_read: string;
  /**
   * Absent on a summary written before the list existed. Read it through `furtherReadingOf`
   * (`lib/reader/overview.ts`), which is what checks its shape.
   */
  further_reading?: ReaderFurtherReading[];
}

// ── Wiki (the read-only snapshot of the knowledge repo's compiled pages) — ──

export type WikiPageRow = Database['public']['Tables']['wiki_pages']['Row'];

/**
 * A page without its body or search vector — the shape the shell seeds and the module lists.
 * The body is fetched when a page opens and cached by blob id (the weekly-plans precedent: big
 * documents seed lazily), and the tsvector is Postgres's alone.
 */
export type WikiPageIndexRow = Omit<WikiPageRow, 'body' | 'search'>;

/** The singleton sync row: when the snapshot last reconciled and whether the last run failed. */
export type WikiSync = Database['public']['Tables']['wiki_sync']['Row'];

/** One `search_wiki_pages` hit: the page, a snippet with control-character highlight marks, rank. */
export type WikiSearchHit = Database['public']['Functions']['search_wiki_pages']['Returns'][number];

/**
 * What the shell seeds the client with about the wiki repo — and nothing else. `repo` is the
 * `owner/name` GitHub links to raw citations are built from (null when unset), `writable`
 * whether this deployment holds the write token, which is what shows or hides every send
 * affordance. The token itself never leaves the server.
 */
export interface WikiClientConfig {
  repo: string | null;
  writable: boolean;
}

/** What `GET /api/wiki/pages` returns — the same pair the shell seeds. */
export interface WikiSeed {
  pages: WikiPageIndexRow[];
  sync: WikiSync | null;
}

/** The wiki repo's latest ingest PR, as `GET /api/wiki/ingest-pull` reports it. */
export interface WikiIngestPull {
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
}

/** What `GET /api/wiki/page?path=` returns: the body, pinned to the blob it was parsed from. */
export interface WikiPageBody {
  path: string;
  blob_oid: string;
  body: string;
}

/**
 * The morning digest's pause, as the route returns it: present = a pause was stored (it may have
 * expired — see `isDigestPaused`), `resume_on` null = no end date.
 */
export type DigestPause = Pick<
  Database['public']['Tables']['digest_pause']['Row'],
  'paused_at' | 'resume_on'
>;

// ── Specs & spikes (documents Claude Code sessions write in the project repos) — ──

export type ProjectDoc = Database['public']['Tables']['project_docs']['Row'];
export type ProjectDocUpdate = Database['public']['Tables']['project_docs']['Update'];

/**
 * A document as the list holds it: everything but the text, which runs 8 to 62 KB and is read when
 * the document is opened.
 */
export type ProjectDocRow = Omit<ProjectDoc, 'body'>;

/** What a listed document carries of its own story, which the Code store may not be holding. */
export type DocStory = Pick<CodeStory, 'ref' | 'title' | 'factory_state' | 'blocked_from'>;

/** One document as the list reads it: its row, plus what it needs of its story. */
export type ProjectDocListItem = ProjectDocRow & {
  story: DocStory | null;
  /** The newest session recorded against the story in the document's own lane. */
  session: CodeSessionLink | null;
};

/** The text of one document, and where it lives in its repo. */
export interface ProjectDocBody {
  /** The document itself, whichever format it was written in: HTML, or older markdown. */
  markdown: string;
  path: string;
}

/** What sending action items answers with: the document with them marked, and the items made. */
export interface DocActionItemsResult {
  doc: ProjectDocRow;
  /** Only the items this send created; a title already sent makes none. */
  items: Item[];
}

// ── Spec snapshots, read one at a time. ─────────────────────────────────────

/** `GET /api/code/[ref]/detail` — what opening a ticket loads. */
export interface StoryDetail {
  spec_sha: string | null;
  spec_markdown: string | null;
  sessions: CodeSessionLink[];
}

/** `GET /api/epics/[id]/spec` — what "View spec" on an epic loads. */
export interface EpicSpecText {
  spec_sha: string | null;
  spec_markdown: string | null;
}
