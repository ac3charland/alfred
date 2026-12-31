import * as React from 'react';

import type { PickerChipOption } from '@/components/atoms/picker-chip';
import type { RowMetaEditing } from '@/components/tasks/task-row/row-meta-cluster';
import { activeEpicsForProject } from '@/lib/code/epics';
import { addDays, todayISODate } from '@/lib/date-utils';
import { PRIORITY_OPTIONS, isPriorityLevel } from '@/lib/priority';
import { useEpics, useProjects } from '@/lib/stores/code-store';
import { useInstapaperConfigured } from '@/lib/stores/instapaper-config';
import { useResearchConfigured } from '@/lib/stores/research-config';
import type { ClassifyTarget } from '@/lib/stores/tasks-store';
import { useWikiConfig } from '@/lib/stores/wiki-store';
import {
  epicOptions,
  folderOptions,
  priorityOptions,
  projectOptions,
} from '@/lib/tasks/label-options';
import { isDispatched } from '@/lib/tasks/residency';
import type { ItemNode } from '@/lib/tree';
import { isTempId } from '@/lib/tree';
import type { Folder } from '@/lib/types';

/** The Epic field's blocker, verbatim from the Epic chip so the two surfaces never drift. */
const EPIC_NEEDS_PROJECT_HINT = 'Pick a project first';

/** The Due-date field's sentinel value: "open the calendar", not a date. */
export const CUSTOM_DATE = 'custom';

/** One list a row's ⋯ menu leads to: a submenu with a mouse, a bottom sheet on touch. */
export interface RowMenuField {
  key: 'due' | 'priority' | 'folder' | 'project' | 'epic' | 'classify' | 'move';
  /** The menu entry's label, e.g. "Priority…". */
  label: string;
  /** The sheet's heading. */
  title: string;
  options: readonly PickerChipOption[];
  /** The ticked value: `null` ticks the clear entry, `undefined` nothing. */
  value: string | null | undefined;
  separatorAfter?: number;
  disabled?: boolean;
  /** Why the entry is disabled. */
  disabledHint?: string;
  /** The desktop submenu cuts long names off; the touch sheet always wraps them. */
  truncateLabels?: boolean;
  onSelect: (value: string | null) => void;
}

interface RowMenuFieldsInput {
  node: ItemNode;
  /** The row's type may change (a childless root): the shape half of Classify as…'s gate. */
  canChangeType: boolean;
  isTask: boolean;
  isCode: boolean;
  /** Inside the Completed view, where the folder label stays off. */
  isCompletedView: boolean;
  /** A top-level row still in the Inbox: the other half of Classify as…'s gate. */
  isInboxRow: boolean;
  folders: readonly Folder[];
  /** The row has left the Inbox, so a folder is somewhere to move it rather than a label. */
  canMoveToFolder: boolean;
  onClassify: (itemType: ClassifyTarget) => void;
  onMoveToFolder: (targetFolderId?: string) => void;
  editing: RowMetaEditing;
  /** "Custom…" was picked: the surface showing the list has to produce a calendar. */
  onCustomDate: () => void;
}

/**
 * The lists a row's ⋯ menu offers, in menu order, each with its gate, options, ticked value and
 * write. The desktop submenus and the touch sheets both read this, so they can't drift.
 *
 * Each label field is gated on its own domain rule rather than a blanket type check — the same
 * rules `dispatchReadiness` names as blockers, so the cue, the hint and the fix share one
 * vocabulary. A row still carrying a temp id offers none of them: a write keyed by it would 400
 * and roll back, leaving a bare failure toast after a pick that looked fine. Move to… is the
 * exception, and is the menu's to place after Dispatch.
 */
