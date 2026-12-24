import { INBOX_DROP_ID, resolveFolderDrop } from './drag-to-folder';

/** A row a human has dispatched into `folderId`. */
const filed = (folderId: string) => ({
  folder_id: folderId,
  dispatched_at: '2026-01-05T09:00:00.000Z',
});

/** A row still in the Inbox with no folder on it. */
const inbox = { folder_id: null, dispatched_at: null };

/** A row still in the Inbox that already carries a folder label (the classifier's guess). */
const labelled = (folderId: string) => ({ folder_id: folderId, dispatched_at: null });

describe('resolveFolderDrop', () => {
  it('no-ops when the task was dropped on nothing (over = null)', () => {
    expect(resolveFolderDrop('t1', null, inbox)).toBeNull();
  });

  it('no-ops on a null drop even when the task currently lives in a folder', () => {
    // A filed task makes the `overId === null` guard the only thing returning null — without
    // it the function would emit a spurious move to the Inbox.
    expect(resolveFolderDrop('t1', null, filed('f1'))).toBeNull();
  });

  it('files an inbox task into a folder', () => {
    expect(resolveFolderDrop('t1', 'f1', inbox)).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('files an inbox task into the very folder it is already labelled with (ALF-216)', () => {
    expect(resolveFolderDrop('t1', 'f1', labelled('f1'))).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('files a labelled inbox task into a folder other than its label', () => {
    expect(resolveFolderDrop('t1', 'f2', labelled('f1'))).toEqual({ itemId: 't1', folderId: 'f2' });
  });

  it('no-ops when a labelled inbox task is dropped on the Inbox, where it already is', () => {
    expect(resolveFolderDrop('t1', INBOX_DROP_ID, labelled('f1'))).toBeNull();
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
    expect(resolveFolderDrop('t1', INBOX_DROP_ID, inbox)).toBeNull();
  });
});
