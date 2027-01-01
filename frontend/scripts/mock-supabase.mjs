/**
 * In-memory mock of the Supabase HTTP API (GoTrue Auth + PostgREST) for the
 * Playwright integration suite.
 *
 * WHY: every Supabase touch in alfred is server-side (middleware getUser,
 * lib/data readers, route handlers) — so Playwright's browser-level page.route()
 * can't intercept it. Instead we point the Next server's NEXT_PUBLIC_SUPABASE_URL
 * at this process (see playwright.config.ts). The real @supabase/ssr client,
 * cookie handling, PostgREST query strings and route handlers all still execute;
 * only the database+auth backend is faked. That makes these genuine integration
 * tests with zero production-code branches, and lets us drive the authenticated
 * app to any seeded state.
 *
 * It implements just the subset of the wire protocol alfred uses:
 *   Auth (GoTrue):
 *     POST /auth/v1/token?grant_type=password|refresh_token   → mint a session
 *     GET  /auth/v1/user                                      → the single user
 *     POST /auth/v1/logout                                    → 204
 *   Data (PostgREST):
 *     GET|HEAD|POST|PATCH|DELETE /rest/v1/{folders,items,projects,epics,code_items,weekly_plans,
 *                                     habits,habit_entries,comm_accounts,comm_messages,
 *                                     comm_verdicts,comm_people,comm_handles,comm_rubrics,
 *                                     comm_corrections,comm_classifier_health,
 *                                     reader_publications,reader_posts,reader_health,
 *                                     wiki_pages,wiki_sync,code_sessions,digest_pause,
 *                                     project_docs}
 *                                                             → CRUD + filters
 *     GET  /rest/v1/{task_items,v_code_stories,v_reader_candidates,v_reader_publications}
 *                                                             → computed views
 *     POST /rest/v1/rpc/complete_subtree                      → cascade complete
 *     POST /rest/v1/rpc/complete_and_spawn                    → complete + next occurrence
 *     POST /rest/v1/rpc/{next_code_ref,create_epic,enter_code_module,create_code_story,
 *                         convert_to_code_epic,swap_code_priority,move_code_priority,
 *                         move_code_priority_in_project}
 *                                                             → Software Factory RPCs
 *     POST /rest/v1/rpc/create_weekly_plan_items              → a week's plan items, in one batch
 *     POST /rest/v1/rpc/{comm_purge,comm_record_reply,comm_example_set_version,
 *                        comm_create_inbox_item}
 *                                                             → Comms RPCs
 *     POST /rest/v1/rpc/append_further_reading_sent           → Further reading sent marks
 *     POST /rest/v1/rpc/send_doc_action_items                 → a document's action items → Inbox
 *     POST /rest/v1/rpc/{append_wiki_sent_ideas,append_wiki_sent_picks,send_items_to_wiki,
 *                        search_wiki_pages}
 *                                                             → Wiki RPCs
 *     POST /rest/v1/rpc/consume_article_items                 → delete articles saved to Instapaper
 *     POST /rest/v1/rpc/{upsert_code_sessions,record_code_session}
 *                                                             → the session ledger's two writes
 *   GitHub Git Data API (the wiki writer's six endpoints, under /__mock__/github/repos/…):
 *     GET  …/git/ref/heads/main   GET …/git/commits/{sha}   GET …/git/trees/{sha}
 *     POST …/git/trees            POST …/git/commits         PATCH …/git/refs/heads/main
 *   and the wiki header's one read, answered from the seeded `githubPulls`:
 *     GET  /__mock__/github/repos/…/pulls
 *   Instapaper (not part of Supabase — the Reader's Send route calls it from the Next server,
 *   where page.route() can't reach, so INSTAPAPER_API_URL points it here):
 *     POST /api/1/bookmarks/add                               → a bookmark, or a seeded error
 *     POST /api/1/bookmarks/unarchive                         → the same bookmark, or the error
 *     POST /api/1.1/folders/list                              → the seeded folders (To Reader)
 *   The research Routine's API trigger (not part of Supabase — the research routes fire it from
 *   the Next server, so RESEARCH_ROUTINE_FIRE_URL points it here):
 *     POST /__mock__/routine/fire      → a session URL, or the status a test set
 *   A blog's feed (not part of Supabase — adding a feed makes the Next server fetch its URL,
 *   where page.route() can't reach, so a test adds one of these URLs):
 *     GET  /__mock__/feeds/blog.xml   → a small Atom feed titled "Mock Blog"
 *     GET  /__mock__/feeds/homepage   → an HTML page, which is not a feed
 *   Test control (not part of Supabase):
 *     GET  /__mock__/health   POST /__mock__/reset   POST /__mock__/seed   GET /__mock__/state
 *     POST /__mock__/github/fail-next  → make the next matching GitHub request fail once
 *     POST /__mock__/routine/respond   → { status } every later fire answers (200 = accept)
 *
 * Single-process, in-memory, single worker (playwright.config runs workers: 1),
 * so a shared store with per-test reset/seed is safe. Self-contained: only Node
 * builtins, no cross-package imports, so `node scripts/mock-supabase.mjs` runs
 * standalone as a Playwright webServer.
 */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';

const PORT = Number(process.env.MOCK_SUPABASE_PORT ?? '54331');

// The single user. alfred is single-user; credentials are shared with the
// Playwright auth.setup (see e2e/support/constants.ts).
const USER = {
  id: process.env.E2E_USER_ID ?? '00000000-0000-4000-8000-000000000001',
  email: process.env.E2E_USER_EMAIL ?? 'demo@alfred.test',
  aud: 'authenticated',
  role: 'authenticated',
  email_confirmed_at: '2024-01-01T00:00:00.000Z',
  phone: '',
  confirmed_at: '2024-01-01T00:00:00.000Z',
  last_sign_in_at: '2024-01-01T00:00:00.000Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2024-01-01T00:00:00.000Z',
  updated_at: '2024-01-01T00:00:00.000Z',
};
const PASSWORD = process.env.E2E_USER_PASSWORD ?? 'demo-password-123';

// Mutable data tables, reset/seeded between tests via /__mock__/*.
/** @type {Record<string, unknown>[]} */
let folders = [];
/** @type {Record<string, unknown>[]} */
let items = [];
/** @type {Record<string, unknown>[]} */
let projects = [];
/** @type {Record<string, unknown>[]} */
let epics = [];
/** @type {Record<string, unknown>[]} */
let codeItems = [];
/** @type {Record<string, unknown>[]} */
let weeklyPlans = [];
/** @type {Record<string, unknown>[]} */
let habits = [];
/** @type {Record<string, unknown>[]} */
let habitEntries = [];
// ── Comms (migration 0034): the mirrored messages and everything hanging off them. ──
/** @type {Record<string, unknown>[]} */
let commAccounts = [];
/** @type {Record<string, unknown>[]} */
let commMessages = [];
/** @type {Record<string, unknown>[]} */
let commVerdicts = [];
/** @type {Record<string, unknown>[]} */
let commPeople = [];
/** @type {Record<string, unknown>[]} */
let commHandles = [];
/** @type {Record<string, unknown>[]} */
let commRubrics = [];
/** @type {Record<string, unknown>[]} */
let commCorrections = [];
/** @type {Record<string, unknown>[]} */
let commHealth = [];
// ── Reader (migration 0035): newsletter posts pulled out of Comms and summarised. ──
/** @type {Record<string, unknown>[]} */
let readerPublications = [];
/** @type {Record<string, unknown>[]} */
let readerPosts = [];
// The singleton tick-health row, held as a list of 0 or 1 rows: an EMPTY table is the state
// before the tick has ever run, which the health surface reads differently from a row with no
// success on it. So it is never auto-seeded — a test that wants a tick's history says so.
/** @type {Record<string, unknown>[]} */
let readerHealth = [];
// ── Instapaper: every call the Send route made, and the error code to answer with. ──
// Recorded as the route sent them — which endpoint, the Authorization header and the decoded
// form body — so a test can check the request was signed, carried the post's body, and went to
// `bookmarks/add` for a newsletter or `bookmarks/unarchive` for an article from To Reader. A
// seeded error code makes every call answer Instapaper's error shape instead of a bookmark; null
// answers a bookmark.
/** @type {{ path: string, authorization: string, params: Record<string, string> }[]} */
let instapaperRequests = [];
/** @type {number | null} */
let instapaperErrorCode = null;
// The owner's Instapaper folders, as `folders/list` answers them — the Further reading send to
// the Reader looks for "To Reader". Defaults to that one folder; a test seeds `[]` for
// an account that has none.
const DEFAULT_INSTAPAPER_FOLDERS = [{ type: 'folder', folder_id: 7_700_001, title: 'To Reader' }];
/** @type {{ type: string, folder_id: number, title: string }[]} */
let instapaperFolders = DEFAULT_INSTAPAPER_FOLDERS;
// ── The research Routine: every fire the research routes made, and the status to answer with. ──
// Recorded as sent — the Authorization and anthropic-beta headers and the fire's `text` — so a test
// can check the fire was authenticated, versioned and carried the post id and brief. 200 answers
// Anthropic's routine_fire body with a session URL; any other status answers an error body.
/** @type {{ authorization: string, beta: string, text: string }[]} */
let routineFires = [];
let routineFireStatus = 200;
// ── Wiki (migration 0038): the page snapshot the Worker writes and the module reads. ──
/** @type {Record<string, unknown>[]} */
let wikiPages = [];
// The singleton sync row, held as a list of 0 or 1 rows: an EMPTY table is "never synced".
/** @type {Record<string, unknown>[]} */
let wikiSync = [];
// ── The session ledger (migration 0049): one row per coding session, keyed by session_id. ──
/** @type {Record<string, unknown>[]} */
let codeSessions = [];
// ── Specs & spikes (migration 0064): the documents the Reader lists. ──
/** @type {Record<string, unknown>[]} */
let projectDocs = [];
// The morning digest's pause (migration 0058): at most one row, `id` fixed to true.
/** @type {Record<string, unknown>[]} */
let digestPause = [];
// The ledger's column ownership (migration 0050), shared by the two ledger RPCs below.
const LEDGER_USAGE = [
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'served_model',
  'subagent_count',
  'usage_by_model',
];
const LEDGER_HOOK_OWNED = [...LEDGER_USAGE, 'cost_usd', 'recorded_at'];
// launch_lane joined this class in migration 0057: the record route reads it from the prompt.
const LEDGER_PLATFORM_OWNED = ['session_created_at', 'model', 'effort_level', 'ref', 'launch_lane'];
const LEDGER_STOP_CODES = new Set([
  'start_unrecorded',
  'subagent_usage_partial',
  'subagents_unreadable',
]);
const LEDGER_HOOK_CODES = new Set([...LEDGER_STOP_CODES, 'price_unknown', 'transcript_regressed']);
// The wiki repo itself, as the Git Data API shows it: see `freshGithub` below. `githubSequence`
// backs `nextSha` (defined near `freshGithub`, much later in the file) and must be initialized
// before this call — `let` is not hoisted, so declaring it down there would throw a
// ReferenceError (TDZ) the moment this line runs.
let githubSequence = 0;
let github = freshGithub();
// The global Backlog priority sequence (migration 0005's `code_priority_seq`): a code_item
// seeded/created without an explicit priority appends at the bottom. Recomputed after each seed.
let nextPriority = 1;
// Migration 0044's `code_priority_rev_seq`: every write that sets a code_item's priority stamps
// its `priority_rev` from here (`setPriority`), so a later write always carries a higher revision.
let nextPriorityRev = 1;
// The subtask sort_order sequence (migration 0018's `item_sort_order_seq`): parked high so an
// item created without an explicit sort_order (a new subtask) appends below every seeded row.
let nextSortOrder = 1_000_000;
// The folder sort_order sequence (migration 0024's `folder_sort_order_seq`): likewise parked
// high, so a folder created without an explicit rank appends at the bottom of the sidebar.
let nextFolderSortOrder = 1_000_000;

// ── helpers ────────────────────────────────────────────────────────────────

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,POST,PATCH,DELETE,OPTIONS',
  // The browser login (createBrowserClient) is the one cross-origin caller; allow
  // every header the supabase client sends so the preflight passes.
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'content-range, x-supabase-api-version',
};

function sendJson(res, status, payload) {
  const shaped = status < 300 && res.selectParams ? projected(payload, res.selectParams) : payload;
  const body = shaped === undefined ? '' : JSON.stringify(shaped);
  res.writeHead(status, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
  res.end(body);
}

function sendNoContent(res) {
  res.writeHead(204, CORS_HEADERS);
  res.end();
}

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/** A PostgREST/control body is JSON; anything else (Instapaper's form body) parses to nothing. */
function parseJsonBody(text) {
  if (text === '') return;
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}

/** A PostgREST request wants a single object when the Accept header asks for it. */
function wantsObject(req) {
  return (req.headers['accept'] ?? '').includes('application/vnd.pgrst.object');
}

function wantsRepresentation(req) {
  return (req.headers['prefer'] ?? '').includes('return=representation');
}

/**
 * A `.select(…, { count: 'exact' })` request. PostgREST reports the total in a `Content-Range`
 * header rather than the body, and supabase-js reads `count` back off that header — so a mock
 * that omits it hands the caller `count: null` however many rows exist.
 */
function wantsCount(req) {
  return (req.headers['prefer'] ?? '').includes('count=');
}

/**
 * Answer a row read, attaching `Content-Range` when the caller asked for a count.
 *
 * `.select(…, { head: true })` arrives as an HTTP **HEAD**, whose response carries the count in
 * that header and NO body at all — which is the whole point of `head: true`, and why a mock that
 * only routes GET answers it `405` and surfaces as a bare `500` two layers up.
 */
function sendRows(req, res, rows, total) {
  const headers = { ...CORS_HEADERS, 'Content-Type': 'application/json' };
  if (wantsCount(req)) {
    const count = total ?? rows.length;
    headers['Content-Range'] = count === 0 ? `*/0` : `0-${String(count - 1)}/${String(count)}`;
  }
  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }
  res.writeHead(200, headers);
  res.end(JSON.stringify(rows));
}

// ── PostgREST filtering ──────────────────────────────────────────────────────

/**
 * Does one row satisfy one PostgREST condition (`op.value`, e.g. `eq.x`, `is.null`,
 * `in.(a,b)`)? A `not.` prefix negates whatever follows it. `gte`/`lte` compare as strings,
 * which is right for the ISO dates and timestamps alfred filters on.
 */
