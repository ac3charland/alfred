/**
 * Pure logic for the drag-a-task-to-a-folder interaction (see the dnd-kit skill).
 *
 * dnd-kit reports a drop only as `active.id` / `over.id`; this module turns that pair
 * (plus the task's location and Inbox residency) into the move it should trigger, or a
 * no-op. Keeping it pure makes it unit-testable, since jsdom can't measure layout to drive a
 * real drag.
 */
import { residentFolderId } from '@/lib/tasks/residency';
import type { Item } from '@/lib/types';

/**
 * Droppable id for the sidebar Inbox target. dnd-kit ids must be defined, so the Inbox
 * (a null `folder_id`) can't use `null` as its id — it uses this sentinel, which
 * {@link resolveFolderDrop} maps back to `null`.
 */
// Stryker disable next-line StringLiteral: AT_CEILING — an opaque sentinel id used only by reference (compared against itself in resolveFolderDrop and handed to dnd-kit as a droppable id); its exact spelling is arbitrary as long as it can't collide with a real folder id, so mutating the literal is unobservable.
export const INBOX_DROP_ID = '__inbox__';

export interface FolderMove {
  itemId: string;
  /** Target folder, or `null` for the Inbox. */
  folderId: string | null;
}

/**
 * Resolve a drag-to-folder drop into the move it should trigger, or `null` for a no-op
 * (dropped on nothing, or onto the folder the task already LIVES in).
 *
 * "Lives in" is residency, not `folder_id`: an Inbox item can carry a folder the classifier
 * filled in, and dropping it on that folder is the dispatch, not a no-op (ALF-216).
 *
 * @param itemId   the dragged task's id (`active.id`)
 * @param overId   the drop target's id (`over.id`), or `null` if dropped on nothing
 * @param current  the dragged task's location + residency
 */
export function resolveFolderDrop(
  itemId: string,
  overId: string | null,
  current: Pick<Item, 'dispatched_at' | 'folder_id'>,
): FolderMove | null {
  if (overId === null) return null;
  const folderId = overId === INBOX_DROP_ID ? null : overId;
  if (folderId === residentFolderId(current)) return null;
  return { itemId, folderId };
}
