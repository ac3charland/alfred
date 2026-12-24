'use client';

import * as React from 'react';

import * as api from '@/lib/api-client';
import { byReceivedDescending, isActive, isArchived } from '@/lib/reader/list';
import { DEFAULT_READER_SORT, type ReaderSortOrder, sortPosts } from '@/lib/reader/post-sort';
import { assertNever } from '@/lib/stores/assert-never';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { type SimpleAction, capturedFields, simpleReducer } from '@/lib/stores/reducer-actions';
import { useToastActions } from '@/lib/stores/toast-store';
import type {
  FurtherReadingDestination,
  FurtherReadingSendResult,
  ReaderHealthSnapshot,
  ReaderPostListItem,
} from '@/lib/types';
import type { ReaderPicks } from '@/lib/wiki/writer/envelope';

/**
 * Reader store — the optimistic client cache of the reading list.
 *
 * Unlike Comms, nothing pushes into this browser out of band yet: no realtime channel, because
 * no surface needs one so far. The one writer besides
 * this tab is the Worker's tick, landing a summary or a health stamp on a row this tab already
 * holds — so `refresh()` re-reads the list when the tab returns to the foreground (the Comms
 * store's re-read has the same shape, on more signals), rather than a subscription.
 */

/**
 * The sentence a refusal wrote for the owner, when it has one. A 409 from the re-summarise verb
 * explains why the post cannot be queued (its body was swept, it never had one) — a case where
 * retrying genuinely cannot work, so the route's own words beat a generic apology. Any other
 * failure is a fault the owner can do nothing about and gets the store's line instead.
 */
function refusal(error: unknown): string | undefined {
  return error instanceof api.ApiError && error.status === 409 ? error.detail : undefined;
}

/**
 * The statuses the Instapaper send route answers with a sentence written for the owner: nothing to
 * send (409), a refusal about this post (422), a rate limit (429), a deployment with no Instapaper
 * (501) and Instapaper itself being unhappy (502). A 500 is the database talking, not the route,
 * and gets the store's own line instead.
 */
const SEND_REFUSAL_STATUSES = new Set([409, 422, 429, 501, 502]);

function sendRefusal(error: unknown): string | undefined {
  return error instanceof api.ApiError && SEND_REFUSAL_STATUSES.has(error.status)
    ? error.detail
    : undefined;
}

/**
 * The statuses the research retry route answers with a sentence written for the owner: a post
 * that isn't a research post (404), one that is still running or already delivered (409), and a
 * deployment with no research set up (501). A 500 is the database talking, not the route.
 */
const RETRY_RESEARCH_REFUSAL_STATUSES = new Set([404, 409, 501]);

function retryResearchRefusal(error: unknown): string | undefined {
  return error instanceof api.ApiError && RETRY_RESEARCH_REFUSAL_STATUSES.has(error.status)
    ? error.detail
    : undefined;
}

/**
 * What a failed wiki send says. Every refusal the send route writes (a bullet re-summarised
 * away, no writer on this deployment, GitHub refusing or busy) is a sentence the owner can act
 * on, so it is quoted whatever the status — unlike {@link refusal}, which only trusts a 409.
 */
function wikiSendFailure(error: unknown): string {
  return (error instanceof api.ApiError ? error.detail : undefined) ?? "Couldn't send to the wiki";
}

/** Each Further reading destination, as the owner's toasts name it. */
const DESTINATION_NAME: Readonly<Record<FurtherReadingDestination, string>> = {
  reader: 'Reader',
  instapaper: 'Instapaper',
};

/**
 * What a Further reading send that saved nothing says: the route's own sentence (a missing "To
 * Reader" folder, Instapaper refusing or not answering) whatever the status, as a wiki send does.
 */
function furtherSendFailure(error: unknown): string {
  return (
    (error instanceof api.ApiError ? error.detail : undefined) ?? "Couldn't send to Instapaper"
  );
}

/**
 * The toast for a send that saved some links and not others: how many went, and what stopped the
 * rest — "Sent 1 of 2 to Reader — Instapaper didn't answer for the other".
 */
export function partialSendToast(
  destination: FurtherReadingDestination,
  result: FurtherReadingSendResult,
): string {
  const sent = result.sent.length;
  const unsent = result.unsent.length;
  const reason = result.failure ?? "Instapaper didn't answer";
  const rest = unsent === 1 ? 'the other' : 'the rest';
  return `Sent ${String(sent)} of ${String(sent + unsent)} to ${DESTINATION_NAME[destination]} — ${reason} for ${rest}`;
}