function matchesCondition(row, column, condition) {
  if (condition.startsWith('not.')) return !matchesCondition(row, column, condition.slice(4));
  const dot = condition.indexOf('.');
  const op = condition.slice(0, dot);
  const value = condition.slice(dot + 1);
  switch (op) {
    case 'is': {
      return row[column] === (value === 'null' ? null : value === 'true');
    }
    case 'eq': {
      return String(row[column]) === value;
    }
    case 'neq': {
      // SQL's `<>` is unknown — so false — against a null, exactly as PostgREST answers it.
      return row[column] !== null && row[column] !== undefined && String(row[column]) !== value;
    }
    case 'ilike': {
      // `%`, `_` and PostgREST's `*` are wildcards; a backslash makes the next character literal.
      const pattern = value.replaceAll(/\\(.)|[%*]|_|[^\\]/gs, (token, escaped) => {
        if (escaped === undefined && (token === '%' || token === '*')) return '.*';
        if (escaped === undefined && token === '_') return '.';
        return (escaped ?? token).replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
      });
      return new RegExp(`^${pattern}$`, 'is').test(String(row[column] ?? ''));
    }
    case 'in': {
      // `in.("a","b")` — supabase-js quotes each element, so strip the wrapping parens and
      // any quotes before comparing.
      const members = new Set(
        value
          .replace(/^\(/, '')
          .replace(/\)$/, '')
          .split(',')
          .map((element) => element.replace(/^"/, '').replace(/"$/, '')),
      );
      return members.has(String(row[column]));
    }
    case 'gte': {
      return String(row[column]) >= value;
    }
    case 'lte': {
      return String(row[column]) <= value;
    }
    default: {
      return true;
    }
  }
}

/**
 * `or=(a.op.value,b.op.value)` — any one condition holding. Split on the commas BETWEEN
 * conditions only; alfred's `or` filters never nest or carry an `in` list.
 */
function matchesAny(row, raw) {
  return raw
    .replace(/^\(/, '')
    .replace(/\)$/, '')
    .split(',')
    .some((term) => {
      const dot = term.indexOf('.');
      return matchesCondition(row, term.slice(0, dot), term.slice(dot + 1));
    });
}

/** Apply the `column=op.value` filters from the query string, plus `or=(…)`. */
function applyFilters(rows, searchParameters) {
  let result = rows;
  const nonFilterKeys = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);
  for (const [key, raw] of searchParameters.entries()) {
    if (nonFilterKeys.has(key)) continue;
    result =
      key === 'or'
        ? result.filter((row) => matchesAny(row, raw))
        : result.filter((row) => matchesCondition(row, key, raw));
  }
  return result;
}

/**
 * Project the columns named in `select`, the way PostgREST does — a handler that asks for
 * `select=id,uploaded_at` must not get the other columns back (here that's the 40 KB `html`
 * of a weekly plan). `*` (or an absent select) returns whole rows. alfred only ever selects
 * plain column lists, so embedded resources aren't modelled.
 */
function applySelect(rows, searchParameters) {
  const select = searchParameters.get('select');
  if (select === null || select.trim() === '' || select.includes('*')) return rows;
  const columns = select
    .split(',')
    .map((column) => column.trim())
    .filter(Boolean);
  return rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));
}

/**
 * PostgREST resource embedding, in the ONE shape alfred asks for: `comm_people` selecting the
 * `comm_handles` that resolve to each person. Everywhere else the app selects plain column
 * lists, so this is a named special case rather than a general join planner — and it takes the
 * pre-projection rows too, since a select that omits `id` leaves nothing to join on.
 */
function applyEmbeds(name, projected, source, searchParameters) {
  const select = searchParameters.get('select') ?? '';
  const embed = /comm_handles\(([^)]*)\)/.exec(select);
  if (name !== 'comm_people' || embed === null) return projected;
  const columns = (embed[1] ?? '')
    .split(',')
    .map((column) => column.trim())
    .filter(Boolean);
  return projected.map((row, index) => {
    const personId = source[index]?.id;
    const handles = commHandles.filter((handle) => String(handle.person_id) === String(personId));
    return {
      ...row,
      comm_handles: handles.map((handle) =>
        columns.length === 0 || columns.includes('*')
          ? handle
          : Object.fromEntries(columns.map((column) => [column, handle[column]])),
      ),
    };
  });
}

/**
 * Apply PostgREST's `limit` / `offset` window. Without this a `.limit(1)` read comes back as
 * the whole table, which supabase-js's `.maybeSingle()` then rejects for returning multiple
 * rows — the mock has to narrow the same way the real server does.
 */
function applyRange(rows, searchParameters) {
  const offset = Number(searchParameters.get('offset') ?? '0');
  const limit = searchParameters.get('limit');
  const start = Number.isNaN(offset) ? 0 : offset;
  if (limit === null) return rows.slice(start);
  const count = Number(limit);
  return Number.isNaN(count) ? rows.slice(start) : rows.slice(start, start + count);
}

/**
 * Apply PostgREST's `order`, which may carry several comma-separated terms
 * (`order=sort_order.asc,created_at.asc`). Later terms are applied first and each sort is
 * stable, so the leftmost term ends up dominant — the same precedence the server gives them.
 *
 * A term may also carry an explicit null placement (`sort_order.asc.nullslast`), which is
 * honoured by partitioning the nulls out — comparing them as `''` would sort them first and
 * silently ignore what the caller asked for. Without a marker they keep sorting as `''`.
 */
function applyOrder(rows, searchParameters) {
  const order = searchParameters.get('order');
  if (!order) return rows;
  let result = rows;
  for (const term of order.split(',').toReversed()) {
    const [column, direction, nulls] = term.split('.');
    const rank = nulls === undefined ? result : result.filter((row) => row[column] != null);
    const sorted = rank.toSorted((a, b) => {
      const av = String(a[column] ?? '');
      const bv = String(b[column] ?? '');
      return av < bv ? -1 : av > bv ? 1 : 0;
    });
    const ordered = direction === 'desc' ? sorted.toReversed() : sorted;
    if (nulls === undefined) {
      result = ordered;
      continue;
    }
    const missing = result.filter((row) => row[column] == null);
    result = nulls === 'nullsfirst' ? [...missing, ...ordered] : [...ordered, ...missing];
  }
  return result;
}

function tableFor(name) {
  if (name === 'folders') return folders;
  if (name === 'items') return items;
  if (name === 'projects') return projects;
  if (name === 'epics') return epics;
  if (name === 'code_items') return codeItems;
  if (name === 'weekly_plans') return weeklyPlans;
  if (name === 'habits') return habits;
  if (name === 'habit_entries') return habitEntries;
  if (name === 'comm_accounts') return commAccounts;
  if (name === 'comm_messages') return commMessages;
  if (name === 'comm_verdicts') return commVerdicts;
  if (name === 'comm_people') return commPeople;
  if (name === 'comm_handles') return commHandles;
  if (name === 'comm_rubrics') return commRubrics;
  if (name === 'comm_corrections') return commCorrections;
  if (name === 'comm_classifier_health') return commHealth;
  if (name === 'reader_publications') return readerPublications;
  if (name === 'reader_posts') return readerPosts;
  if (name === 'reader_health') return readerHealth;
  if (name === 'wiki_pages') return wikiPages;
  if (name === 'wiki_sync') return wikiSync;
  if (name === 'code_sessions') return codeSessions;
  if (name === 'project_docs') return projectDocs;
  if (name === 'digest_pause') return digestPause;
  return;
}

// ── row construction ─────────────────────────────────────────────────────────

function newItem(input) {
  return {
    id: input.id ?? randomUUID(),
    created_at: input.created_at ?? new Date().toISOString(),
    title: input.title ?? '',
    notes: input.notes ?? null,
    source_url: input.source_url ?? null,
    raw_capture: input.raw_capture ?? null,
    item_type: input.item_type ?? 'unclassified',
    status: input.status ?? 'active',
    due_date: input.due_date ?? null,
    // A wall-clock time beside the date (migration 0053); the DB returns it as HH:MM:SS.
    due_time: input.due_time ?? null,
    completed_at: input.completed_at ?? null,
    folder_id: input.folder_id ?? null,
    parent_id: input.parent_id ?? null,
    intended_project_id: input.intended_project_id ?? null,
    intended_epic_id: input.intended_epic_id ?? null,
    priority: input.priority ?? null,
    // Inbox residency (migration 0026): null = still in the Inbox, whatever folder_id holds.
    // The DB fills it with a before-insert trigger, so this mirrors that rule — inherit the
    // parent's residency, else a folder means dispatched, else stay in the Inbox. Only an
    // ABSENT value inherits (`=== undefined`, not `??`): a seed that states `dispatched_at: null`
    // beside a folder is asking for the one state no UI can produce — foldered, still in the
    // Inbox — and `??` would silently stamp it dispatched instead. In Postgres that state is
    // reached by UPDATEing a folder onto an existing Inbox row (the trigger only fills in an
    // absent value at insert); a seed skips straight to the end state.
    dispatched_at:
      input.dispatched_at === undefined ? inheritedDispatchedAt(input) : input.dispatched_at,
    classified_at: input.classified_at ?? null,
    classified_provider: input.classified_provider ?? null,
    classified_model: input.classified_model ?? null,
    classified_prompt_version: input.classified_prompt_version ?? null,
    classified_guess: input.classified_guess ?? null,
    classify_attempts: input.classify_attempts ?? 0,
    // Manual subtask rank (migration 0018): explicit when seeded, else the next sequence value —
    // parked high so a POST-created row (e.g. a new subtask) appends at the bottom of its group.
    sort_order: input.sort_order ?? nextSortOrder++,
    // The week-plan document this item was created from (migration 0030); null = an ordinary
    // capture. Only `create_weekly_plan_items` ever sets it.
    weekly_plan_id: input.weekly_plan_id ?? null,
    // Who filed it (migration 0066): only the MCP route ever sets either.
    created_by_agent: input.created_by_agent ?? false,
    source_session_id: input.source_session_id ?? null,
    // The recurrence lineage (migration 0006), so a seeded recurring task can be completed into
    // its next occurrence through `complete_and_spawn`.
    recurrence: input.recurrence ?? null,
    recurrence_series_id: input.recurrence_series_id ?? null,
    occurrence_index: input.occurrence_index ?? null,
  };
}

/** The residency a new item inherits when the caller didn't state one (migration 0026's trigger). */
function inheritedDispatchedAt(input) {
  if (input.parent_id != null) {
    const parent = items.find((row) => String(row.id) === String(input.parent_id));
    // A missing parent falls through to the folder rule, exactly as the DB trigger does.
    if (parent !== undefined) return parent.dispatched_at ?? null;
  }
  return input.folder_id == null ? null : new Date().toISOString();
}

function newFolder(input) {
  return {
    id: input.id ?? randomUUID(),
    created_at: input.created_at ?? new Date().toISOString(),
    name: input.name ?? '',
    // Manual sidebar rank (migration 0024): explicit when seeded, else the next sequence value.
    sort_order: input.sort_order ?? nextFolderSortOrder++,
    // What belongs in this folder (migration 0028); null until the owner writes it.
    description: input.description ?? null,
  };
}

/** An archived week-plan document (migration 0022): the HTML plus when it was uploaded. */
function newWeeklyPlan(input) {
  return {
    id: input.id ?? randomUUID(),
    html: input.html ?? '',
    uploaded_at: input.uploaded_at ?? new Date().toISOString(),
  };
}

