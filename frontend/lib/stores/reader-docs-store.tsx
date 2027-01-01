'use client';

import * as React from 'react';

import * as api from '@/lib/api-client';
import { type DocEntry, isUnread, joinDocs } from '@/lib/reader/docs';
import { assertNever } from '@/lib/stores/assert-never';
import { useCodeActions, useCodeStories, useProjects } from '@/lib/stores/code-store';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { type SimpleAction, capturedFields, simpleReducer } from '@/lib/stores/reducer-actions';
import { useToastActions } from '@/lib/stores/toast-store';
import { useWriteGuard } from '@/lib/stores/use-write-guard';
import type { DocActionItemsResult, ProjectDocListItem, ProjectDocRow } from '@/lib/types';

/**
 * Specs & spikes store — the optimistic client cache of `project_docs`.
 *
 * It holds the rows and nothing about their stories: the hooks below join each row to the code
 * store's live copy (`lib/reader/docs.ts` says why), so this provider mounts inside `CodeProvider`.
 * The webhook and the Reader's tick both write these rows from outside, and `refresh()` picks that
 * up when the tab returns to the foreground, as the Reader's own store does.
 */

export interface ReaderDocsState {
  docs: ProjectDocListItem[];
  /**
   * The documents with a send in the air. Held here because the tick list remounts each time it
   * opens, and a flag of its own would forget a send still running.
   */
  sendsInFlight: string[];
}

export interface ReaderDocsActions {
  /** Mark a document read or unread: optimistic, rolled back and toasted on failure. */
  setRead: (id: string, read: boolean) => Promise<ProjectDocRow>;
  /**
   * Note that a document was opened, which clears its Updated badge and marks nothing read.
   * Fire-and-forget: a failed stamp costs a badge that comes back, so it says nothing.
   */
  markSeen: (id: string) => void;
  /** Queue a failed or refused summary again; the route's own sentence is toasted on a refusal. */
  resummarize: (id: string) => Promise<ProjectDocRow>;
  /**
   * Turn ticked action items into Inbox items. Not optimistic: the row reads unsent until the
   * server confirms, then takes its answer whole. A failure is toasted and rethrown, so the caller
   * keeps its ticks. One send per document at a time.
   */
  sendActionItems: (id: string, titles: readonly string[]) => Promise<DocActionItemsResult>;
  /**
   * Re-read every document and every story's status, holding back the rows this tab wrote too late
   * for the read to know.
   */
  refresh: () => void;
}

type ReaderDocsAction =
  | { type: 'docs'; action: SimpleAction<ProjectDocListItem> }
  /** `keep` names the ids whose LOCAL row wins over the read's. */
  | { type: 'replaceAll'; docs: ProjectDocListItem[]; keep: string[] }
  | { type: 'send'; id: string; inFlight: boolean };

export function readerDocsReducer(
  state: ReaderDocsState,
  action: ReaderDocsAction,
): ReaderDocsState {
  switch (action.type) {
    case 'docs': {
      return { ...state, docs: simpleReducer(state.docs, action.action, 'reader doc') };
    }
    case 'replaceAll': {
      const keep = new Set(action.keep);
      const held = new Map(state.docs.map((doc) => [doc.id, doc] as const));
      return {
        ...state,
        docs: action.docs.map((doc) => (keep.has(doc.id) ? (held.get(doc.id) ?? doc) : doc)),
      };
    }
    case 'send': {
      const others = state.sendsInFlight.filter((id) => id !== action.id);
      return { ...state, sendsInFlight: action.inFlight ? [...others, action.id] : others };
    }
    default: {
      return assertNever(action, 'reader docs action');
    }
  }
}

const { StateContext, ActionsContext, useStateValue, useActions } = createContextPair<
  ReaderDocsState,
  ReaderDocsActions
>('a ReaderDocsProvider');

/** The sentence a route wrote for the owner on a refusal; any other failure gets the fallback. */
function refusalOr(error: unknown, fallback: string): string {
  return (
    (error instanceof api.ApiError && error.status === 409 ? error.detail : undefined) ?? fallback
  );
}