/**
 * How many archived posts the archive read asks for. The archive is unbounded — every post ever
 * skimmed — while the app's fetch-everything default assumes a bounded table, so this is a
 * deliberate ceiling rather than a page size: the view says so out loud when it hits it, and a
 * "load more" waits until the owner asks for one.
 */
export const ARCHIVE_READ_LIMIT = 200;

/**
 * How far the archive's own read has got. `loaded` is what lets the empty state claim the
 * archive is empty rather than not here yet, and `failed` is what lets the view say so and offer
 * the read again — a blank page is the one answer that tells the owner nothing.
 */
export type ReaderArchiveStatus = 'idle' | 'loading' | 'loaded' | 'failed';

export interface ReaderState {
  posts: ReaderPostListItem[];
  /**
   * What the module's health surface is derived from — the tick's row and the mailbox's account.
   * Seeded by the shell and replaced wholesale; nothing merges into it, because half a snapshot
   * describes a state that never existed.
   */
  health: ReaderHealthSnapshot;
  /** How far the archive's own read has got. */
  archiveStatus: ReaderArchiveStatus;
  /** Whether that read came back at its ceiling, so the archive says it is showing a slice. */
  archiveFull: boolean;
  /**
   * The client clock's time the most recently STARTED health reconcile attempt began, successful
   * or not — `null` between attempts. Read by `lib/comms/health.ts`'s `heldNow`, which is what
   * stops a returning tab's mailbox dot from flashing offline for the fraction of a second the
   * read itself takes — see ALF-252.
   */
  healthReconcileStartedAt: string | null;
  /**
   * Whether this deployment can send to Instapaper at all — all four credentials set on the
   * server. Seeded by the shell and never changed: it is a fact about the deployment, not the
   * data, and the Send verb is drawn disabled when it is false.
   */
  instapaperConfigured: boolean;
  /**
   * The posts with a wiki send in the air. Held here rather than in the checklist, because the
   * checklist remounts each time its overview opens: a flag of its own would forget a send
   * still running, and let a second press commit the same post again.
   */
  wikiSendsInFlight: string[];
  /** The posts with a Further reading send in the air — held here for the same reason. */
  furtherSendsInFlight: string[];
  /**
   * The reading list's order — the owner's choice, kept for the session. Held here rather than in
   * the view, which unmounts on every navigation and would forget it. It orders the posts held,
   * and the list read takes only the newest 200 unarchived ones, so past that "oldest" is the
   * oldest of those. The archive, which outgrows its own cap by design, stays newest first.
   */
  sortOrder: ReaderSortOrder;
}

