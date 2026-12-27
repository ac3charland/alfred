'use client';

import * as React from 'react';

import { Badge, type BadgeProperties } from '@/components/atoms/badge';
import { type RowMarkerKind, expiresSoon, rollUpMarkers, rowMarkerKinds } from '@/lib/comms';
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
 * All of them are DERIVED. Nothing here is a stored flag, so nothing can go stale. Which chips a
 * message wears is decided in `lib/comms/markers`; what each one says is decided here, once, so a
 * chip can't look different on a collapsed conversation and on the message inside it.
 */

interface Chip {
  variant: NonNullable<BadgeProperties['variant']>;
  label: string;
}

/** Every chip but the expiry one, whose words are a countdown only a single message has. */
const CHIPS: Record<Exclude<RowMarkerKind, 'expiry'>, Chip> = {
  'rerun-pending': { variant: 'secondary', label: 'Re-run pending' },
  priority: { variant: 'accent', label: 'Priority person' },
  // "Not judged" rather than "not classified": the row is in the queue because nothing decided
  // it wasn't, and it is treated as owed until it can be read.
  unjudged: { variant: 'alert', label: 'Unjudged' },
  attachment: { variant: 'alert', label: 'Attachment · not read' },
  // A skipped message is a false negative that leaves no trace, so the row that hid it from the
  // classifier says so on its own face — same treatment as the attachment it couldn't read.
  'decode-failed': { variant: 'alert', label: 'Body · not decoded' },
  refused: { variant: 'destructiveOutline', label: 'Refused' },
  // Filtered mail carries no verdict and no reason, so it has to stay distinguishable on the
  // shelf from mail the model actually looked at.
  filtered: { variant: 'muted', label: 'Filtered' },
};

function expiryChip(message: CommMessage, now: Date): Chip {
  const { daysUntilDeletion } = expiresSoon(message, now);
  return {
    variant: 'overdue',
    label:
      daysUntilDeletion <= 0 ? 'Deleted today' : `Deleted in ${String(daysUntilDeletion)} days`,
  };
}

/** The row of chips itself, or nothing at all when there is nothing to say. */
function ChipList({ chips }: { chips: (Chip & { kind: RowMarkerKind })[] }) {
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="row-markers">
      {chips.map(({ kind, variant, label }) => (
        <Badge key={kind} variant={variant} className="font-medium">
          {label}
        </Badge>
      ))}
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
    <ChipList
      chips={rowMarkerKinds(message, people, now, shelved).map((kind) => ({
        kind,
        ...(kind === 'expiry' ? expiryChip(message, now) : CHIPS[kind]),
      }))}
    />
  );
}

/** A collapsed conversation's chips: its messages' own, counted when more than one wears one. */
export function ConversationMarkers({
  messages,
  people,
  now,
}: {
  messages: readonly CommMessage[];
  people: CommPersonWithHandles[];
  now: Date;
}) {
  return (
    <ChipList
      chips={rollUpMarkers(messages, people, now).map(({ kind, count }) => ({
        kind,
        variant: CHIPS[kind].variant,
        label: count > 1 ? `${CHIPS[kind].label} · ${String(count)}` : CHIPS[kind].label,
      }))}
    />
  );
}
