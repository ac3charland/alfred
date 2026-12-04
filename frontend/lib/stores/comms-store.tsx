'use client';

import * as React from 'react';

import * as api from '@/lib/api-client';
import type { ChangeTierInput, ClearMessageInput, PurgeInput } from '@/lib/api-client';
import {
  COMMS_POLL_MS,
  SHELF_LIMIT_MAX,
  SHELF_PAGE_SIZE,
  type ThreadsByTier,
  WATCH_LIMIT_MAX,
  groupThreadsByTier,
  isReclassifyPending,
  queueCount,
  rerunOutcomeMessage,
  shelved,
} from '@/lib/comms';
import { assertNever } from '@/lib/stores/assert-never';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { type SimpleAction, capturedFields, simpleReducer } from '@/lib/stores/reducer-actions';
import { useToastActions } from '@/lib/stores/toast-store';
import type {
  CommAccount,
  CommClassifierHealth,
  CommMessage,
  CommTier,
  CommVerdict,
  CommsSeed,
  Item,
} from '@/lib/types';

/**
 * Comms store — the optimistic client cache of the mirrored messages, the accounts that carry
 * them, and the classifier's own health.
 *
 * Two writers reach these tables and neither is this browser: the ingestion Worker writes
 * messages and account health, and the classifier sweep writes verdicts and tiers. Every source
 * is minutes-granular (the Gmail poll every 3 minutes, the classifier sweep every 2, the Mac
 * daemon roughly once a minute), so rather than a Realtime subscription this store POLLS the
 * snapshot on a timer — see {@link CommsProvider} and `lib/comms/live.ts`.
 */

export interface CommsState {
  accounts: CommAccount[];
  /**
   * Everything above FYI inside the retention window (the queue, and the rows not judged yet), in
   * full, plus the shelf pages loaded so far. The queue and the shelf derive from it.
   */
  messages: CommMessage[];
  /** The current verdict behind each judged message, keyed by verdict id. */
  verdictsById: Record<string, CommVerdict>;
  /** The classifier's singleton health row; absent until the sweep has ever run. */
  health: CommClassifierHealth | undefined;
  /** Every row on the shelf — `messages` holds only the pages loaded so far. */
  shelfCount: number;
  /** Shelf-eligible newsletters the Reader claimed; counted, never held. */
  readerClaimedCount: number;
  /** The newest verdict across the whole window, as of the last snapshot. */
  lastClassifiedAt: string | null;
  /** Whether any read has landed — `false` only while the shell's failed read has no successor. */
  loaded: boolean;
  /**
   * The client clock's own time when the last successful read STARTED — the server reports no
   * read time of its own for this to compare against. `null` only while `loaded` is false.
   * `lib/comms/live.ts`'s `isCommsLive` is what turns this into "is the view live right now"; the
   * store itself tracks no such flag.
   */
  lastReadAt: string | null;
  /**
   * The client clock's time the most recently STARTED reconcile attempt began, successful or
   * not. Cleared back to `null` the moment a fresh snapshot lands — nothing left to hold for —
   * but left standing after a failed attempt, so a retry still gets a short grace period. Read by
   * `lib/comms/health.ts`'s `heldNow`, which is what stops a returning tab's account dots from
   * flashing offline for the fraction of a second the read itself takes — see ALF-252.
   */
  lastReconcileAttemptAt: string | null;
}