export interface ReaderActions {
  /** Choose which end of the reading list comes first. */
  setSortOrder: (order: ReaderSortOrder) => void;
  /**
   * Archive a post: optimistic `archived_at`, reconciled with the server row, rolled back (and
   * toasted) on failure. The only action here that can fail loudly — it removes the row from
   * the list the owner is looking at, so a failure has to be visible.
   */
  archive: (id: string) => Promise<ReaderPostListItem>;
  /**
   * Put an archived post back on the reading list: the same optimistic patch to `archived_at` as
   * {@link ReaderActions.archive}, in the other direction, rolled back and toasted on failure —
   * one row moving between two views of the same list, never a second copy of it.
   */
  unarchive: (id: string) => Promise<ReaderPostListItem>;
  /**
   * Read the archived scope once and fold it into the one post list, holding back every row this
   * tab wrote that the read left too early to know about — the same rule `refresh()` applies to
   * the active list, so an unarchive landing mid-read is not silently undone. Idempotent: the
   * archive is browsed rather than watched, so a second visit re-renders what is already held
   * instead of re-reading it, and a read already in the air is never doubled. A failure is
   * recorded rather than toasted, and releases the guard, so the view's own "Try again" (or the
   * next visit) re-reads.
   */
  loadArchive: () => void;
  /**
   * Stamp `opened_at` the instant the Original link is followed, by click or by `o`. Fire-and-forget: the owner is already on
   * their way to the post, so a failed write neither rolls back the stamp nor toasts — the next
   * `refresh()` corrects the row if the server never saw it.
   */
  markOpened: (id: string) => void;
  /**
   * Put a post back on the tick's worklist, keeping the summary it already has: optimistic
   * `pending` with the attempts reset, reconciled with the server row, rolled back and toasted
   * on failure. A refusal the route wrote for the owner to read (a swept body, a post that never
   * had one) is toasted in the route's own words — retrying cannot work, so a generic "try
   * again" would be a lie.
   */
  resummarize: (id: string) => Promise<ReaderPostListItem>;
  /**
   * Send a post to Instapaper, which also archives it — once a post is in Instapaper, that is where
   * it lives. Optimistic, exactly like {@link ReaderActions.archive}: `instapaper_sent_at` and
   * `archived_at` (kept as it was for a post already in the archive) are patched at once,
   * reconciled with the stamped row, and rolled back and toasted if Instapaper saved nothing. A
   * refusal the route wrote for the owner is toasted in its own words. Nothing retries on its
   * own: the owner is watching. A second send of the same post while one is in flight is the same
   * send — it returns the pending promise and makes no second request.
   */
  sendToInstapaper: (id: string) => Promise<ReaderPostListItem>;
  /**
   * Start a new research session for a post with no report — one the Routine refused to start,
   * or whose session never reported back. Optimistic: the row reads as researching at once
   * (state, the fire's time, its error cleared), then takes the row the route answers with whole.
   * That answer is not always a success — a fire the Routine refuses again comes back as the row
   * failed with the new reason, and is taken as the truth. Only a refusal or a fault rolls the
   * three fields back and toasts: the route's own sentence when it wrote one for the owner (still
   * running, not set up), the store's line otherwise. A second press while a retry is in flight
   * is the same retry — it returns the pending promise and makes no second request.
   */
  retryResearch: (id: string) => Promise<ReaderPostListItem>;
  /**
   * Send picked Novel-ideas and Evidence bullets into the wiki: one request, one commit, whatever
   * mix of the two sections it carries. Deliberately NOT optimistic — the send is a commit to
   * another system that takes a second or two and fails for reasons this store cannot reconcile
   * (a bad token, GitHub down), so the row keeps reading unsent until the server confirms, then
   * takes the server's row (with `wiki_sent_ideas` and `wiki_sent_evidence` extended) whole. A
   * failure toasts the route's own sentence when it wrote one, whatever the status, and rethrows
   * so the checklist can keep its ticks for a one-press retry.
   */
  sendPicksToWiki: (id: string, picks: ReaderPicks) => Promise<ReaderPostListItem>;
  /**
   * Save ticked Further reading links to Instapaper — into "To Reader" for the Reader, or to
   * Unread. Not optimistic, like the wiki send: the row takes the server's answer whole, with the
   * links that landed marked, and each link sent to the Reader joins the list as its own post,
   * waiting for its article. A partial send resolves (some links went) and toasts how many, with
   * what stopped the rest; the caller keeps the unsent ones ticked. A send that saved nothing
   * toasts the route's sentence and rethrows. One send per post at a time.
   */
  sendFurtherReading: (
    id: string,
    destination: FurtherReadingDestination,
    urls: readonly string[],
  ) => Promise<FurtherReadingSendResult>;
  /**
   * Re-read the health snapshot and replace it whole. Runs beside `refresh()` on the same
   * return-to-the-foreground signals: the surface is derived against a ticking clock, so a seed
   * frozen at first paint decays into a stall that has since ended — or hides one that started
   * while the tab was away. Silent on failure, like `refresh()`: this is recovery, not a user
   * action, and the stale reading it would have replaced beats a blanked one.
   */
  reconcileHealth: () => void;
  /**
   * Re-read the active list and replace it wholesale, EXCEPT for every write not completed
   * before the read was ISSUED — the read left the server before that write arrived, whether it
   * was still pending at that instant or had not even started, so its answer is stale for
   * exactly those rows and would put a just-archived post back on screen. Whether the write has
   * since answered is beside the point: what decides is which of the two left first. A kept row
   * is kept WHOLE, field for field — so a summary the Worker landed on one of those rows while
   * this tab's own write was in the air is discarded with the rest of the read's copy, and
   * arrives at the next refetch. A failed read changes nothing and says nothing — the stale list
   * it would have replaced is still better than a blanked one, and the next trigger tries again.
   */
  refresh: () => void;
}

type ReaderAction =
  | { type: 'posts'; action: SimpleAction<ReaderPostListItem> }
  /** `keep` names the ids whose LOCAL row wins: a row this tab wrote the read cannot know of. */
  | { type: 'replaceAll'; posts: ReaderPostListItem[]; keep: string[] }
  /** A freshly read snapshot, replacing the held one whole. */
  | { type: 'health'; snapshot: ReaderHealthSnapshot }
  /** The archive read has been issued, or came back with nothing to fold in. */
  | { type: 'archiveStatus'; status: 'loading' | 'failed' }
  /**
   * The archive read's answer, folded into the one post list. `keep` carries the same rule
   * `replaceAll` does: an id this tab wrote that the read left too early to know about keeps its
   * local row.
   */
  | { type: 'archiveRead'; posts: ReaderPostListItem[]; full: boolean; keep: string[] }
  /** A health reconcile attempt was just launched — see {@link ReaderState.healthReconcileStartedAt}. */
  | { type: 'healthReconcileAttempt'; startedAt: string }
  /** A wiki send for `id` has started (`inFlight: true`) or settled either way. */
  | { type: 'wikiSend'; id: string; inFlight: boolean }
  /** A Further reading send for `id` has started or settled either way. */
  | { type: 'furtherSend'; id: string; inFlight: boolean }
  /** The owner picked the reading list's order. */
  | { type: 'sortOrder'; order: ReaderSortOrder };

