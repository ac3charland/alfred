import { INBOX_DROP_ID, resolveFolderDrop } from './drag-to-folder';

const DISPATCHED = '2026-01-01T00:00:00.000Z';

/** An Inbox item (never dispatched), optionally carrying a classifier-assigned folder hint. */
const inbox = (folderId: string | null = null) => ({ folder_id: folderId, dispatched_at: null });
/** An item a human has filed into `folderId`. */
const filed = (folderId: string) => ({ folder_id: folderId, dispatched_at: DISPATCHED });

describe('resolveFolderDrop', () => {
  it('no-ops when the task was dropped on nothing (over = null)', () => {
    expect(resolveFolderDrop('t1', null, inbox())).toBeNull();
  });

  it('no-ops on a null drop even when the task currently lives in a folder', () => {
    // A filed task makes the `overId === null` guard the only thing returning null — without it
    // the function would emit a spurious move to the Inbox.
    expect(resolveFolderDrop('t1', null, filed('f1'))).toBeNull();
  });

  it('files an inbox task into a folder', () => {
    expect(resolveFolderDrop('t1', 'f1', inbox())).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('files an inbox task into the folder the classifier assigned it (ALF-216)', () => {
    // The hint is where it would land, not where it lives: it is still in the Inbox, so dropping
    // it on that folder is the dispatch, not a no-op.
    expect(resolveFolderDrop('t1', 'f1', inbox('f1'))).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('files an inbox task carrying a hint into some other folder', () => {
    expect(resolveFolderDrop('t1', 'f2', inbox('f1'))).toEqual({ itemId: 't1', folderId: 'f2' });
  });

  it('moves a filed task back to the Inbox via the sentinel drop id', () => {
    expect(resolveFolderDrop('t1', INBOX_DROP_ID, filed('f1'))).toEqual({
      itemId: 't1',
      folderId: null,
    });
  });

  it('moves a task from one folder to another', () => {
    expect(resolveFolderDrop('t1', 'f2', filed('f1'))).toEqual({ itemId: 't1', folderId: 'f2' });
  });

  it('no-ops when dropped onto the folder it already lives in', () => {
    expect(resolveFolderDrop('t1', 'f1', filed('f1'))).toBeNull();
  });

  it('no-ops when an inbox task is dropped back onto the Inbox', () => {
    expect(resolveFolderDrop('t1', INBOX_DROP_ID, inbox())).toBeNull();
  });

  it('no-ops when an inbox task carrying a hint is dropped back onto the Inbox', () => {
    // It already lives in the Inbox — the hint doesn't make it resident anywhere else.
    expect(resolveFolderDrop('t1', INBOX_DROP_ID, inbox('f1'))).toBeNull();
  });
});