export function ReaderDocsProvider({
  initialDocs,
  children,
}: {
  initialDocs: ProjectDocListItem[];
  children: React.ReactNode;
}) {
  const [state, dispatch] = React.useReducer(readerDocsReducer, {
    docs: initialDocs,
    sendsInFlight: [],
  });

  const stateRef = React.useRef(state);
  React.useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const { showToast } = useToastActions();
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  const { beginWrite, endWrite, beginRead } = useWriteGuard();
  const { refreshStatuses } = useCodeActions();

  const refreshingRef = React.useRef(false);
  const refresh = React.useCallback(() => {
    if (refreshingRef.current || document.hidden) return;
    refreshingRef.current = true;
    const read = beginRead();
    // A merge moves a spec and its story together, and the join needs both: a merged spec whose
    // story still reads as in refinement is in neither tab. So the documents wait for the statuses.
    void Promise.all([api.fetchReaderDocs(), refreshStatuses()])
      .then(([docs]) => {
        dispatch({ type: 'replaceAll', docs, keep: read.keep() });
      })
      .catch(() => {
        // Silent: the list it would have replaced is better than a blank one, and the next return
        // to the tab tries again.
      })
      .finally(() => {
        read.close();
        refreshingRef.current = false;
      });
  }, [beginRead, refreshStatuses]);

  React.useEffect(() => {
    document.addEventListener('visibilitychange', refresh);
    globalThis.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      globalThis.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  /** One optimistic write to one row, with only the fields it touches captured for the rollback. */
  const write = React.useCallback(
    async (
      id: string,
      patch: Partial<ProjectDocRow>,
      apiCall: () => Promise<ProjectDocRow>,
      failure: (error: unknown) => string,
    ): Promise<ProjectDocRow> => {
      const current = stateRef.current.docs.find((doc) => doc.id === id);
      const captured = current === undefined ? {} : capturedFields(current, patch);
      beginWrite(id);
      try {
        return await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'docs', action: { type: 'patch', ids: [id], patch } });
          },
          apiCall,
          reconcile: (saved) => {
            // Only the fields this write owns: another write to the row may have answered first.
            const settled = capturedFields<ProjectDocRow>(saved, patch);
            dispatch({ type: 'docs', action: { type: 'patch', ids: [id], patch: settled } });
          },
          rollback: () => {
            dispatch({ type: 'docs', action: { type: 'patch', ids: [id], patch: captured } });
          },
          onError: (error) => {
            showToastRef.current(failure(error));
          },
        });
      } finally {
        endWrite(id);
      }
    },
    [beginWrite, endWrite],
  );

  /** Read synchronously by the send's guard; the state's copy lags a render behind a double press. */
  const sendsRef = React.useRef(new Set<string>());

  const actions = React.useMemo<ReaderDocsActions>(
    () => ({
      setRead(id, read) {
        const at = new Date().toISOString();
        return write(
          id,
          read ? { read_at: at, seen_at: at, updated_since_seen: false } : { read_at: null },
          () => api.patchReaderDoc(id, { read }),
          () => `Couldn't mark that ${read ? 'read' : 'unread'}`,
        );
      },
      markSeen(id) {
        const patch = { seen_at: new Date().toISOString(), updated_since_seen: false };
        dispatch({ type: 'docs', action: { type: 'patch', ids: [id], patch } });
        beginWrite(id);
        void api
          .patchReaderDoc(id, { seen: true })
          .catch(() => {
            // Deliberately silent; the next refresh puts the badge back.
          })
          .finally(() => {
            endWrite(id);
          });
      },
      resummarize(id) {
        return write(
          id,
          { summary_state: 'pending', attempts: 0, last_error: null },
          () => api.patchReaderDoc(id, { resummarize: true }),
          (error) => refusalOr(error, "Couldn't queue that summary"),
        );
      },
      async sendActionItems(id, titles) {
        if (sendsRef.current.has(id)) {
          throw new Error(`A send for document ${id} is already in flight`);
        }
        sendsRef.current.add(id);
        dispatch({ type: 'send', id, inFlight: true });
        beginWrite(id);
        try {
          const result = await api.sendDocActionItems(id, { titles: [...titles] });
          // Only the column this write owns, so an answer that crossed a Mark read can't undo it.
          const { sent_action_items } = result.doc;
          dispatch({
            type: 'docs',
            action: { type: 'patch', ids: [id], patch: { sent_action_items } },
          });
          showToastRef.current('Added to Inbox', 'default', '/?view=inbox');
          return result;
        } catch (error) {
          showToastRef.current("Couldn't add those to the Inbox");
          throw error;
        } finally {
          endWrite(id);
          sendsRef.current.delete(id);
          dispatch({ type: 'send', id, inFlight: false });
        }
      },
      refresh,
    }),
    [write, beginWrite, endWrite, refresh],
  );

  return (
    <StateContext value={state}>
      <ActionsContext value={actions}>{children}</ActionsContext>
    </StateContext>
  );
}

/** Every document, joined to its story and project. */
export function useDocEntries(): DocEntry[] {
  const { docs } = useStateValue('useDocEntries');
  const stories = useCodeStories();
  const projects = useProjects();
  return React.useMemo(() => joinDocs(docs, stories, projects), [docs, stories, projects]);
}

/** How many documents are unread — the nav's count. */
export function useUnreadDocCount(): number {
  return useDocEntries().filter((entry) => isUnread(entry)).length;
}

export function useDocSendInFlight(id: string): boolean {
  return useStateValue('useDocSendInFlight').sendsInFlight.includes(id);
}

export function useReaderDocsActions(): ReaderDocsActions {
  return useActions('useReaderDocsActions');
}
