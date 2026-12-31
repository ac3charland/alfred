import { Bot } from 'lucide-react';

import { Badge } from '@/components/atoms/badge';

/**
 * The provenance chip on a ticket a Claude session filed, on its Inbox row and on the story it
 * becomes. Muted, because it says who wrote the ticket rather than passing a verdict on it, and a
 * plain `<span>`, because select mode's row is one `<button>` that forbids a nested control.
 */
export function ClaudeBadge() {
  return (
    <Badge
      variant="muted"
      className="inline-flex items-center gap-1 font-medium"
      // A bare span ignores aria-label; the role is what makes this its accessible name.
      role="img"
      aria-label="Filed by a Claude session"
    >
      <Bot size={11} strokeWidth={2} className="shrink-0" aria-hidden="true" />
      Claude
    </Badge>
  );
}