/** A habit definition (migration 0023): its criteria blob plus its cadence and allowance. */
function newHabit(input) {
  return {
    id: input.id ?? randomUUID(),
    name: input.name ?? '',
    notes: input.notes ?? null,
    criteria: input.criteria ?? [],
    active_days: input.active_days ?? [1, 2, 3, 4, 5, 6, 7],
    allowance: input.allowance ?? 0,
    started_on: input.started_on ?? new Date().toISOString().slice(0, 10),
    archived_at: input.archived_at ?? null,
    sort_order: input.sort_order ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** One logged day: the raw results AND the status the route derived and froze from them. */
function newHabitEntry(input) {
  const now = new Date().toISOString();
  return {
    id: input.id ?? randomUUID(),
    habit_id: input.habit_id ?? null,
    entry_date: input.entry_date ?? now.slice(0, 10),
    status: input.status ?? 'missed',
    results: input.results ?? null,
    note: input.note ?? null,
    created_at: input.created_at ?? now,
    updated_at: input.updated_at ?? now,
  };
}

// ── Comms row constructors (defaults mirror migration 0034). ──

/** A mailbox / channel. `expected_interval_seconds` is what turns a quiet dot stale. */
function newCommAccount(input) {
  return {
    id: input.id ?? randomUUID(),
    key: input.key ?? '',
    kind: input.kind ?? 'gmail',
    label: input.label ?? '',
    home: input.home ?? 'worker',
    owner_handles: input.owner_handles ?? [],
    enabled: input.enabled ?? true,
    expected_interval_seconds: input.expected_interval_seconds ?? 600,
    cursor: input.cursor ?? null,
    last_seen_at: input.last_seen_at ?? null,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** A mirrored message. Unjudged by default: a tier and how it was reached arrive together. */
function newCommMessage(input) {
  const receivedAt = input.received_at ?? new Date().toISOString();
  return {
    id: input.id ?? randomUUID(),
    account_id: input.account_id ?? null,
    source_id: input.source_id ?? randomUUID(),
    rfc822_message_id: input.rfc822_message_id ?? null,
    thread_key: input.thread_key ?? randomUUID(),
    direction: input.direction ?? 'inbound',
    sender_handle: input.sender_handle ?? '',
    sender_name: input.sender_name ?? null,
    chat_name: input.chat_name ?? null,
    participants: input.participants ?? [],
    subject: input.subject ?? null,
    body: input.body ?? '',
    received_at: receivedAt,
    body_extracted: input.body_extracted ?? true,
    has_attachments: input.has_attachments ?? false,
    has_list_header: input.has_list_header ?? false,
    in_reply_to: input.in_reply_to ?? null,
    references_ids: input.references_ids ?? [],
    filtered_reason: input.filtered_reason ?? null,
    classify_attempts: input.classify_attempts ?? 0,
    tier: input.tier ?? null,
    judged_by: input.judged_by ?? null,
    ask: input.ask ?? null,
    verdict_id: input.verdict_id ?? null,
    classified_at: input.classified_at ?? null,
    reclassify_requested_at: input.reclassify_requested_at ?? null,
    reclassify_failed_at: input.reclassify_failed_at ?? null,
    cleared_at: input.cleared_at ?? null,
    cleared_by: input.cleared_by ?? null,
    inbox_item_id: input.inbox_item_id ?? null,
    created_at: input.created_at ?? receivedAt,
    // The Reader intake's claim stamp (migration 0035). Null until Reader mirrors this message.
    reader_claimed_at: input.reader_claimed_at ?? null,
  };
}

/** The model's judgment of one message, with the provenance a re-run is reconstructed from. */
function newCommVerdict(input) {
  return {
    id: input.id ?? randomUUID(),
    message_id: input.message_id ?? null,
    tier: input.tier ?? 'today',
    owes_reply: input.owes_reply ?? true,
    ask: input.ask ?? '',
    reason: input.reason ?? '',
    provider: input.provider ?? 'anthropic',
    model: input.model ?? 'claude-haiku-4-5',
    prompt_version: input.prompt_version ?? 1,
    rubric_version: input.rubric_version ?? 1,
    example_set_version: input.example_set_version ?? 0,
    person_id: input.person_id ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** A roster person; `high` is the column default. */
function newCommPerson(input) {
  return {
    id: input.id ?? randomUUID(),
    name: input.name ?? '',
    priority: input.priority ?? 'high',
    notes: input.notes ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** One handle belonging to a person — unique across the roster, so it resolves to one human. */
function newCommHandle(input) {
  return {
    id: input.id ?? randomUUID(),
    person_id: input.person_id ?? null,
    handle: input.handle ?? '',
    kind: input.kind ?? 'email',
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** One append-only rubric version. The writer assigns `version` as max + 1. */
function newCommRubric(input) {
  let highestVersion = 0;
  for (const row of commRubrics)
    highestVersion = Math.max(highestVersion, Number(row.version) || 0);
  const version = input.version ?? highestVersion + 1;
  return {
    id: input.id ?? randomUUID(),
    version,
    body: input.body ?? '',
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/**
 * A correction, doubling as one example-set row. Mirrors migration 0034's stamp trigger: an
 * INSERT claims the next set version, so no writer can forget to bump it.
 */
function newCommCorrection(input) {
  return {
    id: input.id ?? randomUUID(),
    message_id: input.message_id ?? null,
    account_label: input.account_label ?? '',
    sender_handle: input.sender_handle ?? '',
    sender_name: input.sender_name ?? null,
    subject: input.subject ?? null,
    body_excerpt: input.body_excerpt ?? null,
    model_tier: input.model_tier ?? null,
    chosen_tier: input.chosen_tier ?? 'today',
    kind: input.kind ?? 'tier_change',
    created_version: input.created_version ?? commExampleSetVersion() + 1,
    pruned_version: input.pruned_version ?? null,
    pruned_at: input.pruned_at ?? null,
    purged_at: input.purged_at ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

/** The singleton classifier-health row (`id = 1`, enforced by a CHECK in the migration). */
function newCommHealth(input) {
  return {
    id: input.id ?? 1,
    last_run_at: input.last_run_at ?? null,
    last_success_at: input.last_success_at ?? null,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
  };
}

/** The `comm_example_set_version()` SQL function: the highest version any row has claimed. */
function commExampleSetVersion() {
  let highest = 0;
  for (const row of commCorrections) {
    highest = Math.max(highest, Number(row.created_version) || 0, Number(row.pruned_version) || 0);
  }
  return highest;
}

// ── Reader row constructors (defaults mirror migration 0035). ──

/** A roster row. `source` has no DB default (the migration always states it), so this picks one. */
function newReaderPublication(input) {
  // Migration 0056: a roster row is a sender (handle) XOR a feed (feed_url).
  const feedUrl = input.feed_url ?? null;
  return {
    id: input.id ?? randomUUID(),
    handle: input.handle ?? (feedUrl === null ? '' : null),
    name: input.name ?? '',
    domain: input.domain ?? null,
    enabled: input.enabled ?? true,
    source: input.source ?? 'auto',
    notes: input.notes ?? null,
    // Migration 0062: null is Auto-pick until the owner pins a kind.
    summary_kind: input.summary_kind ?? null,
    first_seen_at: input.first_seen_at ?? new Date().toISOString(),
    created_at: input.created_at ?? new Date().toISOString(),
    feed_url: feedUrl,
    feed_etag: input.feed_etag ?? null,
    feed_last_modified: input.feed_last_modified ?? null,
    feed_checked_at: input.feed_checked_at ?? null,
    feed_last_success_at: input.feed_last_success_at ?? null,
    feed_last_error: input.feed_last_error ?? null,
    feed_last_error_at: input.feed_last_error_at ?? null,
  };
}

/**
 * A post. Unsummarised by default — `summary_state` and its attempts default like the column. A
 * newsletter unless it says otherwise (migration 0041's `source` default); an Instapaper article
 * carries no mail identity, so a seed's explicit nulls for those are kept rather than defaulted.
 */
function newReaderPost(input) {
  const receivedAt = input.received_at ?? new Date().toISOString();
  const source = input.source ?? 'gmail';
  const mailDefault = (value, fallback) =>
    value === undefined ? (source === 'gmail' ? fallback : null) : value;
  return {
    id: input.id ?? randomUUID(),
    source,
    site: input.site ?? null,
    feed_entry_id: input.feed_entry_id ?? null,
    publication_id: input.publication_id ?? null,
    comm_message_id: input.comm_message_id ?? null,
    account_key: mailDefault(input.account_key, 'gmail-personal'),
    gmail_message_id: mailDefault(input.gmail_message_id, randomUUID()),
    rfc822_message_id: input.rfc822_message_id ?? null,
    title: input.title ?? '',
    author: input.author ?? null,
    canonical_url: input.canonical_url ?? null,
    received_at: receivedAt,
    text: input.text ?? null,
    word_count: input.word_count ?? 0,
    html_extracted: input.html_extracted ?? false,
    headline: input.headline ?? null,
    gist: input.gist ?? null,
    overview: input.overview ?? null,
    model: input.model ?? null,
    prompt_version: input.prompt_version ?? null,
    summary_kind: input.summary_kind ?? null,
    summary_kind_pick: input.summary_kind_pick ?? null,
    summary_state: input.summary_state ?? 'pending',
    summarize_attempts: input.summarize_attempts ?? 0,
    last_error: input.last_error ?? null,
    summarizing_since: input.summarizing_since ?? null,
    model_called_at: input.model_called_at ?? null,
    summarized_at: input.summarized_at ?? null,
    opened_at: input.opened_at ?? null,
    archived_at: input.archived_at ?? null,
    // When the retention sweep took the body (migration 0036). Null = it still holds its text.
    text_swept_at: input.text_swept_at ?? null,
    // The email HTML and the Instapaper send's stamps (migration 0039).
    html: input.html ?? null,
    instapaper_sent_at: input.instapaper_sent_at ?? null,
    instapaper_bookmark_id: input.instapaper_bookmark_id ?? null,
    // The exact text of every Novel-ideas bullet already sent to the wiki (migration 0038).
    wiki_sent_ideas: Array.isArray(input.wiki_sent_ideas) ? [...input.wiki_sent_ideas] : [],
    // The same for Evidence bullets (migration 0040).
    wiki_sent_evidence: Array.isArray(input.wiki_sent_evidence)
      ? [...input.wiki_sent_evidence]
      : [],
    // A research post's question and lifecycle (migration 0047). Null on every other source.
    research_brief: input.research_brief ?? null,
    research_state: input.research_state ?? null,
    research_attempts: input.research_attempts ?? 0,
    research_fired_at: input.research_fired_at ?? null,
    research_session_url: input.research_session_url ?? null,
    research_error: input.research_error ?? null,
    research_delivered_at: input.research_delivered_at ?? null,
    // The exact URL of every Further reading link sent to the Reader / Instapaper (migration 0048).
    further_sent_reader: Array.isArray(input.further_sent_reader)
      ? [...input.further_sent_reader]
      : [],
    further_sent_instapaper: Array.isArray(input.further_sent_instapaper)
      ? [...input.further_sent_instapaper]
      : [],
    created_at: input.created_at ?? receivedAt,
  };
}

// ── Wiki row constructors (defaults mirror migration 0038). ──

/** One snapshotted page. The section is read off the path, as the CHECK constraint demands. */
function newWikiPage(input) {
  const path = String(input.path ?? '');
  const section = input.section ?? /^wiki\/([^/]+)\//.exec(path)?.[1] ?? 'concepts';
  return {
    path,
    section,
    title: input.title ?? '',
    summary: input.summary ?? '',
    tags: input.tags ?? [],
    sources: input.sources ?? [],
    links: input.links ?? [],
    created: input.created ?? null,
    updated: input.updated ?? null,
    body: input.body ?? '',
    parse_error: input.parse_error ?? null,
    blob_oid: input.blob_oid ?? randomUUID().replaceAll('-', ''),
    commit_oid: input.commit_oid ?? 'c0ffee',
    synced_at: input.synced_at ?? new Date().toISOString(),
    search: null,
  };
}

/** The singleton sync row. */
function newWikiSync(input) {
  return {
    id: input.id ?? 1,
    commit_oid: input.commit_oid ?? null,
    synced_at: input.synced_at ?? null,
    pending: input.pending ?? 0,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
  };
}

/** The singleton tick-health row, including the ceiling the tick stamps (migration 0036). */
function newReaderHealth(input) {
  return {
    id: input.id ?? 1,
    last_run_at: input.last_run_at ?? null,
    last_success_at: input.last_success_at ?? null,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
    daily_cap: input.daily_cap ?? null,
    calls_today: input.calls_today ?? null,
    calls_day: input.calls_day ?? null,
    // The To Reader leg's own columns (migration 0041).
    instapaper_last_success_at: input.instapaper_last_success_at ?? null,
    instapaper_last_error: input.instapaper_last_error ?? null,
    instapaper_last_error_at: input.instapaper_last_error_at ?? null,
    // The To Inbox leg's (migration 0060).
    to_inbox_last_success_at: input.to_inbox_last_success_at ?? null,
    to_inbox_last_error: input.to_inbox_last_error ?? null,
    to_inbox_last_error_at: input.to_inbox_last_error_at ?? null,
  };
}

// ── Software Factory row constructors (defaults mirror migration 0002). ──

/** A project = a GitHub repo; `ref_seq` is the shared per-project ref counter. */
function newProject(input) {
  return {
    id: input.id ?? randomUUID(),
    created_at: input.created_at ?? new Date().toISOString(),
    name: input.name ?? '',
    key: input.key ?? 'ALF',
    repo_owner: input.repo_owner ?? '',
    repo_name: input.repo_name ?? '',
    github_url: input.github_url ?? null,
    ref_seq: input.ref_seq ?? 0,
    // What this project is and what work belongs in it (migration 0028).
    description: input.description ?? null,
    // The owner's palette pick; null = Automatic, the creation-slot colour (migration 0041).
    color: input.color ?? null,
    // Dropped from the Dashboard PR ratio when true (migration 0042).
    exclude_from_pr_ratio: input.exclude_from_pr_ratio ?? false,
    // The Claude Code cloud environment launch links preselect (migration 0051).
    cloud_environment: input.cloud_environment ?? null,
  };
}

/** An epic = an organizing bucket; its `ref` is drawn from the project counter. */
function newEpic(input) {
  return {
    id: input.id ?? randomUUID(),
    created_at: input.created_at ?? new Date().toISOString(),
    project_id: input.project_id ?? null,
    name: input.name ?? '',
    notes: input.notes ?? null,
    ref_number: input.ref_number ?? 0,
    ref: input.ref ?? '',
    archived_at: input.archived_at ?? null,
    // The epic-spec columns the webhook Worker writes (never the browser). Null until an
    // epic-refinement PR merges.
    spec_path: input.spec_path ?? null,
    spec_sha: input.spec_sha ?? null,
    spec_markdown: input.spec_markdown ?? null,
    refinement_pr_url: input.refinement_pr_url ?? null,
  };
}

/** A code story: the 1:1 `code_items` sidecar on an `items` row. */
function newCodeItem(input) {
  const now = new Date().toISOString();
  return {
    item_id: input.item_id ?? randomUUID(),
    project_id: input.project_id ?? null,
    epic_id: input.epic_id ?? null,
    ref_number: input.ref_number ?? 0,
    ref: input.ref ?? '',
    factory_state: input.factory_state ?? 'needs_refinement',
    lane: input.lane ?? 'human',
    spec_path: input.spec_path ?? null,
    spec_sha: input.spec_sha ?? null,
    spec_markdown: input.spec_markdown ?? null,
    refinement_pr_url: input.refinement_pr_url ?? null,
    implementation_pr_url: input.implementation_pr_url ?? null,
    blocked_reason: input.blocked_reason ?? null,
    blocked_from: input.blocked_from ?? null,
    // Whether the story still needs a spec (migration 0025). `default true` in the DB, so a
    // seeded/created row needs refinement unless it explicitly says otherwise.
    requires_refinement: input.requires_refinement ?? true,
    created_at: input.created_at ?? now,
    updated_at: input.updated_at ?? now,
    // When the story last reached `done` (migration 0030's trigger); null until it does.
    done_at: input.done_at ?? null,
    // Global Backlog rank (migration 0005): explicit when seeded, else the next sequence value.
    priority: input.priority ?? nextPriority++,
    // Revision of that rank (migration 0044); a seeded row keeps its own, 0 unless it names one.
    priority_rev: input.priority_rev ?? 0,
  };
}

/**
 * The priority landing a new story at the top of `projectId` without displacing any other
 * project's stories — mirrors migration 0016's `top_of_project_priority`: the midpoint between
 * the project's best OUTSTANDING rank and whichever row (any project, any status) sits just
 * above it; a project with no outstanding story falls back to one below the global minimum.
 */
function topOfProjectPriority(projectId) {
  const outstanding = codeItems
    .filter(
      (row) =>
        String(row.project_id) === String(projectId) &&
        row.factory_state !== 'done' &&
        row.factory_state !== 'abandoned',
    )
    .map((row) => Number(row.priority));
  if (outstanding.length === 0) {
    const all = codeItems.map((row) => Number(row.priority));
    return (all.length === 0 ? 0 : Math.min(...all)) - 1;
  }
  const best = Math.min(...outstanding);
  const above = codeItems.map((row) => Number(row.priority)).filter((p) => p < best);
  return above.length === 0 ? best - 1 : (Math.max(...above) + best) / 2;
}

/** Park `nextPriority` past every existing rank so appends land at the bottom (mirrors setval). */
function syncPrioritySequence() {
  let max = 0;
  for (const code of codeItems) max = Math.max(max, Number(code.priority) || 0);
  nextPriority = max + 1;
}

/** Set one code_item's priority and stamp its revision, as migration 0044's trigger does. */
function setPriority(target, value) {
  target.priority = value;
  target.priority_rev = nextPriorityRev++;
}

/** A `digest_pause` row (migration 0058): the single row, keyed on `id = true`. */
function newDigestPause(input) {
  return {
    id: true,
    resume_on: input.resume_on ?? null,
    paused_at: input.paused_at ?? new Date().toISOString(),
  };
}

/** A `project_docs` row (migration 0064). Defaults to merged findings waiting for a summary. */
function newProjectDoc(input) {
  const kind = input.kind ?? 'spike';
  return {
    id: randomUUID(),
    project_id: null,
    item_id: null,
    kind,
    path: '',
    title: null,
    state: 'merged',
    pr_url: null,
    pr_updated_at: null,
    body: null,
    sha: null,
    needs_fetch: false,
    session_id: null,
    landed_at: null,
    read_at: null,
    seen_at: null,
    updated_since_seen: false,
    gist: null,
    action_items: [],
    sent_action_items: [],
    summary_state: kind === 'spec' ? 'none' : 'pending',
    attempts: 0,
    last_error: null,
    summarizing_since: null,
    model_called_at: null,
    summarized_at: null,
    model: null,
    prompt_version: null,
    created_at: new Date().toISOString(),
    ...input,
  };
}

/** Build a function that picks the right row constructor for a real table. */
function rowConstructorFor(name) {
  if (name === 'folders') return newFolder;
  if (name === 'items') return newItem;
  if (name === 'projects') return newProject;
  if (name === 'epics') return newEpic;
  if (name === 'code_items') return newCodeItem;
  if (name === 'weekly_plans') return newWeeklyPlan;
  if (name === 'habits') return newHabit;
  if (name === 'habit_entries') return newHabitEntry;
  if (name === 'comm_accounts') return newCommAccount;
  if (name === 'comm_messages') return newCommMessage;
  if (name === 'comm_verdicts') return newCommVerdict;
  if (name === 'comm_people') return newCommPerson;
  if (name === 'comm_handles') return newCommHandle;
  if (name === 'comm_rubrics') return newCommRubric;
  if (name === 'comm_corrections') return newCommCorrection;
  if (name === 'comm_classifier_health') return newCommHealth;
  if (name === 'reader_publications') return newReaderPublication;
  if (name === 'reader_posts') return newReaderPost;
  if (name === 'wiki_pages') return newWikiPage;
  if (name === 'wiki_sync') return newWikiSync;
  if (name === 'reader_health') return newReaderHealth;
  if (name === 'digest_pause') return newDigestPause;
  if (name === 'project_docs') return newProjectDoc;
  return;
}

/** Ids of an item plus every descendant (matches the DB parent_id cascade). */
function subtreeIds(rootId) {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of items) {
      if (item.parent_id !== null && ids.has(item.parent_id) && !ids.has(item.id)) {
        ids.add(item.id);
        grew = true;
      }
    }
  }
  return ids;
}

// ── Computed views (migration 0002) ─────────────────────────────────────────
// These are derived on read from the real arrays, never stored.

/**
 * The `task_items` view: items NOT in the factory — i.e. items with no
 * `code_items` sidecar (matches the migration's `not exists` predicate). Returns
 * the full `items` shape so the same filters/order apply as a plain `items` read.
 */
function taskItemsRows() {
  const inFactory = new Set(codeItems.map((code) => code.item_id));
  return items.filter((item) => !inFactory.has(item.id));
}

/**
 * The `v_code_stories` view: each `code_items` row joined to its `items`,
 * `projects`, and `epics` rows, flattened to EXACTLY the columns the migration's
 * view selects (renamed timestamps and the joined project/epic fields). Rows whose
 * joins don't resolve are dropped, mirroring the view's inner joins.
 */
function codeStoryRows() {
  const itemById = new Map(items.map((item) => [item.id, item]));
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const epicById = new Map(epics.map((epic) => [epic.id, epic]));
  /** @type {Record<string, unknown>[]} */
  const rows = [];
  for (const code of codeItems) {
    const item = itemById.get(code.item_id);
    const project = projectById.get(code.project_id);
    const epic = epicById.get(code.epic_id);
    // Drop rows whose joins don't resolve (mirrors the view's inner joins).
    if ([item, project, epic].includes(undefined)) continue;
    rows.push({
      item_id: code.item_id,
      project_id: code.project_id,
      epic_id: code.epic_id,
      ref_number: code.ref_number,
      ref: code.ref,
      factory_state: code.factory_state,
      lane: code.lane,
      spec_path: code.spec_path,
      spec_sha: code.spec_sha,
      spec_markdown: code.spec_markdown,
      refinement_pr_url: code.refinement_pr_url,
      implementation_pr_url: code.implementation_pr_url,
      blocked_reason: code.blocked_reason,
      blocked_from: code.blocked_from,
      code_created_at: code.created_at,
      code_updated_at: code.updated_at,
      priority: code.priority,
      title: item.title,
      notes: item.notes,
      source_url: item.source_url,
      item_created_at: item.created_at,
      project_key: project.key,
      project_name: project.name,
      repo_owner: project.repo_owner,
      repo_name: project.repo_name,
      epic_name: epic.name,
      epic_ref: epic.ref,
      epic_archived_at: epic.archived_at,
      epic_spec_path: epic.spec_path ?? null,
      requires_refinement: code.requires_refinement ?? true,
      created_by_agent: item.created_by_agent ?? false,
      source_session_id: item.source_session_id ?? null,
    });
  }
  return rows;
}

/**
 * The `v_reader_candidates` view (migration 0036): inbound bulk senders on the personal Gmail
 * account, inside 30 days, that are NOT on the roster — grouped by handle, ranked by volume then
 * recency, named by the most recent message that carried a display name.
 */
function readerCandidateRows() {
  const personal = commAccounts.find((account) => account.key === 'gmail-personal');
  if (personal === undefined) return [];
  const rostered = new Set(readerPublications.map((publication) => publication.handle));
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;

  /** @type {Map<string, Record<string, unknown>[]>} */
  const byHandle = new Map();
  for (const message of commMessages) {
    if (String(message.account_id) !== String(personal.id)) continue;
    if (message.direction !== 'inbound') continue;
    if (message.has_list_header !== true) continue;
    if (new Date(String(message.received_at)).getTime() < since) continue;
    if (rostered.has(message.sender_handle)) continue;
    const handle = String(message.sender_handle);
    byHandle.set(handle, [...(byHandle.get(handle) ?? []), message]);
  }

  const rows = [];
  for (const [handle, messages] of byHandle) {
    // Newest first, so "the most recent name" and "last seen" are both read off the head.
    const newestFirst = messages.toSorted((a, b) =>
      String(b.received_at).localeCompare(String(a.received_at)),
    );
    const named = newestFirst.find((message) => message.sender_name != null);
    rows.push({
      handle,
      name: named?.sender_name ?? null,
      message_count: messages.length,
      last_seen_at: newestFirst[0]?.received_at ?? null,
    });
  }

  return rows.toSorted(
    (a, b) =>
      b.message_count - a.message_count ||
      String(b.last_seen_at).localeCompare(String(a.last_seen_at)),
  );
}

/**
 * The `v_reader_publications` view (migration 0036): every roster row plus `last_post_at`, the
 * newest `received_at` across its posts — null for a publication with none.
 */
function readerPublicationRows() {
  return readerPublications.map((publication) => {
    const arrivals = readerPosts
      .filter((post) => String(post.publication_id) === String(publication.id))
      .map((post) => String(post.received_at));
    return {
      ...publication,
      last_post_at: arrivals.length === 0 ? null : arrivals.toSorted().at(-1),
    };
  });
}

/** Resolve a computed view name to its derived rows, or undefined if not a view. */
function viewRows(name) {
  if (name === 'task_items') return taskItemsRows();
  if (name === 'v_code_stories') return codeStoryRows();
  if (name === 'v_reader_candidates') return readerCandidateRows();
  if (name === 'v_reader_publications') return readerPublicationRows();
  return;
}

// ── route handlers ─────────────────────────────────────────────────────────

function handleAuth(req, res, url, body) {
  if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
    const grantType = url.searchParams.get('grant_type');
    if (grantType === 'password' && (body?.email !== USER.email || body?.password !== PASSWORD)) {
      sendJson(res, 400, {
        error: 'invalid_grant',
        error_description: 'Invalid login credentials',
      });
      return;
    }
    // password or refresh_token both mint a fresh, long-lived session.
    sendJson(res, 200, makeSession());
    return;
  }
  if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
    const auth = req.headers['authorization'] ?? '';
    if (!auth.startsWith('Bearer ') || auth.slice(7).length === 0) {
      sendJson(res, 401, { code: 401, message: 'invalid claim: missing sub claim' });
      return;
    }
    // Any non-empty access token we minted maps to the single user.
    sendJson(res, 200, USER);
    return;
  }
  if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
    sendNoContent(res);
    return;
  }
  sendJson(res, 404, { message: `No auth route: ${req.method} ${url.pathname}` });
}

function makeSession() {
  const expiresIn = 60 * 60 * 24 * 365; // far-future so it never expires mid-test
  return {
    access_token: `mock-access-${randomUUID()}`,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    refresh_token: `mock-refresh-${randomUUID()}`,
    user: USER,
  };
}

/**
 * Allocate the next ref number for a project: increment its `ref_seq` and return
 * the new value. Mirrors the `next_code_ref` SQL (the shared epic+story counter).
 * Returns undefined if the project doesn't exist.
 */
function allocateRef(projectId) {
  const project = projects.find((row) => String(row.id) === String(projectId));
  if (project === undefined) return;
  project.ref_seq = Number(project.ref_seq) + 1;
  return project.ref_seq;
}

function handleRpc(req, res, fn, body) {
  if (fn === 'complete_subtree' && req.method === 'POST') {
    const rootId = body?.root_id;
    const ids = subtreeIds(rootId);
    const now = new Date().toISOString();
    const affected = [];
    for (const item of items) {
      if (ids.has(item.id)) {
        item.status = 'completed';
        item.completed_at = now;
        affected.push(item);
      }
    }
    sendJson(res, 200, affected);
    return;
  }

  // Migration 0006's atomic complete-and-spawn, with 0053's time carried along: complete the
  // subtree, then insert the next occurrence (the root's own fields, the engine's next date, the
  // root's time) and deep-copy its ACTIVE children with their own dates and times.
  if (fn === 'complete_and_spawn' && req.method === 'POST') {
    const rootId = String(body?.root_id);
    const root = items.find((row) => String(row.id) === rootId);
    if (root === undefined) {
      sendJson(res, 404, { message: `complete_and_spawn: ${rootId} not found` });
      return;
    }
    const ids = subtreeIds(rootId);
    const activeChildren = items.filter(
      (row) => ids.has(row.id) && String(row.id) !== rootId && row.status === 'active',
    );
    const now = new Date().toISOString();
    const completed = [];
    for (const item of items) {
      if (ids.has(item.id)) {
        item.status = 'completed';
        item.completed_at = now;
        completed.push(item);
      }
    }
    const spawned = newItem({
      title: root.title,
      notes: root.notes,
      source_url: root.source_url,
      folder_id: root.folder_id,
      item_type: root.item_type,
      raw_capture: root.raw_capture,
      recurrence: root.recurrence,
      recurrence_series_id: root.recurrence_series_id,
      due_date: body?.next_due,
      due_time: root.due_time,
      occurrence_index: body?.next_index,
      dispatched_at: root.dispatched_at,
    });
    items.push(spawned);
    const copies = new Map([[rootId, spawned.id]]);
    for (const child of activeChildren) copies.set(String(child.id), randomUUID());
    for (const child of activeChildren) {
      items.push(
        newItem({
          id: copies.get(String(child.id)),
          title: child.title,
          notes: child.notes,
          source_url: child.source_url,
          folder_id: child.folder_id,
          item_type: child.item_type,
          raw_capture: child.raw_capture,
          parent_id: copies.get(String(child.parent_id)),
          due_date: child.due_date,
          due_time: child.due_time,
          dispatched_at: spawned.dispatched_at,
        }),
      );
    }
    sendJson(res, 200, { completed, spawned });
    return;
  }

  // ── Software Factory RPCs (migration 0002) ──
  if (fn === 'next_code_ref' && req.method === 'POST') {
    const n = allocateRef(body?.p_project);
    // A scalar-returning RPC sends the bare value.
    sendJson(res, 200, n ?? null);
    return;
  }

  if (fn === 'create_epic' && req.method === 'POST') {
    const project = projects.find((row) => String(row.id) === String(body?.p_project));
    const key = project?.key ?? null;
    const n = allocateRef(body?.p_project);
    const epic = newEpic({
      project_id: body?.p_project,
      name: body?.p_name,
      ref_number: n,
      ref: `${key}-${String(n)}`,
    });
    epics.push(epic);
    sendJson(res, 200, epic);
    return;
  }

  if (fn === 'enter_code_module' && req.method === 'POST') {
    const project = projects.find((row) => String(row.id) === String(body?.p_project));
    const key = project?.key ?? null;
    const n = allocateRef(body?.p_project);
    // Flip the item to `code` and clear task-only fields (the DB CHECK constraint).
    const item = items.find((row) => String(row.id) === String(body?.p_item));
    if (item !== undefined) {
      item.item_type = 'code';
      item.due_date = null;
      item.due_time = null;
      item.parent_id = null;
      item.status = 'active';
      item.completed_at = null;
      // The gate consumes the item, so it leaves the Inbox (migration 0026).
      item.dispatched_at = new Date().toISOString();
    }
    // Migration 0033: the gate takes the same refinement mark create_code_story does, so a
    // `Bug:` / `Spike:` task is admitted straight into Ready for Dev (ALF-215).
    const requiresRefinement = body?.p_requires_refinement ?? true;
    const code = newCodeItem({
      item_id: body?.p_item,
      project_id: body?.p_project,
      epic_id: body?.p_epic,
      ref_number: n,
      ref: `${key}-${String(n)}`,
      requires_refinement: requiresRefinement,
      factory_state: requiresRefinement ? 'needs_refinement' : 'ready_for_dev',
    });
    codeItems.push(code);
    sendJson(res, 200, code);
    return;
  }

  // Create a brand-new story from the board's `+` (migration 0004, extended by 0025): insert a
  // fresh `items` row AND its sidecar in one step. `p_requires_refinement` decides where it
  // lands — Needs Refinement when set (the default), Ready for Dev when the New Story dialog's
  // checkbox is cleared.
  if (fn === 'create_code_story' && req.method === 'POST') {
    const project = projects.find((row) => String(row.id) === String(body?.p_project));
    const key = project?.key ?? null;
    const n = allocateRef(body?.p_project);
    const item = newItem({
      title: body?.p_title ?? '',
      notes: body?.p_notes ?? null,
      item_type: 'code',
    });
    items.push(item);
    const requiresRefinement = body?.p_requires_refinement ?? true;
    const code = newCodeItem({
      item_id: item.id,
      project_id: body?.p_project,
      epic_id: body?.p_epic,
      ref_number: n,
      ref: `${key}-${String(n)}`,
      requires_refinement: requiresRefinement,
      factory_state: requiresRefinement ? 'needs_refinement' : 'ready_for_dev',
      priority: topOfProjectPriority(body?.p_project),
    });
    codeItems.push(code);
    sendJson(res, 200, code);
    return;
  }

  // The epic conversion (migration 0019 / ALF-129): the parent becomes a NEW epic (its title
  // + notes), each ACTIVE child becomes a story at the top of the project's Backlog in display
  // order (the bottom-up walk — each top_of_project_priority call lands the next child above
  // the previous one), and the parent is consumed (a task completes, anything else deletes).
  if (fn === 'convert_to_code_epic' && req.method === 'POST') {
    const parent = items.find((row) => String(row.id) === String(body?.p_item));
    if (parent === undefined) {
      sendJson(res, 400, { message: `convert_to_code_epic: item not found (${body?.p_item})` });
      return;
    }
    const project = projects.find((row) => String(row.id) === String(body?.p_project));
    const key = project?.key ?? null;
    const epicN = allocateRef(body?.p_project);
    const epic = newEpic({
      project_id: body?.p_project,
      name: parent.title,
      notes: parent.notes,
      ref_number: epicN,
      ref: `${key}-${String(epicN)}`,
    });
    epics.push(epic);
    const children = items
      .filter((row) => row.parent_id === parent.id && row.status === 'active')
      .toSorted((a, b) => Number(b.sort_order) - Number(a.sort_order));
    const stories = [];
    for (const child of children) {
      const n = allocateRef(body?.p_project);
      const priority = topOfProjectPriority(body?.p_project);
      child.item_type = 'code';
      child.due_date = null;
      child.due_time = null;
      child.parent_id = null;
      child.status = 'active';
      child.completed_at = null;
      // Converting consumes the child, so it leaves the Inbox (migration 0026).
      child.dispatched_at = new Date().toISOString();
      const code = newCodeItem({
        item_id: child.id,
        project_id: body?.p_project,
        epic_id: epic.id,
        ref_number: n,
        ref: `${key}-${String(n)}`,
        priority,
      });
      codeItems.push(code);
      // Prepend, so the array comes back in display order (first child highest).
      stories.unshift(code);
    }
    if (parent.item_type === 'task') {
      parent.status = 'completed';
      parent.completed_at = new Date().toISOString();
    } else {
      items = items.filter((row) => row.id !== parent.id);
    }
    sendJson(res, 200, { epic, stories });
    return;
  }

  // Swap two stories' global priority (the Backlog chevron reorder). Mirrors migration 0043: one
  // statement under a deferrable unique constraint, checked once both rows hold their new rank —
  // so a direct exchange, each story written once, straight to its final rank.
  if (fn === 'swap_code_priority' && req.method === 'POST') {
    const a = codeItems.find((row) => row.ref === body?.p_a);
    const b = codeItems.find((row) => row.ref === body?.p_b);
    if (a === undefined || b === undefined) {
      sendJson(res, 400, {
        message: `swap_code_priority: unknown ref (${body?.p_a} / ${body?.p_b})`,
      });
      return;
    }
    const aPriority = a.priority;
    setPriority(a, b.priority);
    setPriority(b, aPriority);
    sendJson(res, 200, a === b ? [a] : [a, b]);
    return;
  }

  // Jump a story to the top/bottom of the global Backlog (migration 0009 — the double-chevron
  // move). Re-rank it one step beyond the current extreme (min-1 / max+1 over the OTHER rows), a
  // single-row write outside the live range, so the unique index never sees a transient duplicate.
  if (fn === 'move_code_priority' && req.method === 'POST') {
    const target = codeItems.find((row) => row.ref === body?.p_ref);
    if (target === undefined) {
      sendJson(res, 400, { message: `move_code_priority: unknown ref (${body?.p_ref})` });
      return;
    }
    const others = codeItems.filter((row) => row !== target).map((row) => row.priority);
    setPriority(
      target,
      body?.p_to_top
        ? (others.length === 0 ? 0 : Math.min(...others)) - 1
        : (others.length === 0 ? 0 : Math.max(...others)) + 1,
    );
    sendJson(res, 200, [target]);
    return;
  }

  // Jump a story to the top/bottom of ITS OWN PROJECT (ALF-110 — the repurposed double-chevron).
  // Mirrors `move_code_priority_in_project`'s midpoint math: insert between the project's current
  // best/worst OUTSTANDING OTHER story and whichever OTHER row sits just past it, so no other
  // project's ranks ever change. The project extreme excludes done/abandoned (ALF-120) — a hidden
  // completed story must not define the top/bottom of the project.
  if (fn === 'move_code_priority_in_project' && req.method === 'POST') {
    const target = codeItems.find((row) => row.ref === body?.p_ref);
    if (target === undefined) {
      sendJson(res, 400, {
        message: `move_code_priority_in_project: unknown ref (${body?.p_ref})`,
      });
      return;
    }
    const others = codeItems.filter((row) => row !== target);
    const projectOthers = others
      .filter(
        (row) =>
          row.project_id === target.project_id &&
          row.factory_state !== 'done' &&
          row.factory_state !== 'abandoned',
      )
      .map((row) => row.priority);
    const allOthers = others.map((row) => row.priority);
    if (projectOthers.length === 0) {
      setPriority(
        target,
        body?.p_to_top
          ? (allOthers.length === 0 ? 0 : Math.min(...allOthers)) - 1
          : (allOthers.length === 0 ? 0 : Math.max(...allOthers)) + 1,
      );
    } else if (body?.p_to_top) {
      const extreme = Math.min(...projectOthers);
      const above = allOthers.filter((p) => p < extreme);
      setPriority(target, above.length === 0 ? extreme - 1 : (Math.max(...above) + extreme) / 2);
    } else {
      const extreme = Math.max(...projectOthers);
      const below = allOthers.filter((p) => p > extreme);
      setPriority(target, below.length === 0 ? extreme + 1 : (Math.min(...below) + extreme) / 2);
    }
    sendJson(res, 200, [target]);
    return;
  }

  // A week's plan items in one batch (migration 0030): every root, then its children, each
  // stamped with the plan they came from. The roots' created_at descends with array position, so
  // the Inbox — which sorts roots newest-first — lists the week in the order it was sent.
  if (fn === 'create_weekly_plan_items' && req.method === 'POST') {
    const plan = weeklyPlans.find((row) => String(row.id) === String(body?.p_plan));
    if (plan === undefined) {
      sendJson(res, 400, { message: `weekly plan not found (${body?.p_plan})` });
      return;
    }
    const now = Date.now();
    const created = [];
    for (const [index, input] of (body?.p_items ?? []).entries()) {
      const type = input.item_type ?? 'unclassified';
      const root = newItem({
        title: input.title,
        notes: input.notes ?? null,
        item_type: type,
        due_date: input.due_date ?? null,
        priority: input.priority ?? null,
        weekly_plan_id: plan.id,
        created_at: new Date(now - index).toISOString(),
      });
      items.push(root);
      created.push(root);
      for (const child of input.children ?? []) {
        // Children inherit their root's type and created_at; their order comes from sort_order.
        const kid = newItem({
          title: child.title,
          notes: child.notes ?? null,
          item_type: type,
          due_date: child.due_date ?? null,
          priority: child.priority ?? null,
          weekly_plan_id: plan.id,
          parent_id: root.id,
          created_at: root.created_at,
        });
        items.push(kid);
        created.push(kid);
      }
    }
    sendJson(res, 200, created);
    return;
  }

  // ── Comms RPCs (migration 0034) ──

  // The current example-set version: the highest any insert or prune has claimed.
  if (fn === 'comm_example_set_version' && req.method === 'POST') {
    sendJson(res, 200, commExampleSetVersion());
    return;
  }

  // An outbound message drains every queued inbound row of the same account that arrived
  // before it and shares its thread — or that the sent message names in its References chain,
  // which is how IMAP (with no thread id) is drained. Only queued rows: fyi stays put, and a
  // row the owner already cleared keeps the exit it left by. A row that has not been judged yet
  // (tier == null) drains too — the owner can reply before the classifier sweep has judged the
  // original, and that reply genuinely answers it; the classifier's later write never touches
  // cleared_at, so the row ends up cleared AND tiered instead of stuck in the queue forever.
  if (fn === 'comm_record_reply' && req.method === 'POST') {
    const references = body?.p_references ?? [];
    const at = body?.p_at ?? new Date().toISOString();
    let count = 0;
    for (const message of commMessages) {
      const queued =
        String(message.account_id) === String(body?.p_account) &&
        message.direction === 'inbound' &&
        message.cleared_at == null &&
        (message.tier == null || ['asap', 'today', 'whenever'].includes(message.tier)) &&
        String(message.received_at) < String(at);
      const sameThread = message.thread_key === body?.p_thread_key;
      const named =
        message.rfc822_message_id != null && references.includes(message.rfc822_message_id);
      if (queued && (sameThread || named)) {
        message.cleared_at = at;
        message.cleared_by = 'reply';
        count += 1;
      }
    }
    sendJson(res, 200, count);
    return;
  }

  // Turning a message into an Inbox item is ONE write, not two: the item insert and the
  // message's clear land together, so a failed second half can never strand an orphaned item
  // for a retry to duplicate. A message already linked to a live item reuses it; a link whose
  // item is gone mints a fresh one, exactly as the function does.
  if (fn === 'comm_create_inbox_item' && req.method === 'POST') {
    const message = commMessages.find((row) => String(row.id) === String(body?.p_message));
    if (message === undefined) {
      sendJson(res, 400, {
        message: `comm_create_inbox_item: message ${body?.p_message} not found`,
      });
      return;
    }

    // The rest of the lead's thread that this one item discharges (`p_also_clear`): only rows
    // still uncleared and on the lead's own account + thread key — the migration's guard.
    const alsoClear = new Set((body?.p_also_clear ?? []).map(String));
    const clearRest = (itemId) => {
      const cleared = [];
      for (const row of commMessages) {
        if (
          alsoClear.has(String(row.id)) &&
          String(row.id) !== String(message.id) &&
          row.cleared_at == null &&
          row.account_id === message.account_id &&
          row.thread_key === message.thread_key
        ) {
          row.inbox_item_id = itemId;
          row.cleared_at = new Date().toISOString();
          row.cleared_by = 'inbox_item';
          cleared.push(row);
        }
      }
      return cleared;
    };

    if (message.inbox_item_id != null) {
      const linked = items.find((row) => String(row.id) === String(message.inbox_item_id));
      if (linked !== undefined) {
        sendJson(res, 200, {
          item: linked,
          message,
          cleared: clearRest(linked.id),
          created: false,
        });
        return;
      }
    }

    const item = newItem({
      title: body?.p_title ?? '',
      notes: body?.p_notes ?? null,
      source_url: body?.p_source_url ?? null,
    });
    items.push(item);

    message.inbox_item_id = item.id;
    message.cleared_at = new Date().toISOString();
    message.cleared_by = 'inbox_item';

    sendJson(res, 200, { item, message, cleared: clearRest(item.id), created: true });
    return;
  }

  // The deliberate purge — one message, one account, or everything before a cutoff. Unlike the
  // retention sweep it DOES cascade into the example set, stripping the denormalised text from
  // every correction it reaches (including ones whose message an earlier sweep already took).
  if (fn === 'comm_purge' && req.method === 'POST') {
    const messageId = body?.p_message ?? null;
    const accountId = body?.p_account ?? null;
    const before = body?.p_before ?? null;
    if (messageId === null && accountId === null && before === null) {
      sendJson(res, 400, { message: 'comm_purge needs a message, an account, or a cutoff' });
      return;
    }

    const matchesMessage = (message) =>
      (messageId === null || String(message.id) === String(messageId)) &&
      (accountId === null || String(message.account_id) === String(accountId)) &&
      (before === null || String(message.received_at) < String(before));

    const doomed = commMessages.filter((message) => matchesMessage(message));
    const doomedIds = new Set(doomed.map((message) => String(message.id)));
    const accountLabel = commAccounts.find(
      (account) => String(account.id) === String(accountId),
    )?.label;
    const now = new Date().toISOString();

    for (const correction of commCorrections) {
      if (correction.purged_at != null) continue;
      const viaMessage =
        correction.message_id != null && doomedIds.has(String(correction.message_id));
      // A correction whose message is already gone is matched through its own columns, so
      // purging an account or a date range still reaches it.
      const orphaned =
        messageId === null &&
        correction.message_id == null &&
        (accountId === null || correction.account_label === accountLabel) &&
        (before === null || String(correction.created_at) < String(before));
      if (!viaMessage && !orphaned) continue;
      correction.body_excerpt = null;
      correction.subject = null;
      correction.purged_at = now;
    }

    deleteRows('comm_messages', doomed);
    sendJson(res, 200, doomed.length);
    return;
  }

  // ── The session ledger (migrations 0049, 0050) ──
  // Mirror the SQL's column ownership. The hook-owned columns (usage and cost) are kept on a row
  // the recording hook wrote; a recorded prompt keeps its prompt, provenance and skills, and the
  // start it came with; the platform columns never take a null over a recorded value; the
  // recording codes survive a backfill. The mock has no price history, so a recorded row with
  // usage reads `price_unknown` and a null cost, as a real one does before the first price fetch.
  if (fn === 'upsert_code_sessions' && req.method === 'POST') {
    const incoming = Array.isArray(body?.p_rows) ? body.p_rows : [];
    let keptRecorded = 0;
    for (const row of incoming) {
      const existing = codeSessions.find((s) => s.session_id === row.session_id);
      const {
        subagent_count: _subagents,
        usage_by_model: _usage,
        recorded_at: _recorded,
        ...backfillColumns
      } = row;
      const next = {
        skills: [],
        warnings: [],
        ...backfillColumns,
        refreshed_at: new Date().toISOString(),
      };
      if (existing?.usage_by_model != null) {
        for (const column of LEDGER_HOOK_OWNED) next[column] = existing[column];
      }
      if (existing?.recorded_at) {
        next.recorded_at = existing.recorded_at;
        for (const column of LEDGER_PLATFORM_OWNED) next[column] = row[column] ?? existing[column];
      }
      const keepsPrompt =
        existing?.prompt_source === 'recorded' && row.prompt_source !== 'recorded';
      const startUnrecorded = existing?.warnings?.includes('start_unrecorded') ?? false;
      if (keepsPrompt) {
        keptRecorded += 1;
        next.prompt = existing.prompt;
        next.prompt_source = existing.prompt_source;
        if (!startUnrecorded || existing.skills?.length > 0) next.skills = existing.skills;
      }
      if ((keepsPrompt && !startUnrecorded) || (existing?.recorded_at && existing.base_sha)) {
        next.base_sha = existing.base_sha;
        next.builder_sha = existing.builder_sha;
      }
      if (existing) {
        const recordingCodes = (existing.warnings ?? []).filter((w) => LEDGER_HOOK_CODES.has(w));
        next.warnings = [...new Set([...next.warnings, ...recordingCodes])].toSorted();
        Object.assign(existing, next);
      } else codeSessions.push(next);
    }
    sendJson(res, 200, [{ upserted: incoming.length, kept_recorded: keptRecorded }]);
    return;
  }

  if (fn === 'record_code_session' && req.method === 'POST') {
    const row = body?.p_row ?? {};
    let existing = codeSessions.find((s) => s.session_id === row.session_id);
    const inserted = existing === undefined;
    if (inserted) {
      existing = { session_id: row.session_id, repo: row.repo, skills: [], warnings: [] };
      codeSessions.push(existing);
    }
    const before = { ...existing };
    const takeUsage =
      row.output_tokens != null &&
      (before.usage_by_model == null ||
        before.output_tokens == null ||
        row.output_tokens >= before.output_tokens);
    const regressed = row.output_tokens != null && !takeUsage;
    if (takeUsage) {
      for (const column of LEDGER_USAGE) existing[column] = row[column] ?? null;
    }
    if (row.prompt != null && before.prompt_source !== 'recorded') {
      existing.prompt = row.prompt;
      existing.prompt_source = 'recorded';
      if (row.skills !== undefined) existing.skills = row.skills;
    }
    if (row.event === 'session-start' && (!before.recorded_at || before.base_sha == null)) {
      existing.base_sha = row.base_sha ?? null;
      existing.builder_sha = row.builder_sha ?? null;
    }
    for (const column of LEDGER_PLATFORM_OWNED)
      existing[column] = before[column] ?? row[column] ?? null;
    existing.recorded_at = existing.refreshed_at = new Date().toISOString();
    // No price history here, so recorded usage is never priced; a row without it keeps its cost.
    if (existing.usage_by_model != null) existing.cost_usd = null;
    // A stop replaces the stop codes; a start keeps the ones the last stop reported.
    const stopCodes = row.event === 'stop' ? (row.warnings ?? []) : (before.warnings ?? []);
    const sent = stopCodes.filter((w) => LEDGER_STOP_CODES.has(w));
    const kept = (before.warnings ?? []).filter((w) => !LEDGER_HOOK_CODES.has(w));
    const set = [
      ...(regressed || before.warnings?.includes('transcript_regressed')
        ? ['transcript_regressed']
        : []),
      ...(existing.usage_by_model == null ? [] : ['price_unknown']),
    ];
    existing.warnings = [...new Set([...kept, ...sent, ...set])].toSorted();
    sendJson(res, 200, [{ inserted }]);
    return;
  }

  // ── Wiki RPCs (migration 0038) ──

  // One atomic append of the bullets not already recorded, returning the post row. The route
  // asks for the list columns back (`?select=…` + a single-object Accept), which the RPC path
  // honours the way a table read does. `append_wiki_sent_picks` (migration 0040) appends to both
  // sections' columns, each against its own; `append_wiki_sent_ideas` is the ideas-only original.
  if (
    (fn === 'append_wiki_sent_ideas' || fn === 'append_wiki_sent_picks') &&
    req.method === 'POST'
  ) {
    const post = readerPosts.find((row) => String(row.id) === String(body?.p_post));
    const url = new URL(req.url ?? '/', `http://localhost:${String(PORT)}`);
    if (post === undefined) {
      // PostgREST answers a `.single()` that found no row with a 406, not a 200 holding null —
      // real Postgrest's own code and message for "zero rows where exactly one was asked for".
      if (wantsObject(req)) {
        sendJson(res, 406, {
          code: 'PGRST116',
          message: 'JSON object requested, multiple (or no) rows returned',
        });
        return;
      }
      sendJson(res, 200, []);
      return;
    }
    const append = (column, bullets) => {
      const held = new Set(post[column]);
      for (const bullet of bullets ?? []) {
        if (!held.has(bullet)) {
          held.add(bullet);
          post[column] = [...(post[column] ?? []), bullet];
        }
      }
    };
    append('wiki_sent_ideas', body?.p_ideas);
    if (fn === 'append_wiki_sent_picks') append('wiki_sent_evidence', body?.p_evidence);
    const rows = applySelect([post], url.searchParams);
    sendJson(res, 200, wantsObject(req) ? (rows[0] ?? null) : rows);
    return;
  }

  // One atomic append of the Further reading URLs not already sent to the named destination
  // (migration 0048), returning the post row through the route's list columns. An unknown
  // destination raises, as the function does.
  if (fn === 'append_further_reading_sent' && req.method === 'POST') {
    const column = { reader: 'further_sent_reader', instapaper: 'further_sent_instapaper' }[
      String(body?.p_destination)
    ];
    if (column === undefined) {
      sendJson(res, 400, { code: '22023', message: 'unknown destination' });
      return;
    }
    const post = readerPosts.find((row) => String(row.id) === String(body?.p_post));
    const url = new URL(req.url ?? '/', `http://localhost:${String(PORT)}`);
    if (post === undefined) {
      sendJson(res, 406, {
        code: 'PGRST116',
        message: 'JSON object requested, multiple (or no) rows returned',
      });
      return;
    }
    for (const link of body?.p_urls ?? []) {
      if (!post[column].includes(link)) post[column] = [...post[column], link];
    }
    const rows = applySelect([post], url.searchParams);
    sendJson(res, 200, wantsObject(req) ? (rows[0] ?? null) : rows);
    return;
  }

  // One Inbox item per named action item not already sent, first ticked newest. The locking that
  // makes it safe from two tabs is real-Postgres behaviour, proven by the integration suite.
  if (fn === 'send_doc_action_items' && req.method === 'POST') {
    const doc = projectDocs.find((row) => String(row.id) === String(body?.p_doc_id));
    if (doc === undefined) {
      sendJson(res, 200, null);
      return;
    }
    const story = codeItems.find((row) => row.item_id === doc.item_id);
    const project = projects.find((row) => row.id === doc.project_id);
    const title = String(items.find((row) => row.id === doc.item_id)?.title ?? doc.title);
    const from = `From the findings: “${title.replace(/^\s*spike:\s*/i, '')}”${
      story === undefined ? '' : ` — ${String(story.ref)}`
    }`;
    const wanted = new Set(body?.p_titles);
    const now = Date.now();
    const created = doc.action_items
      .filter((action) => wanted.has(action.title) && !doc.sent_action_items.includes(action.title))
      .map((action, index) =>
        newItem({
          title: action.title,
          notes: [action.notes, from].filter(Boolean).join('\n\n'),
          source_url: `https://github.com/${project.repo_owner}/${project.repo_name}/blob/main/${doc.path}`,
          item_type: 'code',
          intended_project_id: doc.project_id,
          created_at: new Date(now - index).toISOString(),
        }),
      );
    items.push(...created);
    doc.sent_action_items = [...doc.sent_action_items, ...created.map((item) => item.title)];
    const { body: _text, ...listed } = doc;
    sendJson(res, 200, { doc: listed, items: created });
    return;
  }

  // Stamp-then-delete for knowledge rows, all-or-nothing: every id must be an undispatched,
  // childless root knowledge item, or nothing goes. Returns how many were consumed. The
  // corrections-log side effect of the stamp is a real-Postgres trigger, proven by the database
  // integration suite rather than mirrored here.
  if (fn === 'send_items_to_wiki' && req.method === 'POST') {
    const ids = Array.isArray(body?.p_ids) ? body.p_ids.map(String) : [];
    const bad = ids.find((id) => {
      const item = items.find((row) => String(row.id) === id);
      return (
        item === undefined ||
        item.item_type !== 'knowledge' ||
        item.parent_id != null ||
        item.dispatched_at != null
      );
    });
    if (bad !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `send_items_to_wiki: ${bad} is not an undispatched root knowledge item`,
      });
      return;
    }
    const parent = items.find(
      (row) => row.parent_id != null && ids.includes(String(row.parent_id)),
    );
    if (parent !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `send_items_to_wiki: ${String(parent.parent_id)} has subtasks`,
      });
      return;
    }
    const doomed = items.filter((row) => ids.includes(String(row.id)));
    const now = new Date().toISOString();
    for (const row of doomed) row.dispatched_at = now;
    deleteRows('items', doomed);
    sendJson(res, 200, doomed.length);
    return;
  }

  // The same stamp-then-delete for article rows, with the same guards — called once their links
  // are saved to Instapaper.
  if (fn === 'consume_article_items' && req.method === 'POST') {
    const ids = Array.isArray(body?.p_ids) ? body.p_ids.map(String) : [];
    const bad = ids.find((id) => {
      const item = items.find((row) => String(row.id) === id);
      return (
        item === undefined ||
        item.item_type !== 'article' ||
        item.parent_id != null ||
        item.dispatched_at != null
      );
    });
    if (bad !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `consume_article_items: ${bad} is not an undispatched root article item`,
      });
      return;
    }
    const parent = items.find(
      (row) => row.parent_id != null && ids.includes(String(row.parent_id)),
    );
    if (parent !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `consume_article_items: ${String(parent.parent_id)} has subtasks`,
      });
      return;
    }
    const doomed = items.filter((row) => ids.includes(String(row.id)));
    const now = new Date().toISOString();
    for (const row of doomed) row.dispatched_at = now;
    deleteRows('items', doomed);
    sendJson(res, 200, doomed.length);
    return;
  }

  // Consume research rows into queued Reader posts, all-or-nothing, with send_items_to_wiki's
  // guards: every id an undispatched, childless root research item, or nothing changes. Answers
  // the new posts, each carrying its brief (the title, then a blank line and the notes).
  if (fn === 'send_items_to_research' && req.method === 'POST') {
    const ids = [...new Set(Array.isArray(body?.p_ids) ? body.p_ids.map(String) : [])];
    const bad = ids.find((id) => {
      const item = items.find((row) => String(row.id) === id);
      return (
        item === undefined ||
        item.item_type !== 'research' ||
        item.parent_id != null ||
        item.dispatched_at != null
      );
    });
    if (bad !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `send_items_to_research: ${bad} is not an undispatched root research item`,
      });
      return;
    }
    const parent = items.find(
      (row) => row.parent_id != null && ids.includes(String(row.parent_id)),
    );
    if (parent !== undefined) {
      sendJson(res, 400, {
        code: '23514',
        message: `send_items_to_research: ${String(parent.parent_id)} has subtasks`,
      });
      return;
    }
    const doomed = items.filter((row) => ids.includes(String(row.id)));
    const now = new Date().toISOString();
    const posts = doomed.map((item) => {
      const notes = typeof item.notes === 'string' ? item.notes.trim() : '';
      return newReaderPost({
        source: 'research',
        title: item.title,
        research_brief: notes === '' ? item.title : `${String(item.title)}\n\n${notes}`,
        research_state: 'queued',
        received_at: now,
        created_at: now,
      });
    });
    readerPosts.push(...posts);
    for (const row of doomed) row.dispatched_at = now;
    deleteRows('items', doomed);
    sendJson(res, 200, posts);
    return;
  }

  // Body search as a case-insensitive substring match — the same shape the real function
  // answers with: the path, a snippet whose matched words sit between chr(2) and chr(3), and a
  // rank that puts a title hit above a summary hit above a body hit.
  if (fn === 'search_wiki_pages' && req.method === 'POST') {
    const query = String(body?.p_query ?? '').trim();
    const limit = Number(body?.p_limit ?? 20);
    if (query === '') {
      sendJson(res, 200, []);
      return;
    }
    const needle = query.toLowerCase();
    const hits = [];
    for (const page of wikiPages) {
      const inTitle = String(page.title).toLowerCase().includes(needle);
      const inSummary = String(page.summary).toLowerCase().includes(needle);
      const bodyText = String(page.body);
      const at = bodyText.toLowerCase().indexOf(needle);
      if (!inTitle && !inSummary && at === -1) continue;
      const rank = inTitle ? 1 : inSummary ? 0.5 : 0.25;
      hits.push({ path: page.path, snippet: snippetAround(bodyText, at, query.length), rank });
    }
    hits.sort((a, b) => b.rank - a.rank || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    sendJson(res, 200, hits.slice(0, limit));
    return;
  }

  sendJson(res, 404, { message: `No rpc: ${fn}` });
}

