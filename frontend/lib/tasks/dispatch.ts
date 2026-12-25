import { articleLink } from '@/lib/tasks/article-link';
import { isTempId } from '@/lib/tree';
import type { Item } from '@/lib/types';

/**
 * Dispatch **readiness** — the one place the rule lives (the residency twin of
 * `lib/tasks/residency.ts`).
 *
 * Dispatch sends each selected Inbox item to the destination its labels already name: a task to its
 * folder, a code item through the factory gate, a knowledge item to the wiki, a research item to
 * the research Routine, an article's link to the Reader. An item is *ready*
 * when those labels are complete; an unready item is never sent and never a failure — it just isn't
 * ready yet, and the blocker says what it's missing. Pure, so every row of the readiness table is a
 * unit test and nothing about readiness lives inside a component.
 */

/** Why an item can't be dispatched yet, in the bulk bar's own words. */
export type DispatchBlocker =
  | 'needs a type'
  | 'needs a folder'
  | 'needs a project'
  | 'needs an epic'
  | 'needs a link'
  | 'has more than one link'
  | 'has subtasks'
  | 'wiki not connected'
  | 'research not connected'
  | 'Instapaper not connected'
  | 'dispatch from its own row menu'
  | 'still saving';

export type DispatchReadiness = { ready: true } | { ready: false; blocker: DispatchBlocker };

/**
 * The wording for a ready row — the row's cue (ALF-178) and the bulk bar's disabled hint both
 * read this constant, so the two surfaces can't drift apart in vocabulary.
 */
export const DISPATCH_READY_LABEL = 'Ready to dispatch';

/**
 * The confirmation toast after research rows were sent — the bulk bar's and a row's own Dispatch
 * share it, so the wording can't fork. It links to the Reader because that is where the question
 * went: the row leaves the Inbox as a queued post, and the Reader shows what became of it
 * (including a refused start), so the toast never has to.
 */
export function researchSentToast(count: number): { message: string; href: string } {
  return {
    message: `Sent ${String(count)} ${count === 1 ? 'question' : 'questions'} to research`,
    href: '/reader',
  };
}

/**
 * The confirmation toast after article rows were sent, shared by the bulk bar and a row's own
 * Dispatch like {@link researchSentToast}. It says "within a few minutes" because until the
 * Reader's next tick takes the link in, the article is in neither list.
 */
export function articleSentToast(count: number): { message: string; href: string } {
  return {
    message:
      count === 1
        ? 'Sent 1 article to Reader — it lands within a few minutes'
        : `Sent ${String(count)} articles to Reader — they land within a few minutes`,
    href: '/reader',
  };
}

/**
 * One item its destination turned down, with the reason in words the owner can act on. The
 * failure toast repeats the reason; any other error says only that the dispatch failed.
 */
export class DispatchRefusedError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'DispatchRefusedError';
    this.reason = reason;
  }
}

/**
 * The item fields readiness reads — satisfied by both a flat `Item` and an `ItemNode`. The last
 * three are where an article's link may sit.
 */
export type DispatchCandidate = Pick<
  Item,
  | 'id'
  | 'item_type'
  | 'folder_id'
  | 'intended_project_id'
  | 'intended_epic_id'
  | 'title'
  | 'source_url'
  | 'notes'
>;

/**
 * What readiness needs to know beyond the row itself: whether this instance can write to the
 * wiki at all (a deploy with its token unset cannot), whether it can fire the research
 * Routine (a deploy missing any of the Routine's three settings cannot), and whether it can save
 * to Instapaper (a deploy missing any of the four credentials cannot).
 */
export interface DispatchContext {
  wikiWritable: boolean;
  researchConfigured: boolean;
  instapaperConfigured: boolean;
}

/**
 * Whether one selected root can be dispatched **from the bulk bar**, and what it's missing when
 * it can't.
 *
 * - A **task** is ready once it carries a folder (its subtree travels with it).
 * - A **code** item is ready once it carries both hints — and has no children, because an
 *   epic-shaped row converts through `convert_to_code_epic`, not `enter_code_module`, so its
 *   path stays the row menu's (see {@link rowDispatchAction}).
 * - A **knowledge** item is ready once the wiki can take it and it has no children — it goes as
 *   one notes file, so a subtree has nowhere to land. When both gaps apply, `wiki not connected`
 *   wins: it is the one the owner can't fix from the row.
 * - A **research** item follows the same shape against the research Routine: `research not
 *   connected` when the instance can't fire it (wins for the same reason), else `has subtasks`
 *   when it has children — the question travels as one brief — else ready.
 * - An **article** row is ready once Instapaper is configured, it has no children, and exactly one
 *   link can be found in it. Several links block it because dispatch deletes the item: sending
 *   one would lose the others.
 * - An **unclassified** row is never ready, and a row still carrying a temp id can't be
 *   PATCHed or passed to an RPC at all.
 */