/** Pure reducer. The single row list delegates to the shared flat-list reducer. */
export function readerReducer(state: ReaderState, action: ReaderAction): ReaderState {
  switch (action.type) {
    case 'posts': {
      return { ...state, posts: simpleReducer(state.posts, action.action, 'reader post') };
    }
    case 'health': {
      // A fresh snapshot lands: nothing left to hold `healthReconcileStartedAt` for.
      return { ...state, health: action.snapshot, healthReconcileStartedAt: null };
    }
    case 'replaceAll': {
      const keep = new Set(action.keep);
      const named = new Set(action.posts.map((post) => post.id));
      const local = new Map(state.posts.map((post) => [post.id, post] as const));
      // Every server row, with this tab's own copy winning wherever the read is too old to speak
      // for it.
      const answered = action.posts.map((post) =>
        keep.has(post.id) ? (local.get(post.id) ?? post) : post,
      );
      // The read covers ONE scope, so a row it does not name is not necessarily gone. Two kinds
      // survive: an archived row (the active read cannot see it, whether it came from the archive
      // read or was archived here a moment ago), and a row this tab wrote that the read left
      // before — an unarchive still in flight, say. Anything else missing from the read really is
      // gone, archived on another tab, and is dropped.
      const unanswered = state.posts.filter(
        (post) => !named.has(post.id) && (isArchived(post) || keep.has(post.id)),
      );
      return { ...state, posts: [...answered, ...unanswered] };
    }
    case 'archiveStatus': {
      return { ...state, archiveStatus: action.status };
    }
    case 'archiveRead': {
      const keep = new Set(action.keep);
      const held = new Set(state.posts.map((post) => post.id));
      // A kept row this tab still holds wins over the answer, exactly as in `replaceAll`: the
      // archive read left the server before that write arrived, so folding its row in would put
      // a just-unarchived post back in the archive. A kept id the store no longer holds has no
      // local row to defend, so the server's stands.
      const fresh = action.posts.filter((post) => !(keep.has(post.id) && held.has(post.id)));
      return {
        ...state,
        posts: simpleReducer(state.posts, { type: 'upsert', items: fresh }, 'reader post'),
        archiveStatus: 'loaded',
        archiveFull: action.full,
      };
    }
    case 'healthReconcileAttempt': {
      return { ...state, healthReconcileStartedAt: action.startedAt };
    }
    case 'wikiSend': {
      const others = state.wikiSendsInFlight.filter((id) => id !== action.id);
      return { ...state, wikiSendsInFlight: action.inFlight ? [...others, action.id] : others };
    }
    case 'furtherSend': {
      const others = state.furtherSendsInFlight.filter((id) => id !== action.id);
      return { ...state, furtherSendsInFlight: action.inFlight ? [...others, action.id] : others };
    }
    case 'sortOrder': {
      return { ...state, sortOrder: action.order };
    }
    default: {
      return assertNever(action, 'reader action');
    }
  }
}

const { StateContext, ActionsContext, useStateValue, useActions } = createContextPair<
  ReaderState,
  ReaderActions
>('a ReaderProvider');