/** The markers `ts_headline` is configured with: control characters that never occur in markdown. */
const SNIPPET_START = '\u0002';
const SNIPPET_STOP = '\u0003';

/**
 * A window of roughly 24 words around the first match, with the matched text wrapped in the
 * highlight markers — or the body's first words when the match was in the title or summary,
 * which is what `ts_headline` does with no body hit (`MinWords` of unmarked text).
 */
function snippetAround(bodyText, at, length) {
  const flat = bodyText.replaceAll(/\s+/g, ' ').trim();
  if (at === -1) return flat.split(' ').slice(0, 10).join(' ');
  const flatAt = bodyText.slice(0, at).replaceAll(/\s+/g, ' ').replace(/^\s+/, '').length;
  const before = flat.slice(0, flatAt).split(' ').slice(-8).join(' ');
  const matched = flat.slice(flatAt, flatAt + length);
  const after = flat
    .slice(flatAt + length)
    .split(' ')
    .slice(0, 12)
    .join(' ');
  return `${before}${SNIPPET_START}${matched}${SNIPPET_STOP}${after}`;
}

/** `applySelect` over an RPC's reply, which is one row or a list of them. */
function projected(payload, searchParameters) {
  if (Array.isArray(payload)) return applySelect(payload, searchParameters);
  if (typeof payload !== 'object' || payload === null) return payload;
  return applySelect([payload], searchParameters)[0];
}

