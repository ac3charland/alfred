'use client';

import { ChevronDown } from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/atoms/badge';
import { EditableTextField } from '@/components/atoms/editable-text-field';
import { InlineNoteField } from '@/components/atoms/inline-note-field';
import { PickerChip } from '@/components/atoms/picker-chip';
import { ToggleButton } from '@/components/atoms/toggle-button';
import {
  FEED_TOGGLE_TITLE,
  SENDER_TOGGLE_TITLE,
  feedFailureLine,
  feedSubline,
  isFeed,
} from '@/components/reader/feed-format';
import {
  FEED_FAILURE_LINE,
  KIND_CHIP,
  KIND_PICKER,
  PAUSED_CARD,
  PUBLICATION_CARD,
} from '@/components/reader/publications.styles';
import { formatPostDate } from '@/components/reader/reader-format';
import { SUMMARY_KIND_OPTIONS, pinnedKindOf, summaryKindLabel } from '@/lib/reader/kinds';
import { settle } from '@/lib/settle';
import { useReaderSettingsActions } from '@/lib/stores/reader-settings-store';
import type { ReaderPublicationListItem } from '@/lib/types';
import { cn } from '@/lib/utils';

/** The kind picker's entries — each one says what its choice does, as the chip promises. */
const KIND_OPTIONS = SUMMARY_KIND_OPTIONS.map((option) => ({
  value: option.value,
  label: (
    <span className="flex flex-col">
      <span className="text-card-foreground">{option.label}</span>
      <span className="text-[11px] text-muted-foreground touch:text-xs">{option.description}</span>
    </span>
  ),
}));

/**
 * One roster card: the name (editable), the provenance chip, the kind chip, the pause toggle, the
 * handle line with its newest post, and a note. A feed's card wears a `feed` chip where a sender
 * shows its provenance, its URL and last check where a sender shows its handle, and — while the
 * feed is failing — an amber line saying what failed and since when. The kind chip sets which question the summariser
 * asks of this publication's posts — Auto-pick decides post by post; a choice saves at once and applies to the next summary, never to
 * one already written. A paused card wears {@link PAUSED_CARD} — still fully legible,
 * visibly out of rotation, mirroring the comms settings surfaces' own pruned-card treatment.
 */
export function PublicationCard({
  publication,
  now,
}: {
  publication: ReaderPublicationListItem;
  now: Date;
}) {
  const { rename, setEnabled, setNotes, setKind } = useReaderSettingsActions();
  const kind = pinnedKindOf(publication);
  const feed = isFeed(publication);
  const failure = feed ? feedFailureLine(publication, now) : undefined;

  return (
    <li className={cn(PUBLICATION_CARD, !publication.enabled && PAUSED_CARD)}>
      {/* The name keeps its full width as its flex basis, so when it can't share the line the
          controls wrap — as one group — to a second row instead of squeezing or clipping it. The
          grow weights do the alignment: sharing a line, the name takes (nearly) all the spare
          room and the controls sit flush right; wrapped, the group is alone on its row, stretches
          to fill it, and its controls start at the left, under the name. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 shrink basis-auto grow-[999]">
          <EditableTextField
            value={publication.name}
            label={`Edit name for ${publication.name}`}
            inputClassName="text-sm font-medium"
            onSave={async (next) => {
              await rename(publication.id, next);
            }}
          >
            <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] text-foreground">
              {publication.name}
            </span>
          </EditableTextField>
        </div>

        <div className="flex grow items-center gap-2">
          <Badge variant="muted">{feed ? 'feed' : publication.source}</Badge>

          <PickerChip
            value={kind}
            options={KIND_OPTIONS}
            onSelect={(next) => {
              const picked = SUMMARY_KIND_OPTIONS.find((option) => option.value === next);
              if (picked === undefined || picked.value === kind) return;
              void settle(setKind(publication.id, picked.value));
            }}
            contentClassName={KIND_PICKER}
            trigger={
              <Badge
                asButton
                variant="muted"
                interactive
                aria-label={`Summary type for ${publication.name}: ${summaryKindLabel(kind)}`}
                className={KIND_CHIP}
              >
                {summaryKindLabel(kind)}
                <ChevronDown size={12} aria-hidden="true" />
              </Badge>
            }
          />

          <ToggleButton
            pressed={publication.enabled}
            onToggle={() => {
              void settle(setEnabled(publication.id, !publication.enabled));
            }}
            title={feed ? FEED_TOGGLE_TITLE : SENDER_TOGGLE_TITLE}
          >
            {publication.enabled ? 'Enabled' : 'Paused'}
          </ToggleButton>
        </div>
      </div>

      <p className="text-xs break-all text-muted-foreground">
        {feed ? (
          feedSubline(publication, now)
        ) : (
          <>
            {publication.handle} ·{' '}
            {publication.last_post_at === null
              ? 'no posts yet'
              : `last post ${formatPostDate(publication.last_post_at, now)}`}
          </>
        )}
      </p>

      {failure !== undefined && <p className={FEED_FAILURE_LINE}>{failure}</p>}

      <InlineNoteField
        value={publication.notes}
        emptyLabel="Add a note"
        placeholder="Add a note"
        editLabel={`Edit note for ${publication.name}`}
        onSave={async (next) => {
          await setNotes(publication.id, next);
        }}
      />
    </li>
  );
}
