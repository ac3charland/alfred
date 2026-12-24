import { INBOX_DROP_ID, resolveFolderDrop } from './drag-to-folder';

/** A row still in the Inbox — `folder_id`, when set, is only a label (the classifier's). */
const inInbox = (folderId: string | null = null) => ({
  id: 't1',
  folder_id: folderId,
  dispatched_at: null,
});

/** A row that has been dispatched, so it lives in `folderId`. */
const filedIn = (folderId: string) => ({
  id: 't1',
  folder_id: folderId,
  dispatched_at: '2026-01-01T00:00:00Z',
});

describe('resolveFolderDrop', () => {
  it('no-ops when the task was dropped on nothing (over = null)', () => {
    expect(resolveFolderDrop(inInbox(), null)).toBeNull();
  });

  it('no-ops on a null drop even when the task currently lives in a folder', () => {
    // A filed row makes the `overId === null` guard the only thing returning null — without it
    // the function would emit a spurious move to the Inbox.
    expect(resolveFolderDrop(filedIn('f1'), null)).toBeNull();
  });

  it('files an inbox task into a folder', () => {
    expect(resolveFolderDrop(inInbox(), 'f1')).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('files an inbox task into the folder it is only labelled with (ALF-216)', () => {
    expect(resolveFolderDrop(inInbox('f1'), 'f1')).toEqual({ itemId: 't1', folderId: 'f1' });
  });

  it('moves a filed task back to the Inbox via the sentinel drop id', () => {
    expect(resolveFolderDrop(filedIn('f1'), INBOX_DROP_ID)).toEqual({
      itemId: 't1',
      folderId: null,
    });
  });

  it('moves a task from one folder to another', () => {
    expect(resolveFolderDrop(filedIn('f1'), 'f2')).toEqual({ itemId: 't1', folderId: 'f2' });
  });

  it('no-ops when dropped onto the folder it already lives in', () => {
    expect(resolveFolderDrop(filedIn('f1'), 'f1')).toBeNull();
  });

  it('no-ops when an inbox task is dropped back onto the Inbox, labelled or not', () => {
    expect(resolveFolderDrop(inInbox(), INBOX_DROP_ID)).toBeNull();
    expect(resolveFolderDrop(inInbox('f1'), INBOX_DROP_ID)).toBeNull();
  });
});