export function ReaderProvider({
  initialPosts,
  initialHealth,
  instapaperConfigured,
  children,
}: {
  initialPosts: ReaderPostListItem[];
  initialHealth: ReaderHealthSnapshot;
  /** Whether the server holds Instapaper credentials — `getInstapaperConfig() !== null`. */
  instapaperConfigured: boolean;
  children: React.ReactNode;
}) {
  const [state, dispatch] = React.useReducer(readerReducer, {
    posts: initialPosts,
    health: initialHealth,
    archiveStatus: 'idle',
    archiveFull: false,
    healthReconcileStartedAt: null,
    instapaperConfigured,
    wikiSendsInFlight: [],
    furtherSendsInFlight: [],
    sortOrder: DEFAULT_READER_SORT,
  });

  // Latest state, readable inside the stable action closures so they can capture pre-mutation
  // values for rollback without going stale. Synced via an effect, like the other stores.
  const stateRef = React.useRef(state);
  React.useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const { showToast } = useToastActions();
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  /**
   * Ids with a write in flight, as a REFCOUNT rather than a flag: two writes can overlap on one
   * row (an Open stamp and an archive), and a read's answer must stay held back until the LAST
   * of them settles, not the first.
   */
  const mutatingRef = React.useRef(new Map<string, number>());
  /**
   * One set per read currently in the air — the list refresh's and the archive's alike. Each is
   * seeded, at the instant its read is ISSUED, with whatever was pending right then, and every
   * write started afterwards is added to all of them. So each answer is held back for exactly
   * the writes IT left too early to know about, and a write that settles and reconciles while a
   * read is still out stays held back for that read (which `mutatingRef` alone would have
   * forgotten by the time the answer landed) without holding back the next one.
   */
  const openReadsRef = React.useRef(new Set<Set<string>>());

  /** Register a write: protected from every read already in the air, and from every later one. */
  const beginWrite = React.useCallback((id: string) => {
    const counts = mutatingRef.current;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const since of openReadsRef.current) since.add(id);
  }, []);

  /** The write has answered — one fewer reason to hold a read's row back. */
  const endWrite = React.useCallback((id: string) => {
    const counts = mutatingRef.current;
    const left = (counts.get(id) ?? 1) - 1;
    if (left > 0) counts.set(id, left);
    else counts.delete(id);
  }, []);

  /**
   * Issue a read: `keep()` names the ids whose local row wins over its answer, and `close()`
   * stops it collecting once it has answered (or failed).
   */
  const beginRead = React.useCallback((): { keep: () => string[]; close: () => void } => {
    const since = new Set(mutatingRef.current.keys());
    openReadsRef.current.add(since);
    return {
      keep: () => [...new Set([...mutatingRef.current.keys(), ...since])],
      close: () => {
        openReadsRef.current.delete(since);
      },
    };
  }, []);

  /**
   * The posts with a wiki send in the air, read synchronously by the action's guard — the
   * state's `wikiSendsInFlight` mirrors it for rendering, but lags a render behind a double press.
   */
  const wikiSendsRef = React.useRef(new Set<string>());

  /** The posts with a Further reading send in the air, read synchronously by its guard. */
  const furtherSendsRef = React.useRef(new Set<string>());

  /**
   * Re-read the active list and replace it wholesale. `refreshingRef` collapses concurrent
   * triggers (a focus and a visibilitychange landing together) into one request; a read while
   * the tab is hidden is skipped outright — there is no owner looking at the result.
   */
  const refreshingRef = React.useRef(false);
  const refresh = React.useCallback(() => {
    if (refreshingRef.current || document.hidden) return;
    refreshingRef.current = true;
    const read = beginRead();
    void api
      .fetchReaderPosts({ scope: 'active' })
      .then((posts) => {
        dispatch({ type: 'replaceAll', posts, keep: read.keep() });
      })
      .catch(() => {
        // Deliberately silent — see the doc comment above.
      })
      .finally(() => {
        read.close();
        refreshingRef.current = false;
      });
  }, [beginRead]);

  /**
   * Re-read the health snapshot. Its own in-flight guard rather than `refreshingRef`'s, so a
   * slow list read cannot swallow the health read that should have gone out with it.
   */
  const reconcilingRef = React.useRef(false);
  const reconcileHealth = React.useCallback(() => {
    if (reconcilingRef.current || document.hidden) return;
    reconcilingRef.current = true;
    dispatch({ type: 'healthReconcileAttempt', startedAt: new Date().toISOString() });
    void api
      .fetchReaderHealth()
      .then((snapshot) => {
        // Replaced whole, never merged: the route refuses to answer with half a snapshot, so
        // what comes back describes one instant and merging would invent one that never was.
        dispatch({ type: 'health', snapshot });
      })
      .catch(() => {
        // Deliberately silent — see the doc comment above.
      })
      .finally(() => {
        reconcilingRef.current = false;
      });
  }, []);

  /**
   * The archive's own read, at most once per mount of the provider. One ref does both jobs: it
   * guards a second call while the first is in the air, and — once the read has landed — keeps
   * the archive from being re-read every time the segment is revisited. A failure releases it, so
   * the next visit can try again.
   */
  const archiveReadRef = React.useRef(false);
  const loadArchive = React.useCallback(() => {
    if (archiveReadRef.current) return;
    archiveReadRef.current = true;
    dispatch({ type: 'archiveStatus', status: 'loading' });
    const read = beginRead();
    void api
      .fetchReaderPosts({ scope: 'archived', limit: ARCHIVE_READ_LIMIT })
      .then((posts) => {
        // Upserted into the ONE post list rather than kept beside it: a post archived in this
        // session and then named by this read is one row, so unarchiving it cannot leave a stale
        // second copy behind in the archive.
        dispatch({
          type: 'archiveRead',
          posts,
          full: posts.length === ARCHIVE_READ_LIMIT,
          keep: read.keep(),
        });
      })
      .catch(() => {
        // Released, so the view's "Try again" is a real retry rather than a no-op.
        archiveReadRef.current = false;
        dispatch({ type: 'archiveStatus', status: 'failed' });
      })
      .finally(() => {
        read.close();
      });
  }, [beginRead]);

  // The tab returning to the foreground is the one signal this story wires — no realtime
  // channel exists yet to also catch a rejoin (see the module doc comment). Both surfaces are
  // re-read on it: the list and the health reading decay in the same gap, for the same reason.
  React.useEffect(() => {
    const onReturn = () => {
      if (document.hidden) return;
      refresh();
      reconcileHealth();
    };

    document.addEventListener('visibilitychange', onReturn);
    globalThis.addEventListener('focus', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      globalThis.removeEventListener('focus', onReturn);
    };
  }, [refresh, reconcileHealth]);

  /**
   * Both directions of the archive verb, which differ only in which instant `archived_at` takes
   * and which sentence a failure says. Optimistic, reconciled with the server row, rolled back
   * and toasted if the write never lands — the row leaves the view the owner is looking at, so a
   * failure has to be visible in a way the fire-and-forget writes here don't need.
   */
  const setArchived = React.useCallback(
    async (id: string, archived: boolean): Promise<ReaderPostListItem> => {
      const current = stateRef.current.posts.find((post) => post.id === id);
      const patch: Partial<ReaderPostListItem> = {
        archived_at: archived ? new Date().toISOString() : null,
      };
      // Selective-field capture: only the key this write touches, so a rollback can't clobber
      // a field `refresh()` moved meanwhile.
      const captured = current === undefined ? {} : capturedFields(current, patch);
      beginWrite(id);
      try {
        return await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch } });
          },
          apiCall: () => api.patchReaderPost(id, { archived }),
          reconcile: (saved) => {
            dispatch({ type: 'posts', action: { type: 'replace', id, item: saved } });
          },
          rollback: () => {
            dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch: captured } });
          },
          onError: () => {
            showToastRef.current(
              archived ? "Couldn't archive that post" : "Couldn't unarchive that post",
            );
          },
        });
      } finally {
        endWrite(id);
      }
    },
    [beginWrite, endWrite],
  );

  /**
   * One send per post at a time: the pending promise, by id, so a second press (the button and
   * the `i` key landing together, or a double click in the archive where the row does not leave)
   * rides the first rather than sending twice.
   */
  const sendingRef = React.useRef(new Map<string, Promise<ReaderPostListItem>>());

  const sendToInstapaper = React.useCallback(
    (id: string): Promise<ReaderPostListItem> => {
      const inFlight = sendingRef.current.get(id);
      if (inFlight !== undefined) return inFlight;

      const current = stateRef.current.posts.find((post) => post.id === id);
      const now = new Date().toISOString();
      const patch: Partial<ReaderPostListItem> = {
        instapaper_sent_at: now,
        // Sent from the archive, the post keeps the date it was put away — the same rule the
        // route's write follows, so the reconcile moves nothing the owner can see.
        archived_at: current?.archived_at ?? now,
      };
      const captured = current === undefined ? {} : capturedFields(current, patch);
      // A write like any other: a focus refetch already in the air would otherwise answer with the
      // row still active and put a sent post back on the reading list.
      beginWrite(id);
      const sending = (async () => {
        try {
          return await runOptimisticMutation({
            optimistic: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch } });
            },
            apiCall: () => api.sendReaderPostToInstapaper(id),
            reconcile: (saved) => {
              dispatch({ type: 'posts', action: { type: 'replace', id, item: saved } });
            },
            rollback: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch: captured } });
            },
            onError: (error) => {
              showToastRef.current(sendRefusal(error) ?? "Couldn't send that post to Instapaper");
            },
          });
        } finally {
          endWrite(id);
          sendingRef.current.delete(id);
        }
      })();
      sendingRef.current.set(id, sending);
      return sending;
    },
    [beginWrite, endWrite],
  );

  /** One retry per post at a time, by the same rule as {@link sendingRef}. */
  const retryingRef = React.useRef(new Map<string, Promise<ReaderPostListItem>>());

  const retryResearch = React.useCallback(
    (id: string): Promise<ReaderPostListItem> => {
      const inFlight = retryingRef.current.get(id);
      if (inFlight !== undefined) return inFlight;

      const current = stateRef.current.posts.find((post) => post.id === id);
      const patch: Partial<ReaderPostListItem> = {
        research_state: 'researching',
        research_fired_at: new Date().toISOString(),
        research_error: null,
      };
      // Only the keys this write touches, so a rollback can't clobber a field another write moved.
      const captured = current === undefined ? {} : capturedFields(current, patch);
      // Registered as a write in flight: a focus refetch already in the air would otherwise answer
      // with the row still failed and put the old reading back on screen.
      beginWrite(id);
      const retrying = (async () => {
        try {
          return await runOptimisticMutation({
            optimistic: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch } });
            },
            apiCall: () => api.retryResearch(id),
            reconcile: (saved) => {
              dispatch({ type: 'posts', action: { type: 'replace', id, item: saved } });
            },
            rollback: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch: captured } });
            },
            onError: (error) => {
              showToastRef.current(retryResearchRefusal(error) ?? "Couldn't retry that research");
            },
          });
        } finally {
          endWrite(id);
          retryingRef.current.delete(id);
        }
      })();
      retryingRef.current.set(id, retrying);
      return retrying;
    },
    [beginWrite, endWrite],
  );

  const actions = React.useMemo<ReaderActions>(
    () => ({
      archive(id) {
        return setArchived(id, true);
      },
      unarchive(id) {
        return setArchived(id, false);
      },
      loadArchive,
      async resummarize(id) {
        const current = stateRef.current.posts.find((post) => post.id === id);
        const patch: Partial<ReaderPostListItem> = {
          summary_state: 'pending',
          summarize_attempts: 0,
          last_error: null,
        };
        // Only the keys this write touches — the headline, gist and overview stay put, so the
        // row shows its previous summary under the pending marker instead of blanking.
        const captured = current === undefined ? {} : capturedFields(current, patch);
        // Registered as a write in flight: without it a focus refetch already in the air would
        // hand back the row's old `done` state and undo the queueing.
        beginWrite(id);
        try {
          return await runOptimisticMutation({
            optimistic: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch } });
            },
            apiCall: () => api.patchReaderPost(id, { resummarize: true }),
            reconcile: (saved) => {
              dispatch({ type: 'posts', action: { type: 'replace', id, item: saved } });
            },
            rollback: () => {
              dispatch({ type: 'posts', action: { type: 'patch', ids: [id], patch: captured } });
            },
            onError: (error) => {
              showToastRef.current(refusal(error) ?? "Couldn't queue that summary");
            },
          });
        } finally {
          endWrite(id);
        }
      },
      async sendPicksToWiki(id, picks) {
        // One send per post at a time: a second would commit the same bullets into a second
        // folder. Refused before anything leaves the browser, and silently — nothing failed.
        if (wikiSendsRef.current.has(id)) {
          throw new Error(`A wiki send for post ${id} is already in flight`);
        }
        wikiSendsRef.current.add(id);
        dispatch({ type: 'wikiSend', id, inFlight: true });
        // Registered as a write in flight, so a focus refetch that left before the send landed
        // cannot hand back the row with its bullets still unsent.
        beginWrite(id);
        try {
          const saved = await api.sendReaderPicksToWiki(id, {
            ideas: [...picks.ideas],
            evidence: [...picks.evidence],
          });
          dispatch({ type: 'posts', action: { type: 'replace', id, item: saved } });
          return saved;
        } catch (error) {
          showToastRef.current(wikiSendFailure(error));
          throw error;
        } finally {
          endWrite(id);
          wikiSendsRef.current.delete(id);
          dispatch({ type: 'wikiSend', id, inFlight: false });
        }
      },
      async sendFurtherReading(id, destination, urls) {
        // One send per post at a time: a second would save the same links twice.
        if (furtherSendsRef.current.has(id)) {
          throw new Error(`A Further reading send for post ${id} is already in flight`);
        }
        furtherSendsRef.current.add(id);
        dispatch({ type: 'furtherSend', id, inFlight: true });
        // A write in flight, so a focus refetch that left before the send landed cannot hand back
        // the row with its links still unmarked.
        beginWrite(id);
        try {
          const result = await api.sendFurtherReading(id, { destination, urls: [...urls] });
          // Rows this tab never held: a read already in the air left before they were written, and
          // would drop them. Registering each as a write holds them back from exactly those reads.
          for (const article of result.articles) {
            beginWrite(article.id);
            endWrite(article.id);
          }
          dispatch({ type: 'posts', action: { type: 'upsert', items: result.articles } });
          dispatch({ type: 'posts', action: { type: 'replace', id, item: result.post } });
          if (result.unsent.length > 0) {
            showToastRef.current(partialSendToast(destination, result));
          }
          return result;
        } catch (error) {
          showToastRef.current(furtherSendFailure(error));
          throw error;
        } finally {
          endWrite(id);
          furtherSendsRef.current.delete(id);
          dispatch({ type: 'furtherSend', id, inFlight: false });
        }
      },
      markOpened(id) {
        dispatch({
          type: 'posts',
          action: { type: 'patch', ids: [id], patch: { opened_at: new Date().toISOString() } },
        });
        // A write like any other, fire-and-forget or not: a read issued before it reached the
        // server answers with an unstamped row, and taking that answer would rub the stamp out.
        beginWrite(id);
        void api
          .patchReaderPost(id, { opened: true })
          .then(
            (saved) => {
              // Only the column this write owns. The answer describes the row as it was when the
              // PATCH was served, so taking it whole would undo an archive sent a moment later.
              dispatch({
                type: 'posts',
                action: { type: 'patch', ids: [id], patch: { opened_at: saved.opened_at } },
              });
            },
            () => {
              // Deliberately silent — see the doc comment above.
            },
          )
          .finally(() => {
            endWrite(id);
          });
      },
      setSortOrder(order) {
        dispatch({ type: 'sortOrder', order });
      },
      sendToInstapaper,
      retryResearch,
      refresh,
      reconcileHealth,
    }),
    [
      refresh,
      reconcileHealth,
      loadArchive,
      setArchived,
      sendToInstapaper,
      retryResearch,
      beginWrite,
      endWrite,
    ],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** The reading list: every unarchived post, in the owner's chosen order (newest first at rest). */