export interface CommsActions {
  /**
   * Apply a message change in this tab only, with no server write — the seam for a change that
   * exists purely to move a row out of view ahead of the server confirming it.
   */
  patchMessageLocally: (id: string, patch: Partial<CommMessage>) => void;
  /**
   * The optimistic write every row verb shares, so each verb is a one-liner over it: patch the
   * row now, call the API, reconcile with the row the server returns — or restore the fields
   * that were captured, toast, and re-throw.
   *
   * The rollback is SELECTIVE (only the fields the patch names), so a stale failure can't
   * clobber an unrelated change that landed on the row meanwhile — the same strategy the code
   * store's field edits use.
   */
  writeMessage: (
    id: string,
    patch: Partial<CommMessage>,
    apiCall: () => Promise<CommMessage>,
    errorMessage: string,
  ) => Promise<CommMessage>;
  /**
   * The manual exit from the queue, in its two halves — which are two verbs precisely because
   * only one of them is a correction. `nothing_to_answer` says the row should never have been
   * queued and re-tiers it to the shelf as it clears; `not_replying` says the verdict was right
   * and the owner is declining, and teaches nothing.
   */
  clearMessage: (id: string, exit: ClearMessageInput['exit']) => Promise<CommMessage>;
  /**
   * Move a row between tiers. Always a correction — including the promotion out of `fyi`, which
   * is the only way back from a message the classifier wrongly shelved, and which re-opens the
   * row by clearing whatever exit it left by.
   */
  changeTier: (id: string, tier: ChangeTierInput['tier']) => Promise<CommMessage>;
  /**
   * Spin the obligation into an Inbox item, which clears the comms row at that moment — the
   * third exit. Returns both rows; the Inbox item is the durable tracker from here.
   */
  makeInboxItem: (id: string) => Promise<{ message: CommMessage; item: Item }>;
  /**
   * The thread verbs: the same three exits as the row verbs, over every message the view drew in
   * a thread (`ids`) through its lead. One optimistic patch over all of them, one request, one
   * toast on failure — and a failure rolls every id back, so the thread reappears whole.
   */
  clearThread: (ids: string[], leadId: string) => Promise<CommMessage[]>;
  /** One correction (the lead's) server-side; every drawn message moves to `tier`. */
  changeThreadTier: (
    ids: string[],
    leadId: string,
    tier: ChangeTierInput['tier'],
  ) => Promise<CommMessage[]>;
  /** One Inbox item from the lead; every drawn message clears to it. */
  makeThreadInboxItem: (
    ids: string[],
    leadId: string,
  ) => Promise<{ messages: CommMessage[]; item: Item }>;
  /**
   * Ask for one row to be judged again. Nothing is ever re-judged without being asked.
   *
   * `senderName` is how the row reads (`senderLabel`), kept so the toast that says how the re-run
   * ended can name it: the answer arrives minutes later, when two re-runs may end on the same poll
   * and only the sender tells them apart. It is passed in because the roster lives in the
   * settings store, which this one cannot see.
   */
  requestReclassify: (id: string, senderName: string) => Promise<CommMessage>;
  /**
   * The deliberate "I want this gone" — one message, one account, or everything before a date.
   * Destructive and irreversible, so it is NOT optimistic: the rows leave the client only once
   * the server says they left the database, and a re-read follows to pick up whatever an
   * account or date-range purge matched that this tab has no id list for.
   */
  purge: (input: PurgeInput) => Promise<{ purged: number }>;
  /** Load the next page of the shelf — the same re-read as recovery, asked for more rows. */
  showMoreShelf: () => void;
  /**
   * Re-read the whole snapshot immediately — the same reconcile the poll and tab-return
   * listeners already trigger (see the module doc comment), now also fired by `CommsView` on
   * every navigation within the module (ALF-246, mirroring the Code module's `refreshStatuses`,
   * ALF-69), so a screen the owner lands on is never stale until the next poll tick. No-ops
   * while the tab is hidden and coalesces with a read already in flight, like every other
   * trigger.
   */
  reconcile: () => void;
}

type CommsAction =
  | { type: 'messages'; action: SimpleAction<CommMessage> }
  /**
   * Replace the view with a server snapshot — except the rows in `keep`, which have a write in
   * flight: the snapshot may predate it, and the write reconciles them itself when it lands.
   */
  | { type: 'snapshot'; seed: CommsSeed; keep: ReadonlySet<string> }
  /** A read that started at `startedAt` landed successfully. */
  | { type: 'read'; startedAt: string }
  /** A reconcile attempt was just launched — see {@link CommsState.lastReconcileAttemptAt}. */
  | { type: 'reconcileAttempt'; startedAt: string };