function handleRest(req, res, url, body) {
  const rest = url.pathname.slice('/rest/v1/'.length);

  if (rest.startsWith('rpc/')) {
    // PostgREST projects a row-returning RPC by `?select=` just as it does a table.
    res.selectParams = url.searchParams;
    handleRpc(req, res, rest.slice('rpc/'.length), body);
    return;
  }

  // Computed views are read-only and derived on demand (not stored arrays).
  const view = viewRows(rest);
  if (view !== undefined) {
    if (req.method !== 'GET') {
      sendJson(res, 405, { message: `View is read-only: ${rest}` });
      return;
    }
    const rows = applySelect(
      applyRange(
        applyOrder(applyFilters(view, url.searchParams), url.searchParams),
        url.searchParams,
      ),
      url.searchParams,
    );
    sendJson(res, 200, wantsObject(req) ? (rows[0] ?? null) : rows);
    return;
  }

  const table = tableFor(rest);
  if (table === undefined) {
    sendJson(res, 404, { message: `No table: ${rest}` });
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const matched = applyFilters(table, url.searchParams);
    const ordered = applyRange(applyOrder(matched, url.searchParams), url.searchParams);
    const rows = applyEmbeds(
      rest,
      applySelect(ordered, url.searchParams),
      ordered,
      url.searchParams,
    );
    // A single-object read has no count to report, so it keeps the plain JSON path.
    if (req.method === 'GET' && wantsObject(req)) {
      sendJson(res, 200, rows[0] ?? null);
      return;
    }
    // The count is of everything the FILTERS matched, before any range window.
    sendRows(req, res, rows, matched.length);
    return;
  }

  if (req.method === 'POST') {
    const construct = rowConstructorFor(rest);
    const inputs = Array.isArray(body) ? body : [body];
    // `reader_publications.handle` and `.feed_url` are each UNIQUE (migrations 0035, 0056), and
    // the roster route's 409 cases rest on them — so the mock refuses a duplicate with the
    // PostgREST body the real index produces, rather than quietly storing a second row. A null
    // never collides, as in Postgres.
    const duplicateOn = (column) =>
      rest === 'reader_publications'
        ? inputs.find(
            (input) =>
              input?.[column] != null &&
              readerPublications.some((row) => String(row[column]) === String(input[column])),
          )
        : undefined;
    for (const column of ['handle', 'feed_url']) {
      const duplicate = duplicateOn(column);
      if (duplicate !== undefined) {
        sendJson(res, 409, {
          code: '23505',
          details: `Key (${column})=(${String(duplicate[column])}) already exists.`,
          hint: null,
          message: `duplicate key value violates unique constraint "reader_publications_${column}_key"`,
        });
        return;
      }
    }
    // Migration 0066's unique index: one session can't file the same title twice.
    if (rest === 'items') {
      const refiled = inputs.find(
        (input) =>
          input?.source_session_id != null &&
          items.some(
            (row) =>
              row.source_session_id === input.source_session_id &&
              String(row.title).toLowerCase() === String(input.title).toLowerCase(),
          ),
      );
      if (refiled !== undefined) {
        sendJson(res, 409, {
          code: '23505',
          details: null,
          hint: null,
          message: 'duplicate key value violates unique constraint "items_agent_dedupe"',
        });
        return;
      }
    }
    // An upsert arrives as a POST carrying `Prefer: resolution=merge-duplicates` and the
    // conflict target in `on_conflict` — that is how supabase-js sends `.upsert()`, and it is
    // the entries route's entire write path (log a day, correct a day: same call).
    const merge = (req.headers['prefer'] ?? '').includes('resolution=merge-duplicates');
    const conflictColumns = (url.searchParams.get('on_conflict') ?? '')
      .split(',')
      .map((column) => column.trim())
      .filter(Boolean);
    const created = inputs.map((input) => {
      const existing =
        merge && conflictColumns.length > 0
          ? table.find((row) =>
              conflictColumns.every((column) => String(row[column]) === String(input[column])),
            )
          : undefined;
      if (existing !== undefined) {
        Object.assign(existing, input);
        return existing;
      }
      const row = construct === undefined ? { ...input } : construct(input);
      table.push(row);
      return row;
    });
    if (!wantsRepresentation(req)) {
      sendNoContent(res);
      return;
    }
    const projected = applyEmbeds(
      rest,
      applySelect(created, url.searchParams),
      created,
      url.searchParams,
    );
    sendJson(res, 201, wantsObject(req) ? projected[0] : projected);
    return;
  }

  if (req.method === 'PATCH') {
    const matched = applyFilters(table, url.searchParams);
    const now = new Date().toISOString();
    // Migration 0053, mirrored exactly: the trigger clears the time only when the date goes from
    // set to null, and otherwise items_due_time_needs_date refuses a time on an undated row.
    if (rest === 'items') {
      const refused = matched.find((row) => {
        const nextDate = body !== null && 'due_date' in body ? body.due_date : row.due_date;
        const nextTime = body !== null && 'due_time' in body ? body.due_time : row.due_time;
        const cleared = row.due_date != null && nextDate == null;
        return !cleared && nextTime != null && nextDate == null;
      });
      if (refused !== undefined) {
        sendJson(res, 400, {
          code: '23514',
          message:
            'new row for relation "items" violates check constraint "items_due_time_needs_date"',
        });
        return;
      }
    }
    for (const row of matched) {
      const hadDate = row.due_date != null;
      // Migration 0029's two triggers (the human-edit claim rule on items, and the
      // dispatch-time correction-log diff) are deliberately NOT reproduced here — the JS mock
      // can't reproduce real-Postgres trigger semantics, same call the residency and epic-hint
      // stories made; that behaviour is proven by the database package's real-Postgres
      // integration suite instead. This assignment stays a flat passthrough.
      //
      // Migration 0034's stamp trigger IS mirrored, because the version it writes is rendered:
      // `newCommCorrection` already claims the next set version on insert, and this is the same
      // trigger's other half — a row moving from unpruned to pruned claims the next one too.
      // Read before the assignment, exactly as the trigger reads the table before its own row.
      const prunedVersion =
        rest === 'comm_corrections' && row.pruned_at == null && body?.pruned_at != null
          ? commExampleSetVersion() + 1
          : undefined;
      Object.assign(row, body);
      if (prunedVersion !== undefined) row.pruned_version = prunedVersion;
      // Migration 0053's trigger IS mirrored: a writer that clears the date without knowing a
      // time exists still leaves no time behind. Postgres prints a `time` as HH:MM:SS.
      if (rest === 'items') {
        if (hadDate && row.due_date == null) row.due_time = null;
        else if (typeof row.due_time === 'string' && row.due_time.length === 5) {
          row.due_time = `${row.due_time}:00`;
        }
      }
      // code_items bumps updated_at on every write (mirrors the table trigger).
      if (rest === 'code_items') row.updated_at = now;
    }
    if (!wantsRepresentation(req)) {
      sendNoContent(res);
      return;
    }
    const projected = applyEmbeds(
      rest,
      applySelect(matched, url.searchParams),
      matched,
      url.searchParams,
    );
    sendJson(res, 200, wantsObject(req) ? (projected[0] ?? null) : projected);
    return;
  }

  if (req.method === 'DELETE') {
    const matched = applyFilters(table, url.searchParams);
    deleteRows(rest, matched);
    sendNoContent(res);
    return;
  }

  sendJson(res, 405, { message: `Method not allowed: ${req.method}` });
}