export function useReaderPosts(): ReaderPostListItem[] {
  const { posts, sortOrder } = useStateValue('useReaderPosts');
  return React.useMemo(() => sortPosts(posts.filter(isActive), sortOrder), [posts, sortOrder]);
}

/** Which order the reading list is in. */
export function useReaderSort(): ReaderSortOrder {
  return useStateValue('useReaderSort').sortOrder;
}

/** The archive: every post the owner has put away, newest arrival first. */
export function useArchivedPosts(): ReaderPostListItem[] {
  const { posts } = useStateValue('useArchivedPosts');
  return React.useMemo(() => byReceivedDescending(posts.filter(isArchived)), [posts]);
}

/**
 * Where the archive's own read has got to: how far it is (so an empty archive is a fact rather
 * than a list that has not arrived yet, and a failed read can be said out loud and offered
 * again) and whether it came back at its ceiling (so the view can say it is showing a slice of a
 * longer history).
 */
export function useArchiveStatus(): { status: ReaderArchiveStatus; full: boolean } {
  const { archiveStatus, archiveFull } = useStateValue('useArchiveStatus');
  return React.useMemo(
    () => ({ status: archiveStatus, full: archiveFull }),
    [archiveStatus, archiveFull],
  );
}

/** How many posts are unarchived, whatever their summary state — the heading and nav badge. */
export function useActiveCount(): number {
  const { posts } = useStateValue('useActiveCount');
  return React.useMemo(() => posts.filter(isActive).length, [posts]);
}