/** The store's state for a seed, before any change arrives — nothing loaded if its read failed. */
export function stateFromSeed(seed: CommsSeed, failed = false): CommsState {
  return {
    accounts: seed.accounts,
    messages: seed.messages,
    verdictsById: Object.fromEntries(seed.verdicts.map((verdict) => [verdict.id, verdict])),
    health: seed.health,
    shelfCount: seed.shelfCount,
    readerClaimedCount: seed.readerClaimedCount,
    lastClassifiedAt: seed.lastClassifiedAt,
    loaded: !failed,
    // The client's own clock — the window this dates is measured against the client's later
    // reads, so it has to share their clock rather than the server's.
    lastReadAt: failed ? null : new Date().toISOString(),
    lastReconcileAttemptAt: null,
  };
}

/** {@link CommsAction}'s snapshot move: the seed wins, but a row with a write in flight holds. */
function applySnapshot(state: CommsState, seed: CommsSeed, keep: ReadonlySet<string>): CommsState {
  // Loadedness and the read clock are this tab's own bookkeeping, not something a server read
  // carries — only the `read` action that follows a snapshot moves them.
  const next = { ...stateFromSeed(seed), loaded: state.loaded, lastReadAt: state.lastReadAt };
  const held = state.messages.filter((message) => keep.has(message.id));
  if (held.length === 0) return next;
  const heldIds = new Set(held.map((message) => message.id));
  const verdictsById = { ...next.verdictsById };
  for (const message of held) {
    const verdict =
      message.verdict_id === null ? undefined : state.verdictsById[message.verdict_id];
    if (verdict !== undefined) verdictsById[verdict.id] = verdict;
  }
  return {
    ...next,
    messages: [...next.messages.filter((message) => !heldIds.has(message.id)), ...held],
    verdictsById,
  };
}

/**
 * Pure reducer. The message list delegates to the shared flat-list reducer, so the race rule
 * (a patch for an id the store no longer holds is a no-op) holds here for free.
 */
export function commsReducer(state: CommsState, action: CommsAction): CommsState {
  switch (action.type) {
    case 'messages': {
      return { ...state, messages: simpleReducer(state.messages, action.action, 'comms message') };
    }
    case 'snapshot': {
      return applySnapshot(state, action.seed, action.keep);
    }
    case 'read': {
      return { ...state, loaded: true, lastReadAt: action.startedAt };
    }
    case 'reconcileAttempt': {
      return { ...state, lastReconcileAttemptAt: action.startedAt };
    }
    default: {
      return assertNever(action, 'comms action');
    }
  }
}

/** A re-run this tab asked for and has not yet been told the end of. */
interface TrackedRerun {
  /** The tier the row was on when asked, which the outcome is compared against. */
  tier: CommTier | null;
  /**
   * When the request was made: this tab's clock until the server acknowledges it, then the
   * server's own stamp — the failure is dated by the Worker, and a tab whose clock ran ahead
   * would otherwise date a genuine failure before its own request.
   */
  requestedAt: string;
  senderName: string;
  /**
   * Whether the server has the request. Until it does, a read can only find the row as it was —
   * with no request on it, which reads exactly like one that has been answered.
   */
  acknowledged: boolean;
}

const { StateContext, ActionsContext, useStateValue, useActions } = createContextPair<
  CommsState,
  CommsActions
>('a CommsProvider');