/**
 * Delete the matched rows of `rest`, honouring migration 0002's FK cascades:
 * items → its subtree + each item's code_items (on delete cascade); folders →
 * items return to the Inbox (on delete set null, plus migration 0026's before-delete
 * trigger clearing their residency); projects → their epics + code_items (on delete
 * cascade). epics/code_items delete only themselves.
 */
function deleteRows(rest, matched) {
  if (rest === 'folders') {
    const removeIds = new Set(matched.map((row) => row.id));
    for (const item of items) {
      if (removeIds.has(item.folder_id)) {
        item.folder_id = null;
        // Losing the folder used to BE returning to the Inbox; now residency is its own column
        // and has to be cleared too, or the item renders in no view at all (migration 0026).
        item.dispatched_at = null;
      }
    }
    folders = folders.filter((folder) => !removeIds.has(folder.id));
    return;
  }
  if (rest === 'items') {
    const removeIds = new Set();
    for (const row of matched) for (const id of subtreeIds(row.id)) removeIds.add(id);
    items = items.filter((item) => !removeIds.has(item.id));
    codeItems = codeItems.filter((code) => !removeIds.has(code.item_id));
    return;
  }
  if (rest === 'projects') {
    const removeIds = new Set(matched.map((row) => row.id));
    epics = epics.filter((epic) => !removeIds.has(epic.project_id));
    codeItems = codeItems.filter((code) => !removeIds.has(code.project_id));
    projects = projects.filter((project) => !removeIds.has(project.id));
    return;
  }
  if (rest === 'epics') {
    const removeRows = new Set(matched);
    epics = epics.filter((epic) => !removeRows.has(epic));
    return;
  }
  if (rest === 'code_items') {
    const removeRows = new Set(matched);
    codeItems = codeItems.filter((code) => !removeRows.has(code));
    return;
  }
  if (rest === 'weekly_plans') {
    const removeRows = new Set(matched);
    weeklyPlans = weeklyPlans.filter((plan) => !removeRows.has(plan));
    return;
  }
  if (rest === 'habits') {
    // The FK cascades a habit's entries with it (migration 0023).
    const removeIds = new Set(matched.map((row) => row.id));
    habitEntries = habitEntries.filter((entry) => !removeIds.has(entry.habit_id));
    habits = habits.filter((habit) => !removeIds.has(habit.id));
    return;
  }
  if (rest === 'habit_entries') {
    const removeRows = new Set(matched);
    habitEntries = habitEntries.filter((entry) => !removeRows.has(entry));
    return;
  }
  if (rest === 'comm_accounts') {
    // `comm_messages.account_id` cascades, and each message takes its verdicts with it.
    const removeIds = new Set(matched.map((row) => String(row.id)));
    const doomed = commMessages.filter((message) => removeIds.has(String(message.account_id)));
    deleteRows('comm_messages', doomed);
    commAccounts = commAccounts.filter((account) => !removeIds.has(String(account.id)));
    return;
  }
  if (rest === 'comm_messages') {
    const removeIds = new Set(matched.map((row) => String(row.id)));
    // Verdicts cascade; corrections keep their denormalised text and just lose the pointer,
    // because the example set is what makes the rubric improve rather than reset.
    commVerdicts = commVerdicts.filter((verdict) => !removeIds.has(String(verdict.message_id)));
    for (const correction of commCorrections) {
      if (removeIds.has(String(correction.message_id))) correction.message_id = null;
    }
    // reader_posts.comm_message_id is `on delete set null` (migration 0035): a post outlives the
    // mail it was extracted from.
    for (const post of readerPosts) {
      if (removeIds.has(String(post.comm_message_id))) post.comm_message_id = null;
    }
    commMessages = commMessages.filter((message) => !removeIds.has(String(message.id)));
    return;
  }
  if (rest === 'digest_pause') {
    const removeRows = new Set(matched);
    digestPause = digestPause.filter((row) => !removeRows.has(row));
    return;
  }
  if (rest === 'reader_publications') {
    const removeRows = new Set(matched);
    readerPublications = readerPublications.filter((publication) => !removeRows.has(publication));
    return;
  }
  if (rest === 'reader_posts') {
    const removeRows = new Set(matched);
    readerPosts = readerPosts.filter((post) => !removeRows.has(post));
    return;
  }
  if (rest === 'comm_people') {
    // Handles cascade with the person; a verdict keeps its row and loses the attribution.
    const removeIds = new Set(matched.map((row) => String(row.id)));
    commHandles = commHandles.filter((handle) => !removeIds.has(String(handle.person_id)));
    for (const verdict of commVerdicts) {
      if (removeIds.has(String(verdict.person_id))) verdict.person_id = null;
    }
    commPeople = commPeople.filter((person) => !removeIds.has(String(person.id)));
    return;
  }
  if (rest === 'comm_handles') {
    const removeRows = new Set(matched);
    commHandles = commHandles.filter((handle) => !removeRows.has(handle));
    return;
  }
  if (rest === 'comm_verdicts') {
    const removeRows = new Set(matched);
    commVerdicts = commVerdicts.filter((verdict) => !removeRows.has(verdict));
    return;
  }
  if (rest === 'comm_rubrics') {
    const removeRows = new Set(matched);
    commRubrics = commRubrics.filter((rubric) => !removeRows.has(rubric));
    return;
  }
  if (rest === 'comm_corrections') {
    const removeRows = new Set(matched);
    commCorrections = commCorrections.filter((correction) => !removeRows.has(correction));
    return;
  }
  if (rest === 'comm_classifier_health') {
    const removeRows = new Set(matched);
    commHealth = commHealth.filter((row) => !removeRows.has(row));
  }
}