/**
 * What the health surface reads: the tick's row (absent until it has ever run) and the Gmail
 * account the mail arrives on. Held rather than derived, because a surface that says "the
 * summariser is fine" has to be able to say when it last checked.
 */
export function useReaderHealth(): ReaderHealthSnapshot {
  return useStateValue('useReaderHealth').health;
}

/**
 * When the health snapshot's most recently STARTED reconcile attempt began, successful or not —
 * `null` between attempts. See {@link ReaderState.healthReconcileStartedAt}.
 */
export function useReaderHealthReconcileStartedAt(): string | null {
  return useStateValue('useReaderHealthReconcileStartedAt').healthReconcileStartedAt;
}

/**
 * Whether this deployment can send to Instapaper — the Send verb is drawn disabled, with a title
 * saying why, when it cannot.
 */
export function useInstapaperConfigured(): boolean {
  return useStateValue('useInstapaperConfigured').instapaperConfigured;
}

/** Whether a wiki send for this post is in the air — every send control waits on it. */
export function useWikiSendInFlight(postId: string): boolean {
  const { wikiSendsInFlight } = useStateValue('useWikiSendInFlight');
  return wikiSendsInFlight.includes(postId);
}

/** Whether a Further reading send for this post is in the air — the section's controls wait on it. */
export function useFurtherReadingSendInFlight(postId: string): boolean {
  const { furtherSendsInFlight } = useStateValue('useFurtherReadingSendInFlight');
  return furtherSendsInFlight.includes(postId);
}

/** The Reader mutation actions. Throws outside a ReaderProvider. */
export function useReaderActions(): ReaderActions {
  return useActions('useReaderActions');
}