export function CommsProvider({
  initialSeed,
  initialFailed = false,
  children,
}: {
  initialSeed: CommsSeed;
  /** The shell's read failed, so the seed is empty and nothing has loaded until a read lands. */
  initialFailed?: boolean;
  children: React.ReactNode;
}) {
  const [state, dispatch] = React.useReducer(commsReducer, initialSeed, (seed) =>
    stateFromSeed(seed, initialFailed),
  );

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
   * The view has to be a true reflection of the server however the tab got here (ALF-258): it
   * polls the whole view ({@link api.fetchCommsSnapshot}) and replaces what it holds, rather than
   * trusting a push it might have missed.
   *
   * Two things keep a re-read from being wrong itself:
   * - a change dispatched locally WHILE it is in flight is recorded and replayed over the
   *   snapshot, which may predate it (a written-but-not-yet-reconciled optimistic patch);
   * - a row with a write in flight keeps its optimistic value (see the `snapshot` action) — and
   *   a trigger that lands mid-read runs one more read after it, rather than being dropped.
   *
   * A hidden tab doesn't re-read — coming back to the front does. Whether the view is LIVE is
   * derived from `lastReadAt`'s age, not tracked here at all — see `lib/comms/live.ts`.
   */
  const recordingRef = React.useRef<CommsAction[] | null>(null);
  const apply = React.useCallback((action: CommsAction) => {
    dispatch(action);
    recordingRef.current?.push(action);
  }, []);

  const writesInFlightRef = React.useRef(new Map<string, number>());
  // A ref rather than state: nothing renders from it. The pending state on a row is DERIVED from
  // the row's own request stamp (`isReclassifyPending`), so this holds only what the toast needs.
  const rerunsRef = React.useRef(new Map<string, TrackedRerun>());
  const shelfLimitRef = React.useRef(SHELF_PAGE_SIZE);
  const syncRef = React.useRef({ running: false, again: false });

  /**
   * Say how each re-run in `watch` ended, once the request has cleared off its row. The snapshot's
   * `watched` rows are the only place to look: a demotion or a refusal files the row on the shelf,
   * which is paged, so an older row can leave every page this tab holds.
   */
  const resolveReruns = React.useCallback((watch: string[], watched: CommMessage[]) => {
    const reruns = rerunsRef.current;
    for (const id of watch) {
      const rerun = reruns.get(id);
      if (rerun === undefined) continue;
      const row = watched.find((message) => message.id === id);
      if (row === undefined) {
        // Purged, or deleted by the retention sweep: there is nothing left to say it about.
        reruns.delete(id);
        continue;
      }
      if (isReclassifyPending(row)) continue;
      reruns.delete(id);
      showToastRef.current(
        rerunOutcomeMessage(
          { tier: rerun.tier, requestedAt: rerun.requestedAt },
          row,
          rerun.senderName,
        ),
      );
    }
  }, []);

  const reconcile = React.useCallback(() => {
    const sync = syncRef.current;
    if (document.hidden) return;
    if (sync.running) {
      sync.again = true;
      return;
    }
    sync.running = true;
    void (async () => {
      do {
        sync.again = false;
        recordingRef.current = [];
        const keep = new Set(writesInFlightRef.current.keys());
        // What the read can vouch for is decided as it starts, on this tab's clock.
        const startedAt = new Date().toISOString();
        dispatch({ type: 'reconcileAttempt', startedAt });
        // The re-runs it is asked to find, decided as it starts for the same reason: only the
        // ones the server already had, oldest first, up to what one read may carry.
        const watch = [...rerunsRef.current]
          .filter(([, rerun]) => rerun.acknowledged)
          .map(([id]) => id)
          .slice(0, WATCH_LIMIT_MAX);
        try {
          const seed = await api.fetchCommsSnapshot(shelfLimitRef.current, watch);
          for (const id of writesInFlightRef.current.keys()) keep.add(id);
          dispatch({ type: 'snapshot', seed, keep });
          for (const action of recordingRef.current) dispatch(action);
          dispatch({ type: 'read', startedAt });
          // After the snapshot lands, so a row that moved sections does so as the toast says why.
          resolveReruns(watch, seed.watched);
        } catch {
          // Nothing to toast or record — there is nothing for the owner to do. The header's
          // "Not live" line is driven by `lastReadAt`'s own age, so a failed read simply lets
          // that age grow until the next poll or trigger tries again.
        }
        recordingRef.current = null;
        // Read through the ref: a trigger may have set it while the read was awaited.
      } while (syncRef.current.again && !document.hidden);
      sync.running = false;
    })();
  }, [resolveReruns]);

  // A shell whose read failed doesn't wait for the next poll.
  React.useEffect(() => {
    if (initialFailed) reconcile();
  }, [initialFailed, reconcile]);

  // The poll, for the provider's whole lifetime. `reconcile` itself no-ops while the tab is
  // hidden, so this is inert in the background rather than needing to be paused and resumed.
  React.useEffect(() => {
    const id = setInterval(reconcile, COMMS_POLL_MS);
    return () => {
      clearInterval(id);
    };
  }, [reconcile]);

  // The ways a tab learns it may have missed something sooner than the next poll: coming back to
  // the front, being restored from the back/forward cache, and coming back online. A window that
  // merely lost focus stayed visible and missed nothing.
  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) reconcile();
    };

    document.addEventListener('visibilitychange', reconcile);
    globalThis.addEventListener('pageshow', onPageShow);
    globalThis.addEventListener('online', reconcile);
    return () => {
      document.removeEventListener('visibilitychange', reconcile);
      globalThis.removeEventListener('pageshow', onPageShow);
      globalThis.removeEventListener('online', reconcile);
    };
  }, [reconcile]);

  const actions = React.useMemo<CommsActions>(() => {
    /**
     * The one optimistic write every row and thread verb runs through, generic over what the
     * endpoint hands back: most return the message itself, a thread verb the rows it wrote, and
     * making an Inbox item returns the item beside them — all reconcile from server-canonical rows.
     */
    async function writeAndReconcile<R>(
      ids: string[],
      patch: Partial<CommMessage>,
      apiCall: () => Promise<R>,
      toMessages: (result: R) => CommMessage[],
      errorMessage: string,
    ): Promise<R> {
      // Selective-field capture, per row: only the keys this write touches, so a rollback restores
      // exactly what it changed and can't clobber a change a re-read brought in on another field.
      const captured = new Map<string, Partial<CommMessage>>();
      for (const id of ids) {
        const current = stateRef.current.messages.find((message) => message.id === id);
        captured.set(id, current === undefined ? {} : capturedFields(current, patch));
      }
      // Held while in flight, so a re-read landing meanwhile doesn't revert the optimistic rows.
      const inFlight = writesInFlightRef.current;
      for (const id of ids) inFlight.set(id, (inFlight.get(id) ?? 0) + 1);
      const release = () => {
        for (const id of ids) {
          const left = (inFlight.get(id) ?? 1) - 1;
          if (left === 0) inFlight.delete(id);
          else inFlight.set(id, left);
        }
      };
      try {
        const result = await runOptimisticMutation({
          optimistic: () => {
            apply({ type: 'messages', action: { type: 'patch', ids, patch } });
          },
          apiCall,
          reconcile: (saved) => {
            for (const message of toMessages(saved)) {
              apply({
                type: 'messages',
                action: { type: 'patch', ids: [message.id], patch: message },
              });
            }
          },
          rollback: () => {
            for (const [id, fields] of captured) {
              apply({ type: 'messages', action: { type: 'patch', ids: [id], patch: fields } });
            }
          },
          onError: () => {
            showToastRef.current(errorMessage);
          },
        });
        release();
        return result;
      } catch (error) {
        release();
        // The rollback restores what the rows were before the write, but a read that landed
        // meanwhile held them back — so whatever the server changed on them is still missing.
        reconcile();
        throw error;
      }
    }

    /** The row leaves the queue the instant the verb is pressed; the clock is the server's. */
    const only = (message: CommMessage): CommMessage[] => [message];
    const written = (result: { messages: CommMessage[] }): CommMessage[] => result.messages;

    return {
      patchMessageLocally(id, patch) {
        apply({ type: 'messages', action: { type: 'patch', ids: [id], patch } });
      },
      async writeMessage(id, patch, apiCall, errorMessage) {
        return writeAndReconcile([id], patch, apiCall, only, errorMessage);
      },
      async clearMessage(id, exit) {
        const patch: Partial<CommMessage> = {
          cleared_at: new Date().toISOString(),
          cleared_by: exit,
        };
        // "Nothing to answer" is also a re-judgment: the owner has just said this belongs on
        // the shelf, so the row shows the tier they chose rather than the one they rejected.
        if (exit === 'nothing_to_answer') {
          patch.tier = 'fyi';
          patch.judged_by = 'owner';
        }
        return writeAndReconcile(
          [id],
          patch,
          () => api.clearCommMessage(id, exit),
          only,
          "Couldn't clear that message",
        );
      },
      async changeTier(id, tier) {
        const patch: Partial<CommMessage> = { tier, judged_by: 'owner' };
        // A promotion out of the shelf is also a re-opening — otherwise the correction lands
        // and the row stays exactly as invisible as it was.
        if (tier !== 'fyi') {
          patch.cleared_at = null;
          patch.cleared_by = null;
        }
        return writeAndReconcile(
          [id],
          patch,
          () => api.changeCommTier(id, tier),
          only,
          "Couldn't change that tier",
        );
      },
      async makeInboxItem(id) {
        const result = await writeAndReconcile(
          [id],
          { cleared_at: new Date().toISOString(), cleared_by: 'inbox_item' },
          () => api.makeInboxItemFromMessage(id),
          (saved) => [saved.message],
          "Couldn't add that to the Inbox",
        );
        // Said out loud because the obligation moved MODULES: the row is gone from Comms and
        // the only thing still tracking it is an item the owner is not currently looking at.
        showToastRef.current('Added to Inbox');
        return result;
      },
      async clearThread(ids, leadId) {
        const result = await writeAndReconcile(
          ids,
          { cleared_at: new Date().toISOString(), cleared_by: 'not_replying' },
          () => api.clearCommThread(ids, leadId),
          written,
          "Couldn't clear that thread",
        );
        return result.messages;
      },
      async changeThreadTier(ids, leadId, tier) {
        // No re-opening here, unlike the row verb: a thread is drawn from queued rows only, so
        // there is no exit to clear — and the server moves only rows still uncleared.
        const result = await writeAndReconcile(
          ids,
          { tier, judged_by: 'owner' },
          () => api.changeCommThreadTier(ids, leadId, tier),
          written,
          "Couldn't change that thread's tier",
        );
        return result.messages;
      },
      async makeThreadInboxItem(ids, leadId) {
        const result = await writeAndReconcile(
          ids,
          { cleared_at: new Date().toISOString(), cleared_by: 'inbox_item' },
          () => api.makeInboxItemFromThread(ids, leadId),
          written,
          "Couldn't add that to the Inbox",
        );
        showToastRef.current('Added to Inbox');
        return result;
      },
      async requestReclassify(id, senderName) {
        const reruns = rerunsRef.current;
        const requestedAt = new Date().toISOString();
        const tracked: TrackedRerun = {
          tier: stateRef.current.messages.find((message) => message.id === id)?.tier ?? null,
          requestedAt,
          senderName,
          acknowledged: false,
        };
        reruns.set(id, tracked);
        try {
          const saved = await writeAndReconcile(
            [id],
            // The old failure goes with the new request, so a stamp that is set always describes
            // the latest one — and so the pending row never shows a failure from before it.
            {
              reclassify_requested_at: requestedAt,
              classify_attempts: 0,
              reclassify_failed_at: null,
            },
            () => api.requestReclassify(id),
            only,
            "Couldn't ask for a re-run",
          );
          // A later click on the same row replaced this entry; it is that one's to update.
          if (reruns.get(id) === tracked) {
            reruns.set(id, {
              ...tracked,
              requestedAt: saved.reclassify_requested_at ?? requestedAt,
              acknowledged: true,
            });
          }
          return saved;
        } catch (error) {
          // The server never had the request, so there is no outcome to wait for.
          if (reruns.get(id) === tracked) reruns.delete(id);
          throw error;
        }
      },
      async purge(input) {
        // No toast here: purge's only caller (`PurgePanel`) shows a failure inline, in the
        // confirm dialog it happened in — a toast would just say the same thing twice. The
        // rejection still propagates (no try/catch to swallow it) for that caller to show.
        const result = await api.purgeComms(input);
        // A single-message purge is removed locally too, ahead of the reconcile below: the id
        // is right here, unlike an account-wide or date-range purge (which has no id list to
        // remove without a client re-implementation of the server's own predicate), and the
        // row was very likely the one the owner was just looking at.
        if (input.message_id !== undefined) {
          apply({
            type: 'messages',
            action: { type: 'remove', ids: [input.message_id] },
          });
        }
        // Every selector reconciles: this is what brings an account-wide or date-range purge
        // into view, and it costs the single-message case nothing since the removal above
        // already applied.
        reconcile();
        return result;
      },
      showMoreShelf() {
        const { messages, shelfCount } = stateRef.current;
        const held = shelved(messages).length;
        if (held >= shelfCount) return;
        // The server completes the conversation a page ends inside, so a read can hold more rows
        // than it asked for; the next ask counts from what is held, or the button would no-op.
        // Never past the shelf's own last page, nor past what the snapshot route will serve.
        const lastPage = Math.ceil(shelfCount / SHELF_PAGE_SIZE) * SHELF_PAGE_SIZE;
        shelfLimitRef.current = Math.min(
          Math.max(shelfLimitRef.current + SHELF_PAGE_SIZE, held + SHELF_PAGE_SIZE),
          lastPage,
          SHELF_LIMIT_MAX,
        );
        reconcile();
      },
      reconcile,
    };
  }, [apply, reconcile]);

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** Every account, in the order they registered — the header's indicator row. */
export function useCommsAccounts(): CommAccount[] {
  return useStateValue('useCommsAccounts').accounts;
}