// ── The wiki repo, as the Git Data API shows it ──────────────────────────────
//
// The writer makes seven requests per send (ref → commit → root tree → inbox tree → new tree →
// new commit → ref update); this emulates exactly those, on a repo whose main starts at one
// commit holding a README and an `inbox/` folder. Trees are recorded as GitHub lists them
// (`{ path, type, sha }` entries), and every commit also records the FLAT files it introduced,
// so a test can read back what a send committed from `/__mock__/state`.

/** The token the harness configures the Next server with; anything else is a 401. */
const WIKI_TOKEN = process.env.WIKI_GITHUB_TOKEN ?? 'mock_wiki_token';

/**
 * The `owner/name` the harness configures the Next server with (e2e/support/constants.ts
 * `WIKI_REPO`). A request for any other repo is a 404, as GitHub answers a repo the token can't
 * see — so a writer that built the wrong repo path fails here instead of passing.
 */
const WIKI_REPO = process.env.WIKI_REPO ?? 'ac3charland/knowledge';

function nextSha(prefix) {
  githubSequence += 1;
  return `${prefix}${String(githubSequence).padStart(6, '0')}`.padEnd(40, '0');
}

/** A repo at its first commit, with `inbox/` holding `inboxNames` (each an empty folder tree). */
function freshGithub(inboxNames = [], pulls = []) {
  const trees = {};
  const inboxEntries = inboxNames.map((name) => {
    const sha = nextSha('t');
    trees[sha] = [];
    return { path: name, type: 'tree', sha };
  });
  const inboxSha = nextSha('t');
  trees[inboxSha] = inboxEntries;
  const rootSha = nextSha('t');
  trees[rootSha] = [
    { path: 'README.md', type: 'blob', sha: nextSha('b') },
    { path: 'inbox', type: 'tree', sha: inboxSha },
  ];
  const head = nextSha('c');
  return {
    head,
    pulls,
    trees,
    commits: { [head]: { sha: head, tree: rootSha, parents: [], message: 'init', files: {} } },
    /**
     * `{ step, status }` — answered once, then cleared. `step` is one of `'ref-read'` (GET
     * ref/heads/main), `'commit-read'` (GET commits/:sha), `'tree-read'` (GET trees/:sha),
     * `'tree'` (POST trees), `'commit'` (POST commits), `'ref'` (PATCH refs/heads/main), or
     * `'any'` (every step).
     */
    failNext: null,
  };
}

/** Whether a pending `fail-next` applies to this step; consumes it when it does. */
function consumeFailure(step) {
  const pending = github.failNext;
  if (pending === null) return;
  if (pending.step !== 'any' && pending.step !== step) return;
  github.failNext = null;
  return pending.status;
}

/** What `/__mock__/state` reports: the head, every commit newest first, and inbox's folders. */
function githubState() {
  const root = github.trees[github.commits[github.head].tree] ?? [];
  const inbox = root.find((entry) => entry.path === 'inbox');
  return {
    head: github.head,
    commits: Object.values(github.commits)
      .toReversed()
      .map(({ sha, message, parents, files }) => ({ sha, message, parents, files })),
    inbox: inbox === undefined ? [] : (github.trees[inbox.sha] ?? []).map((entry) => entry.path),
  };
}