export function useRowMenuFields({
  node,
  canChangeType,
  isTask,
  isCode,
  isCompletedView,
  isInboxRow,
  folders,
  canMoveToFolder,
  onClassify,
  onMoveToFolder,
  editing,
  onCustomDate,
}: RowMenuFieldsInput): RowMenuField[] {
  const projects = useProjects();
  const epics = useEpics();
  // Knowledge is a destination only where the wiki can take it: on an instance with no writer
  // an idea classified here could never be dispatched.
  const { writable: wikiWritable } = useWikiConfig();
  // Research is a destination only where the Routine can be fired, for the same reason.
  const researchConfigured = useResearchConfigured();
  // And Article only where Instapaper can take the link.
  const instapaperConfigured = useInstapaperConfigured();

  const isRoot = node.parent_id === null;
  const isChildless = node.children.length === 0;
  const isSaving = isTempId(node.id);

  // `due_date` is a `timestamptz`, so a reconciled row carries `2026-09-04T00:00:00+00:00`.
  // Normalise to the calendar date once: it is what a preset is ticked against, and the only
  // form `addDays` accepts (a raw timestamp splits into NaN and throws).
  const currentDue = node.due_date === null ? null : node.due_date.slice(0, 10);

  // Built here, not at module scope: at module scope `today` freezes at first import, so the
  // presets would go stale after midnight in a long-lived tab.
  const dueOptions = React.useMemo<PickerChipOption[]>(() => {
    const today = todayISODate();
    return [
      { value: today, label: 'Today' },
      { value: addDays(today, 1), label: 'Tomorrow' },
      { value: addDays(today, 7), label: 'Next week' },
      // "No due date" only when there is one to clear — its handler already no-ops otherwise.
      ...(currentDue === null ? [] : [{ value: null, label: 'No due date' }]),
      { value: CUSTOM_DATE, label: 'Custom…' },
    ];
  }, [currentDue]);

  const fields: RowMenuField[] = [];

  if (!isSaving && isTask) {
    fields.push(
      {
        key: 'due',
        label: 'Due date…',
        title: 'Due date',
        value: currentDue ?? undefined,
        options: dueOptions,
        separatorAfter: 2,
        onSelect: (value) => {
          if (value === CUSTOM_DATE) onCustomDate();
          // Clearing routes through the clear path, not `onSelectDueDate(null)`: a due date
          // carries any recurrence rule, which has nowhere to anchor without one.
          else if (value === null) editing.onClearDueDate();
          else editing.onSelectDueDate(value);
        },
      },
      {
        key: 'priority',
        label: 'Priority…',
        title: 'Priority',
        value: isPriorityLevel(node.priority) ? node.priority : null,
        options: priorityOptions(),
        separatorAfter: 0,
        onSelect: (value) => {
          // Back through the level list rather than a cast: the list speaks in `string | null`,
          // and only a value that IS one of the levels may be written.
          editing.onChangePriority(PRIORITY_OPTIONS.find((o) => o.value === value)?.value ?? null);
        },
      },
    );
  }

  // The folder-as-LABEL case: a top-level, undispatched task. Once dispatched, "Move to…" owns
  // the folder (it is a move then, not a label) and two folder entries would be a puzzle; a
  // subtask's residency travels with its root; and in the Completed view the row's context
  // label owns "where this lives", so the chip refuses to draw there and the write would land
  // nowhere visible.
  if (!isSaving && isTask && isRoot && !isDispatched(node) && !isCompletedView) {
    fields.push({
      key: 'folder',
      label: 'Folder…',
      title: 'Folder',
      value: node.folder_id,
      options: folderOptions(folders, 'No folder'),
      onSelect: editing.onSetFolder,
    });
  }

  // The pre-factory project hint both code dispatch paths need (a story's factory gate, and an
  // epic-shaped row's conversion, whose dialog is "no project set").
  if (!isSaving && isCode && isRoot) {
    fields.push({
      key: 'project',
      label: 'Project…',
      title: 'Project',
      value: node.intended_project_id,
      options: projectOptions(projects, 'No project'),
      onSelect: editing.onSetProject,
    });
    // Only a code STORY carries an epic hint. A code root with children is an epic-in-waiting —
    // the conversion creates its epic — and a code child becomes a story under it and inherits
    // it. Disabled until there is a project to derive the epics from.
    if (isChildless) {
      fields.push({
        key: 'epic',
        label: 'Epic…',
        title: 'Epic',
        value: node.intended_epic_id,
        options: epicOptions(
          activeEpicsForProject(epics, node.intended_project_id),
          'No epic',
          node.intended_epic_id,
        ),
        disabled: node.intended_project_id === null,
        disabledHint: EPIC_NEEDS_PROJECT_HINT,
        onSelect: editing.onSetEpic,
      });
    }
  }

  // Classify as… sets or corrects the row's type (the single coherent classifyItem write, which
  // drops whatever the new type forbids in the same PATCH) — live whatever the current type,
  // since reclassifying a mis-triaged row is an ordinary correction. Gated on BOTH halves:
  // `isInboxRow` (once a row has left the Inbox its type is settled) and `canChangeType` (the
  // shape guard a parent's flip needs, which the DB can't enforce — and which keeps Knowledge,
  // Research and Article off anything but a childless root, the only shape the DB lets any of
  // them take). Unclassified is a starting state, not a destination.
  if (!isSaving && isInboxRow && canChangeType) {
    const targets: { value: ClassifyTarget; label: string }[] = [
      { value: 'task', label: 'Task' },
      { value: 'code', label: 'Code' },
      ...(wikiWritable ? [{ value: 'knowledge' as const, label: 'Knowledge' }] : []),
      ...(researchConfigured ? [{ value: 'research' as const, label: 'Research' }] : []),
      ...(instapaperConfigured ? [{ value: 'article' as const, label: 'Article' }] : []),
    ];
    fields.push({
      key: 'classify',
      label: 'Classify as…',
      title: 'Classify as',
      value: undefined,
      options: targets,
      onSelect: (value) => {
        const target = targets.find((t) => t.value === value);
        if (target !== undefined) onClassify(target.value);
      },
    });
  }

  // Dispatched rows only. Inside the Inbox the folder is a label the Folder field sets and
  // Dispatch acts on; once an item has left, this is how it changes folders or comes back.
  if (canMoveToFolder && folders.length > 0) {
    fields.push({
      key: 'move',
      label: 'Move to…',
      title: 'Move to',
      value: undefined,
      options: folderOptions(folders, 'Inbox'),
      truncateLabels: true,
      onSelect: (value) => {
        onMoveToFolder(value ?? undefined);
      },
    });
  }

  return fields;
}