/** Every mirrored inbound message the client holds. Prefer a narrower selector where one fits. */
export function useCommsMessages(): CommMessage[] {
  return useStateValue('useCommsMessages').messages;
}

/** The response queue as threads, split into its three counted tiers, each newest first. */
export function useQueuedByTier(): ThreadsByTier {
  const { messages, accounts } = useStateValue('useQueuedByTier');
  return React.useMemo(() => groupThreadsByTier(messages, accounts), [messages, accounts]);
}

/**
 * How many threads are waiting for an answer — the sidebar badge's number. Zero while nothing
 * has loaded yet, so the badge stays hidden rather than counting a shell's empty seed as "all
 * clear".
 */
export function useQueueCount(): number {
  const { messages, accounts, loaded } = useStateValue('useQueueCount');
  return React.useMemo(
    () => (loaded ? queueCount(messages, accounts) : 0),
    [loaded, messages, accounts],
  );
}

/**
 * The shelf rows held so far — the pages loaded, not the whole shelf (see {@link useShelfCounts}
 * for its size) — newest first. Deliberately uncounted.
 */
export function useShelf(): CommMessage[] {
  const { messages } = useStateValue('useShelf');
  return React.useMemo(() => shelved(messages), [messages]);
}

/** The shelf's size and the Reader's share of it — the server's counts, not the held rows. */
export function useShelfCounts(): { shelfCount: number; readerClaimedCount: number } {
  const { shelfCount, readerClaimedCount } = useStateValue('useShelfCounts');
  return React.useMemo(
    () => ({ shelfCount, readerClaimedCount }),
    [shelfCount, readerClaimedCount],
  );
}

