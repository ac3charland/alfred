import type { CommAccount, CommMessage } from '@/lib/types';

import { askLine } from './ask';
import { messageDeepLink } from './deep-link';

/** How much of a body travels into the item's notes before it stops being a summary. */
export const NOTES_BODY_LENGTH = 2000;

/** What `comm_create_inbox_item` is told about the item a message becomes. */
export interface InboxItemArgs {
  p_message: string;
  p_title: string;
  p_notes: string;
  /**
   * LEFT OFF when there is nothing to open, rather than sent as null: the generated arg type has
   * no `| null`, so an omitted key is how "no link" reaches the default-NULL parameter.
   */
  p_source_url?: string;
}

/**
 * The Inbox item a message becomes — shared by the message route and the thread route, so an item
 * spun off a thread's lead is built exactly as one spun off a lone message.
 *
 * The ask is the title, because the ask is what the obligation IS — a subject line would import
 * the ambiguity the module exists to resolve. The link back is the deep link the row itself
 * offers, so the item opens the same place the row would have.
 */
export function inboxItemArgs(
  message: CommMessage,
  account: CommAccount | undefined,
): InboxItemArgs {
  const sender = message.sender_name ?? message.sender_handle;
  const accountLabel = account?.label ?? 'unknown account';
  const body = message.body.trim().slice(0, NOTES_BODY_LENGTH);
  const { href } = messageDeepLink(message, account);
  const args: InboxItemArgs = {
    p_message: message.id,
    p_title: askLine(message),
    p_notes: `From ${sender} via ${accountLabel}\n\n${body}`,
  };
  if (href !== undefined) args.p_source_url = href;
  return args;
}
