'use client';

import * as React from 'react';

import { Badge, type BadgeProperties } from '@/components/atoms/badge';
import { expiresSoon } from '@/lib/comms';
import { type RowMarkerKind, rollUpMarkers, rowMarkerKinds } from '@/lib/comms/markers';
import type { CommMessage, CommPersonWithHandles } from '@/lib/types';

/**
 * The chips beside a row — every one of them a way the module can be wrong about it, said out
 * loud on the row's own face.
 *
 * They exist because the alternative to a marked row is an invisible one. A message alfred
 * could not judge, could not read, or refused to judge still has to be distinguishable from a
 * message it judged confidently — otherwise the failure it represents is indistinguishable from
 * ordinary operation, which is the one failure mode this module cannot recover from.
 *
 * All of them are DERIVED. Nothing here is a stored flag, so nothing can go stale.
 *
 * One chip is about the verdict rather than a way it can be wrong: a re-run that is waiting on the
 * Worker. It leads, because it qualifies every other chip — they describe a verdict that is about
 * to be replaced — and it is on the collapsed row so the wait is visible without opening it.
 */

/**
 * How each marker looks. One map for a message's own chips and a conversation's rolled-up ones,
 * so the same marker can't wear two looks. Expiry's label is the one that depends on the message.
 *
 * - Unjudged says "not judged" rather than "not classified": the row is queued because nothing
 *   decided it wasn't, and it is treated as owed until it can be read.
 * - A body that never decoded is a false negative that leaves no trace, so the row that hid it
 *   from the classifier says so — the same treatment as the attachment it couldn't read.
 * - The 60-day sweep is blanket, so a still-owed row can be deleted while still owed; the expiry
 *   chip makes that take a week of not looking rather than happen silently.
 * - Filtered mail carries no verdict and no reason, so it has to stay distinguishable on the
 *   shelf from mail the model actually looked at.
 */
const MARKER_CHIP: Record<
  RowMarkerKind,
  { variant: NonNullable<BadgeProperties['variant']>; label: string }
> = {
  'rerun-pending': { variant: 'secondary', label: 'Re-run pending' },
  priority: { variant: 'accent', label: 'Priority person' },
  unjudged: { variant: 'alert', label: 'Unjudged' },
  attachment: { variant: 'alert', label: 'Attachment · not read' },
  'decode-failed': { variant: 'alert', label: 'Body · not decoded' },
  expiry: { variant: 'overdue', label: 'Deleted soon' },
  refused: { variant: 'destructiveOutline', label: 'Refused' },
  filtered: { variant: 'muted', label: 'Filtered' },
};

function expiryLabel(message: CommMessage, now: Date): string {
  const { daysUntilDeletion } = expiresSoon(message, now);
  return daysUntilDeletion <= 0 ? 'Deleted today' : `Deleted in ${String(daysUntilDeletion)} days`;
}

function MarkerChip({ kind, label }: { kind: RowMarkerKind; label?: string | undefined }) {
  const chip = MARKER_CHIP[kind];
  return (
    <Badge variant={chip.variant} className="font-medium">
      {label ?? chip.label}
    </Badge>
  );
}

function MarkerList({ testId, children }: { testId: string; children: React.ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={testId}>
      {children}
    </div>
  );
}

interface RowMarkersProperties {
  message: CommMessage;
  /** The roster, for the priority chip — the one marker that is about the SENDER. */
  people: CommPersonWithHandles[];
  /** The instant the expiry marker is measured against. */
  now: Date;
  /** Shelf rows carry two more chips; queued rows can never be refused or filtered. */
  shelved?: boolean;
}

export function RowMarkers({ message, people, now, shelved = false }: RowMarkersProperties) {
  return (
    <MarkerList testId="row-markers">
      {rowMarkerKinds(message, people, now, shelved).map((kind) => (
        <MarkerChip
          key={kind}
          kind={kind}
          label={kind === 'expiry' ? expiryLabel(message, now) : undefined}
        />
      ))}
    </MarkerList>
  );
}

interface ConversationMarkersProperties {
  /** Every message in the collapsed conversation. */
  messages: CommMessage[];
  people: CommPersonWithHandles[];
  now: Date;
}

/**
 * A collapsed shelf conversation's chips: every marker any of its messages carries, counted when
 * more than one does — a refused or unreadable message folded into a conversation still says so
 * on the conversation's face.
 */
export function ConversationMarkers({ messages, people, now }: ConversationMarkersProperties) {
  return (
    <MarkerList testId="conversation-markers">
      {rollUpMarkers(messages, people, now).map(({ kind, count }) => (
        <MarkerChip
          key={kind}
          kind={kind}
          label={count > 1 ? `${MARKER_CHIP[kind].label} · ${String(count)}` : undefined}
        />
      ))}
    </MarkerList>
  );
}