/**
 * Whether anything has loaded, when the last successful read started, and the newest verdict the
 * server knows of. What the header (and `lib/comms/live.ts`'s `isCommsLive`) need to say whether
 * the page can be trusted right now — the view computes liveness itself, against its own clock.
 */
export function useCommsSync(): {
  loaded: boolean;
  lastReadAt: string | null;
  lastClassifiedAt: string | null;
  lastReconcileAttemptAt: string | null;
} {
  const { loaded, lastReadAt, lastClassifiedAt, lastReconcileAttemptAt } =
    useStateValue('useCommsSync');
  return React.useMemo(
    () => ({ loaded, lastReadAt, lastClassifiedAt, lastReconcileAttemptAt }),
    [loaded, lastReadAt, lastClassifiedAt, lastReconcileAttemptAt],
  );
}

/** The current verdict behind each judged message, keyed by verdict id. */
export function useCommsVerdicts(): Record<string, CommVerdict> {
  return useStateValue('useCommsVerdicts').verdictsById;
}

/** The classifier's health row, or `undefined` when the sweep has never run. */
export function useCommsHealth(): CommClassifierHealth | undefined {
  return useStateValue('useCommsHealth').health;
}

/** The Comms mutation actions. Throws outside a CommsProvider. */
export function useCommsActions(): CommsActions {
  return useActions('useCommsActions');
}