function handleGithub(req, res, url, body) {
  if (url.pathname === '/__mock__/github/fail-next' && req.method === 'POST') {
    github.failNext = { step: body?.step ?? 'any', status: Number(body?.status ?? 502) };
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.headers['authorization'] !== `Bearer ${WIKI_TOKEN}`) {
    sendJson(res, 401, { message: 'Bad credentials' });
    return;
  }

  if (req.method === 'GET' && url.pathname === `/__mock__/github/repos/${WIKI_REPO}/pulls`) {
    sendJson(res, 200, github.pulls);
    return;
  }

  // Everything below hangs off /__mock__/github/repos/{owner}/{repo}/git/…, for the one repo.
  const match = /^\/__mock__\/github\/repos\/([^/]+\/[^/]+)\/git\/(.*)$/.exec(url.pathname);
  if (match === null) {
    sendJson(res, 404, { message: `No GitHub route: ${req.method} ${url.pathname}` });
    return;
  }
  if (match[1] !== WIKI_REPO) {
    sendJson(res, 404, { message: 'Not Found' });
    return;
  }
  const rest = match[2];

  if (req.method === 'GET' && rest === 'ref/heads/main') {
    const failure = consumeFailure('ref-read');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: ref read failing with ${String(failure)}` });
      return;
    }
    sendJson(res, 200, { ref: 'refs/heads/main', object: { type: 'commit', sha: github.head } });
    return;
  }

  if (req.method === 'GET' && rest.startsWith('commits/')) {
    const failure = consumeFailure('commit-read');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: commit read failing with ${String(failure)}` });
      return;
    }
    const commit = github.commits[rest.slice('commits/'.length)];
    if (commit === undefined) {
      sendJson(res, 404, { message: 'Not Found' });
      return;
    }
    sendJson(res, 200, {
      sha: commit.sha,
      message: commit.message,
      tree: { sha: commit.tree },
      parents: commit.parents.map((sha) => ({ sha })),
    });
    return;
  }

  if (req.method === 'GET' && rest.startsWith('trees/')) {
    const failure = consumeFailure('tree-read');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: tree read failing with ${String(failure)}` });
      return;
    }
    const sha = rest.slice('trees/'.length);
    const tree = github.trees[sha];
    if (tree === undefined) {
      sendJson(res, 404, { message: 'Not Found' });
      return;
    }
    sendJson(res, 200, { sha, tree, truncated: false });
    return;
  }

  if (req.method === 'POST' && rest === 'trees') {
    const failure = consumeFailure('tree');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: tree POST failing with ${String(failure)}` });
      return;
    }
    const base = github.trees[body?.base_tree];
    const entries = Array.isArray(body?.tree) ? body.tree : [];
    if (base === undefined || entries.some((entry) => typeof entry.path !== 'string')) {
      sendJson(res, 422, { message: 'Invalid tree' });
      return;
    }
    // The writer only ever adds `inbox/<folder>/<file>` blobs: group them by folder, build one
    // tree per folder, a new inbox tree holding the old folders plus the new ones, and a new
    // root pointing at it.
    const byFolder = new Map();
    const files = {};
    for (const entry of entries) {
      const parts = entry.path.split('/');
      if (parts.length !== 3 || parts[0] !== 'inbox' || entry.type !== 'blob') {
        sendJson(res, 422, { message: `mock: unexpected tree entry ${entry.path}` });
        return;
      }
      files[entry.path] = entry.content;
      const folder = byFolder.get(parts[1]) ?? [];
      folder.push({ path: parts[2], type: 'blob', sha: nextSha('b') });
      byFolder.set(parts[1], folder);
    }
    const oldInbox = base.find((entry) => entry.path === 'inbox');
    const inboxEntries = [...(oldInbox === undefined ? [] : (github.trees[oldInbox.sha] ?? []))];
    for (const [name, blobs] of byFolder) {
      if (inboxEntries.some((entry) => entry.path === name)) {
        sendJson(res, 422, { message: `mock: inbox/${name} already exists` });
        return;
      }
      const sha = nextSha('t');
      github.trees[sha] = blobs;
      inboxEntries.push({ path: name, type: 'tree', sha });
    }
    const inboxSha = nextSha('t');
    github.trees[inboxSha] = inboxEntries;
    const rootSha = nextSha('t');
    github.trees[rootSha] = [
      ...base.filter((entry) => entry.path !== 'inbox'),
      { path: 'inbox', type: 'tree', sha: inboxSha },
    ];
    // The files this tree introduced ride along so the commit can record them.
    github.trees[`${rootSha}:files`] = files;
    sendJson(res, 201, { sha: rootSha });
    return;
  }

  if (req.method === 'POST' && rest === 'commits') {
    const failure = consumeFailure('commit');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: commit POST failing with ${String(failure)}` });
      return;
    }
    const tree = body?.tree;
    if (github.trees[tree] === undefined) {
      sendJson(res, 422, { message: 'Tree SHA does not exist' });
      return;
    }
    const sha = nextSha('c');
    github.commits[sha] = {
      sha,
      tree,
      parents: Array.isArray(body?.parents) ? body.parents : [],
      message: String(body?.message ?? ''),
      files: github.trees[`${tree}:files`] ?? {},
    };
    sendJson(res, 201, { sha });
    return;
  }

  if (req.method === 'PATCH' && rest === 'refs/heads/main') {
    const failure = consumeFailure('ref');
    if (failure !== undefined) {
      sendJson(res, failure, { message: `mock: ref update failing with ${String(failure)}` });
      return;
    }
    const commit = github.commits[body?.sha];
    if (commit === undefined) {
      sendJson(res, 422, { message: 'Object does not exist' });
      return;
    }
    // A fast-forward only: the new commit must sit on the current head.
    if (commit.parents[0] !== github.head) {
      sendJson(res, 422, { message: 'Update is not a fast forward' });
      return;
    }
    github.head = commit.sha;
    sendJson(res, 200, { ref: 'refs/heads/main', object: { type: 'commit', sha: commit.sha } });
    return;
  }

  sendJson(res, 404, { message: `No GitHub route: ${req.method} ${url.pathname}` });
}

function handleControl(req, res, url, body) {
  if (url.pathname === '/__mock__/health') {
    sendJson(res, 200, { ok: true });
    return;
  }
  if (url.pathname === '/__mock__/reset' && req.method === 'POST') {
    folders = [];
    items = [];
    projects = [];
    epics = [];
    codeItems = [];
    weeklyPlans = [];
    habits = [];
    habitEntries = [];
    commAccounts = [];
    commMessages = [];
    commVerdicts = [];
    commPeople = [];
    commHandles = [];
    commRubrics = [];
    commCorrections = [];
    commHealth = [];
    readerPublications = [];
    readerPosts = [];
    readerHealth = [];
    instapaperRequests = [];
    instapaperErrorCode = null;
    routineFires = [];
    routineFireStatus = 200;
    instapaperFolders = DEFAULT_INSTAPAPER_FOLDERS;
    wikiPages = [];
    wikiSync = [];
    codeSessions = [];
    projectDocs = [];
    digestPause = [];
    github = freshGithub();
    nextPriority = 1;
    sendJson(res, 200, { ok: true });
    return;
  }
  if (url.pathname === '/__mock__/seed' && req.method === 'POST') {
    nextPriority = 1;
    folders = Array.isArray(body?.folders) ? body.folders.map((f) => newFolder(f)) : [];
    items = Array.isArray(body?.items) ? body.items.map((i) => newItem(i)) : [];
    projects = Array.isArray(body?.projects) ? body.projects.map((p) => newProject(p)) : [];
    epics = Array.isArray(body?.epics) ? body.epics.map((e) => newEpic(e)) : [];
    codeItems = Array.isArray(body?.codeItems) ? body.codeItems.map((c) => newCodeItem(c)) : [];
    weeklyPlans = Array.isArray(body?.weeklyPlans)
      ? body.weeklyPlans.map((w) => newWeeklyPlan(w))
      : [];
    habits = Array.isArray(body?.habits) ? body.habits.map((h) => newHabit(h)) : [];
    habitEntries = Array.isArray(body?.habitEntries)
      ? body.habitEntries.map((e) => newHabitEntry(e))
      : [];
    // Comms. Handles are built before people so the roster's embedded read has them in hand,
    // and corrections last so the example-set version they claim counts every seeded row.
    commAccounts = Array.isArray(body?.commAccounts)
      ? body.commAccounts.map((a) => newCommAccount(a))
      : [];
    commMessages = Array.isArray(body?.commMessages)
      ? body.commMessages.map((m) => newCommMessage(m))
      : [];
    commVerdicts = Array.isArray(body?.commVerdicts)
      ? body.commVerdicts.map((v) => newCommVerdict(v))
      : [];
    commPeople = Array.isArray(body?.commPeople)
      ? body.commPeople.map((x) => newCommPerson(x))
      : [];
    commHandles = Array.isArray(body?.commHandles)
      ? body.commHandles.map((h) => newCommHandle(h))
      : [];
    // Rubrics and corrections number THEMSELVES from the rows already stored (migration 0034's
    // `max + 1` writer and its stamp trigger), so each must be appended before the next is
    // built — a `.map()` over the old array would hand every seeded row the same version.
    commRubrics = [];
    for (const rubric of body?.commRubrics ?? []) commRubrics.push(newCommRubric(rubric));
    commCorrections = [];
    for (const correction of body?.commCorrections ?? []) {
      commCorrections.push(newCommCorrection(correction));
    }
    commHealth = Array.isArray(body?.commHealth)
      ? body.commHealth.map((h) => newCommHealth(h))
      : [];
    // Reader. Publications before posts, so a post's publication_id resolves for any read the
    // test makes before the seed response is even inspected.
    readerPublications = Array.isArray(body?.readerPublications)
      ? body.readerPublications.map((p) => newReaderPublication(p))
      : [];
    readerPosts = Array.isArray(body?.readerPosts)
      ? body.readerPosts.map((p) => newReaderPost(p))
      : [];
    // Deliberately not defaulted to one row: an empty table is "the tick has never run".
    readerHealth = Array.isArray(body?.readerHealth)
      ? body.readerHealth.map((h) => newReaderHealth(h))
      : [];
    instapaperRequests = [];
    instapaperErrorCode =
      typeof body?.instapaperErrorCode === 'number' ? body.instapaperErrorCode : null;
    routineFires = [];
    routineFireStatus = typeof body?.routineFireStatus === 'number' ? body.routineFireStatus : 200;
    instapaperFolders = Array.isArray(body?.instapaperFolders)
      ? body.instapaperFolders.map((f) => ({ type: 'folder', ...f }))
      : DEFAULT_INSTAPAPER_FOLDERS;
    // Wiki. The sync row is likewise not defaulted: an empty table is "never synced".
    wikiPages = Array.isArray(body?.wikiPages) ? body.wikiPages.map((p) => newWikiPage(p)) : [];
    wikiSync = Array.isArray(body?.wikiSync) ? body.wikiSync.map((s) => newWikiSync(s)) : [];
    codeSessions = Array.isArray(body?.codeSessions)
      ? body.codeSessions.map((r) => ({ ...r }))
      : [];
    projectDocs = Array.isArray(body?.projectDocs)
      ? body.projectDocs.map((d) => newProjectDoc(d))
      : [];
    // At most one row, like the table's boolean key.
    digestPause = body?.digestPause == null ? [] : [newDigestPause(body.digestPause)];
    // The wiki repo starts fresh on every seed, with whatever inbox/ folders the test names
    // already taken (so a send's folder-name suffixing can be exercised).
    github = freshGithub(
      Array.isArray(body?.githubInbox) ? body.githubInbox : [],
      Array.isArray(body?.githubPulls) ? body.githubPulls : [],
    );
    // Park the sequence above every seeded rank so gate-created stories append at the bottom.
    syncPrioritySequence();
    sendJson(res, 200, {
      folders,
      items,
      projects,
      epics,
      codeItems,
      weeklyPlans,
      habits,
      habitEntries,
      commAccounts,
      commMessages,
      commVerdicts,
      commPeople,
      commHandles,
      commRubrics,
      commCorrections,
      commHealth,
      readerPublications,
      readerPosts,
      readerHealth,
      wikiPages,
      wikiSync,
      codeSessions,
      projectDocs,
    });
    return;
  }
  if (url.pathname === '/__mock__/state' && req.method === 'GET') {
    sendJson(res, 200, {
      instapaperRequests,
      routineFires,
      folders,
      items,
      projects,
      epics,
      codeItems,
      weeklyPlans,
      habits,
      habitEntries,
      commAccounts,
      commMessages,
      commVerdicts,
      commPeople,
      commHandles,
      commRubrics,
      commCorrections,
      commHealth,
      readerPublications,
      readerPosts,
      readerHealth,
      wikiPages,
      wikiSync,
      codeSessions,
      projectDocs,
      github: githubState(),
    });
    return;
  }
  if (url.pathname === '/__mock__/feeds/blog.xml' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    res.end(
      '<?xml version="1.0" encoding="utf-8"?>' +
        '<feed xmlns="http://www.w3.org/2005/Atom"><title>Mock Blog</title>' +
        '<entry><id>mock-1</id><title>A post</title></entry></feed>',
    );
    return;
  }
  if (url.pathname === '/__mock__/feeds/homepage' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!DOCTYPE html><html><head><title>Mock Blog</title></head><body></body></html>');
    return;
  }
  if (url.pathname === '/__mock__/routine/respond' && req.method === 'POST') {
    routineFireStatus = typeof body?.status === 'number' ? body.status : 200;
    sendJson(res, 200, { ok: true });
    return;
  }
  if (url.pathname === '/__mock__/routine/fire' && req.method === 'POST') {
    routineFires.push({
      authorization: req.headers.authorization ?? '',
      beta: req.headers['anthropic-beta'] ?? '',
      text: typeof body?.text === 'string' ? body.text : '',
    });
    if (routineFireStatus !== 200) {
      sendJson(res, routineFireStatus, {
        type: 'error',
        error: { type: 'mock_error', message: 'Mocked routine refusal' },
      });
      return;
    }
    const session = `session_mock${String(routineFires.length).padStart(4, '0')}`;
    sendJson(res, 200, {
      type: 'routine_fire',
      claude_code_session_id: session,
      claude_code_session_url: `https://claude.ai/code/${session}`,
    });
    return;
  }
  sendJson(res, 404, { message: `No control route: ${req.method} ${url.pathname}` });
}

/**
 * Instapaper's Full API, as much of it as the send routes use: `bookmarks/add` for a newsletter
 * or a Further reading link, `bookmarks/unarchive` for an article from To Reader, and
 * `folders/list` for the Further reading send to the Reader. Each save answers the JSON array
 * Instapaper does — a bookmark, or (when a test seeded one) an error with its code. An add mints
 * a new bookmark id; an unarchive answers with the bookmark it was handed.
 */
function handleInstapaper(req, res, url, raw) {
  // The owner's folders, recorded like every other call so a test can see the listing happened.
  if (url.pathname === '/api/1.1/folders/list' && req.method === 'POST') {
    instapaperRequests.push({
      path: url.pathname,
      authorization: req.headers.authorization ?? '',
      params: Object.fromEntries(new URLSearchParams(raw)),
    });
    sendJson(res, 200, instapaperFolders);
    return;
  }
  const add = url.pathname === '/api/1/bookmarks/add';
  const unarchive = url.pathname === '/api/1/bookmarks/unarchive';
  if ((!add && !unarchive) || req.method !== 'POST') {
    sendJson(res, 404, { message: `No Instapaper route: ${req.method} ${url.pathname}` });
    return;
  }
  const params = Object.fromEntries(new URLSearchParams(raw));
  instapaperRequests.push({
    path: url.pathname,
    authorization: req.headers.authorization ?? '',
    params,
  });
  if (instapaperErrorCode !== null) {
    sendJson(res, 400, [
      { type: 'error', error_code: instapaperErrorCode, message: 'Mocked Instapaper error' },
    ]);
    return;
  }
  const bookmarkId = unarchive ? Number(params['bookmark_id']) : 1000 + instapaperRequests.length;
  sendJson(res, 200, [
    { type: 'bookmark', bookmark_id: bookmarkId, ...(add ? { url: params['url'] ?? '' } : {}) },
  ]);
}

// ── server ───────────────────────────────────────────────────────────────────

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', `http://localhost:${String(PORT)}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    const noBody = new Set(['GET', 'HEAD', 'DELETE']);
    const raw = noBody.has(req.method ?? '') ? '' : await readRawBody(req);
    const body = parseJsonBody(raw);

    try {
      if (url.pathname.startsWith('/__mock__/github/')) {
        handleGithub(req, res, url, body);
      } else if (url.pathname.startsWith('/__mock__/')) {
        handleControl(req, res, url, body);
      } else if (url.pathname.startsWith('/auth/v1/')) {
        handleAuth(req, res, url, body);
      } else if (url.pathname.startsWith('/rest/v1/')) {
        handleRest(req, res, url, body);
      } else if (url.pathname.startsWith('/api/1/') || url.pathname.startsWith('/api/1.1/')) {
        handleInstapaper(req, res, url, raw);
      } else {
        sendJson(res, 404, { message: `Not found: ${req.method} ${url.pathname}` });
      }
    } catch (error) {
      sendJson(res, 500, { message: error instanceof Error ? error.message : 'mock error' });
    }
  })();
});

server.listen(PORT, () => {
  process.stdout.write(`mock-supabase listening on http://localhost:${String(PORT)}\n`);
});
