// Demo: what dropping an Inbox task onto a sidebar folder does, for the case ALF-216 broke —
// a task the classifier already labelled with that folder but which still lives in the Inbox.
import { INBOX_DROP_ID, resolveFolderDrop } from '../../../frontend/lib/dnd/drag-to-folder.ts';

const WORK = 'work-folder';
const hinted = { folder_id: WORK, dispatched_at: null }; // classifier said "Work", not yet filed
const filed = { folder_id: WORK, dispatched_at: '2026-01-01T00:00:00.000Z' }; // a human filed it

const cases = [
  ['Inbox task labelled Work  → drop on Work ', hinted, WORK],
  ['Inbox task labelled Work  → drop on Other', hinted, 'other-folder'],
  ['Inbox task labelled Work  → drop on Inbox', hinted, INBOX_DROP_ID],
  ['Task filed in Work        → drop on Work ', filed, WORK],
];
for (const [label, item, over] of cases) {
  const move = resolveFolderDrop('t1', over, item);
  console.log(`${label}  ⇒  ${move === null ? 'no-op' : `moveTask(→ ${move.folderId ?? 'Inbox'})`}`);
}
