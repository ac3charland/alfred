'use client';

import * as React from 'react';

import { Badge } from '@/components/atoms/badge';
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
 * Which chips a row carries is `rowMarkerKinds`'s; this is how each one looks, on a message and
 * on the collapsed conversation that rolls it up.
 */

const CHIP_VARIANT: Record<RowMarkerKind, React.ComponentProps<typeof Badge>['variant']> = {
  'rerun-pending': 'secondary',
  priority: 'accent',
  unjudged: 'alert',
  attachment: 'alert',
  // A skipped message is a false negative that leaves no trace, so the row that hid it from the
  // classifier says so on its own face — same treatment as the attachment it couldn't read.
  'decode-failed': 'alert',
  expiry: 'overdue',
  refused: 'destructiveOutline',
  filtered: 'muted',
};

/** The expiry chip is absent: its words are a countdown read off the message. */
const CHIP_LABEL: Record<Exclude<RowMarkerKind, 'expiry'>, string> = {
  'rerun-pending': 'Re-run pending',
  priority: 'Priority person',
  // "Not judged" rather than "not classified": the row is in the queue because nothing decided
  // it wasn't, and it is treated as owed until it can be read.
  unjudged: 'Unjudged',
  attachment: 'Attachment · not read',
  'decode-failed': 'Body · not decoded',
  refused: 'Refused',
  // Filtered mail carries no verdict and no reason, so it has to stay distinguishable on the
  // shelf from mail the model actually looked at.
  filtered: 'Filtered',
};

function expiryLabel(message: CommMessage, now: Date): string {
  const { daysUntilDeletion } = expiresSoon(message, now);
  return daysUntilDeletion <= 0 ? 'Deleted today' : `Deleted in ${String(daysUntilDeletion)} days`;
}

function ChipRow({ chips }: { chips: { kind: RowMarkerKind; label: string }[] }) {
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="row-markers">
      {chips.map(({ kind, label }) => (
        <Badge key={kind} variant={CHIP_VARIANT[kind]} className="font-medium">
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
  const chips = rowMarkerKinds(message, people, now, shelved).map((kind) => ({
    kind,
    label: kind === 'expiry' ? expiryLabel(message, now) : CHIP_LABEL[kind],
  }));
  return <ChipRow chips={chips} />;
}

/** A collapsed conversation's chips: its messages' own, counted where more than one carries it. */
export function RolledUpMarkers({
  messages,
  people,
  now,
}: {
  messages: readonly CommMessage[];
  people: CommPersonWithHandles[];
  now: Date;
}) {
  const chips = rollUpMarkers(messages, people, now).flatMap(({ kind, count }) => {
    // `rollUpMarkers` never returns it; this is what tells the type system so.
    if (kind === 'expiry') return [];
    const label = count > 1 ? `${CHIP_LABEL[kind]} · ${String(count)}` : CHIP_LABEL[kind];
    return [{ kind, label }];
  });
  return <ChipRow chips={chips} />;
}
