import { ExternalAnchor } from '@/components/atoms/external-anchor';
import { sessionUrl } from '@/lib/code/links';

/**
 * The link to the Claude session that filed a ticket, or nothing when a Claude session didn't, or
 * reported no id (a chat or local session has no page to open).
 */
export function FiledByLink({
  ticket,
}: {
  ticket: { created_by_agent: boolean | null; source_session_id: string | null };
}) {
  if (ticket.created_by_agent !== true || ticket.source_session_id === null) return null;
  return (
    <ExternalAnchor href={sessionUrl(ticket.source_session_id)}>
      Filed by Claude session
    </ExternalAnchor>
  );
}