export function dispatchReadiness(
  item: DispatchCandidate,
  hasChildren: boolean,
  { wikiWritable, researchConfigured, instapaperConfigured }: DispatchContext,
): DispatchReadiness {
  if (isTempId(item.id)) return { ready: false, blocker: 'still saving' };
  if (item.item_type === 'task') {
    return item.folder_id === null ? { ready: false, blocker: 'needs a folder' } : { ready: true };
  }
  if (item.item_type === 'code') {
    if (hasChildren) return { ready: false, blocker: 'dispatch from its own row menu' };
    if (item.intended_project_id === null) return { ready: false, blocker: 'needs a project' };
    if (item.intended_epic_id === null) return { ready: false, blocker: 'needs an epic' };
    return { ready: true };
  }
  if (item.item_type === 'knowledge') {
    if (!wikiWritable) return { ready: false, blocker: 'wiki not connected' };
    if (hasChildren) return { ready: false, blocker: 'has subtasks' };
    return { ready: true };
  }
  if (item.item_type === 'research') {
    if (!researchConfigured) return { ready: false, blocker: 'research not connected' };
    if (hasChildren) return { ready: false, blocker: 'has subtasks' };
    return { ready: true };
  }
  if (item.item_type === 'article') {
    if (!instapaperConfigured) return { ready: false, blocker: 'Instapaper not connected' };
    if (hasChildren) return { ready: false, blocker: 'has subtasks' };
    const { kind } = articleLink(item);
    if (kind === 'none') return { ready: false, blocker: 'needs a link' };
    if (kind === 'many') return { ready: false, blocker: 'has more than one link' };
    return { ready: true };
  }
  return { ready: false, blocker: 'needs a type' };
}

/**
 * What a row's ⋯-menu **Dispatch** would do — the row's twin of {@link dispatchReadiness}, and
 * the only place the two surfaces differ.
 *
 * - `send` — the ordinary dispatch: a task (with its subtree) to its folder, a childless code
 *   row through the factory gate, a childless knowledge row to the wiki, a childless research
 *   row to the research Routine, an article's link to the Reader. Exactly `dispatchReadiness`'s "ready".
 * - `epic` — an epic-shaped code row, which travels through `convert_to_code_epic` instead. Only
 *   the row can run it (the parent becomes the epic and its children the stories), which is why
 *   the bulk bar sends that shape here. It needs a project, not an epic hint — the conversion
 *   creates the epic — so an unset project just means the project dialog opens (`opensDialog`).
 * - `blocked` — not dispatchable yet, carrying the same blocker the bulk bar's readiness line
 *   names. `groupHasTempIds` covers the children the item alone can't see: the conversion RPC
 *   needs real ids for every row in the group.
 */
export type RowDispatchAction =
  | { kind: 'send' }
  | { kind: 'epic'; opensDialog: boolean }
  | { kind: 'blocked'; blocker: DispatchBlocker };

export function rowDispatchAction(
  item: DispatchCandidate,
  {
    hasChildren,
    groupHasTempIds,
    ...context
  }: { hasChildren: boolean; groupHasTempIds: boolean } & DispatchContext,
): RowDispatchAction {
  if (groupHasTempIds) return { kind: 'blocked', blocker: 'still saving' };
  if (item.item_type === 'code' && hasChildren && !isTempId(item.id)) {
    return { kind: 'epic', opensDialog: item.intended_project_id === null };
  }
  const readiness = dispatchReadiness(item, hasChildren, context);
  return readiness.ready ? { kind: 'send' } : { kind: 'blocked', blocker: readiness.blocker };
}

/** Singular / plural phrasing per blocker, so a grouped count reads as a sentence. */
const BLOCKER_PHRASES: Record<DispatchBlocker, { one: string; many: string }> = {
  'needs a type': { one: 'needs a type', many: 'need a type' },
  'needs a folder': { one: 'needs a folder', many: 'need a folder' },
  'needs a project': { one: 'needs a project', many: 'need a project' },
  'needs an epic': { one: 'needs an epic', many: 'need an epic' },
  'needs a link': { one: 'needs a link', many: 'need a link' },
  'has more than one link': { one: 'has more than one link', many: 'have more than one link' },
  'has subtasks': { one: 'has subtasks', many: 'have subtasks' },
  'wiki not connected': { one: 'wiki not connected', many: 'wiki not connected' },
  'research not connected': { one: 'research not connected', many: 'research not connected' },
  'Instapaper not connected': {
    one: 'Instapaper not connected',
    many: 'Instapaper not connected',
  },
  'dispatch from its own row menu': {
    one: 'dispatch from its own row menu',
    many: 'dispatch from their own row menus',
  },
  'still saving': { one: 'still saving', many: 'still saving' },
};

/** The canonical group order — type first (the broadest gap), then the label gaps, then state. */
const BLOCKER_ORDER: DispatchBlocker[] = [
  'needs a type',
  'needs a folder',
  'needs a project',
  'needs an epic',
  'needs a link',
  'has more than one link',
  'has subtasks',
  'wiki not connected',
  'research not connected',
  'Instapaper not connected',
  'dispatch from its own row menu',
  'still saving',
];

/**
 * The bulk bar's readiness line: what the selection is missing, grouped by reason with counts —
 * `2 not ready — 1 needs a folder, 1 needs an epic`. `null` when every blocker list is empty
 * (the whole selection is ready), so the caller renders nothing.
 */
export function summarizeBlockers(blockers: DispatchBlocker[]): string | null {
  if (blockers.length === 0) return null;
  const counts = new Map<DispatchBlocker, number>();
  for (const blocker of blockers) counts.set(blocker, (counts.get(blocker) ?? 0) + 1);
  const parts = BLOCKER_ORDER.filter((blocker) => counts.has(blocker)).map((blocker) => {
    const count = counts.get(blocker) ?? 0;
    const phrase = BLOCKER_PHRASES[blocker];
    return `${String(count)} ${count === 1 ? phrase.one : phrase.many}`;
  });
  return `${String(blockers.length)} not ready — ${parts.join(', ')}`;
}
