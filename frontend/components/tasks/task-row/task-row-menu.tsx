'use client';

import { ArrowDown, ArrowUp, MoreHorizontal, Plus, SendHorizontal } from 'lucide-react';
import * as React from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';
import {
  DropdownMenuSelectSub,
  SubTriggerContent,
} from '@/components/atoms/dropdown-menu-select-sub';
import { IconButton } from '@/components/atoms/icon-button';
import { PickerSheet, SheetOptionList } from '@/components/atoms/picker-sheet';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/atoms/popover';
import { DueDatePicker } from '@/components/tasks/due-date-picker';
import type { RowMetaEditing } from '@/components/tasks/task-row/row-meta-cluster';
import {
  CUSTOM_DATE,
  type RowMenuField,
  useRowMenuFields,
} from '@/components/tasks/task-row/task-row-menu-fields';
import { normalizeDueTime } from '@/lib/date-utils';
import { TOUCH_QUERY, useMediaQuery } from '@/lib/hooks/use-media-query';
import type { ClassifyTarget } from '@/lib/stores/tasks-store';
import type { RowDispatchAction } from '@/lib/tasks/dispatch';
import type { ItemNode } from '@/lib/tree';
import { isTempId } from '@/lib/tree';
import type { Folder } from '@/lib/types';

interface TaskRowMenuProperties {
  /** The row itself — the menu derives its own pure shape gates (root, childless, temp id). */
  node: ItemNode;
  /**
   * True when the row's type may change: a top-level row with no subtasks. The SHAPE half of
   * Classify as…'s gate — `isInboxRow` below is the other half. The dangerous flip is a
   * PARENT's, which nothing below the UI catches; see useTaskRowFlags.
   */
  canChangeType: boolean;
  /** True for a `task` row (Due date / Priority are task-only, as the DB CHECK has it). */
  isTask: boolean;
  /** True for a code row (its subtask affordance is "Add story"). */
  isCode: boolean;
  /** May host subtasks (any task, or a code root) — offers the mobile Add subtask/story item. */
  canAddSubtask: boolean;
  /**
   * True inside the Completed view, where the folder label stays off: the row's context label
   * already names where the item lives (the same rule the row's folder chip follows).
   */
  isCompletedView: boolean;
  /**
   * True for a top-level row still in the Inbox — not yet dispatched (to a folder or the code
   * factory) and not a Completed-view history row. The OTHER half of Classify as…'s gate: once
   * a row has left the Inbox its type is settled along with everything else about it, so a
   * mis-triage is only fixable while the row is still sitting in the Inbox waiting on Dispatch.
   */
  isInboxRow: boolean;
  /**
   * What Dispatch would do on this row, or `null` when the row offers no Dispatch at all — a
   * subtask (residency travels with its root), a row that has already left the Inbox, or a
   * history row in the Completed view.
   */
  dispatch: RowDispatchAction | null;
  /** The folders the row can be labelled with or moved into. */
  folders: readonly Folder[];
  /**
   * True once the row has left the Inbox — only then does "Move to…" render. Inside the Inbox
   * a folder is a LABEL you set on the chip and act on with Dispatch, not a move.
   */
  canMoveToFolder: boolean;
  /** True for an active subtask not already at the top of its sibling group (offers "Move up"). */
  canMoveUp: boolean;
  /** True for an active subtask not already at the bottom of its sibling group (offers "Move down"). */
  canMoveDown: boolean;
  /** Reorder the subtask up one slot among its siblings (ALF-117). */
  onMoveUp: () => void;
  /** Reorder the subtask down one slot among its siblings (ALF-117). */
  onMoveDown: () => void;
  /** Open the row's inline add-subtask field (the leading, mobile-only entry — see ALF-118). */
  onAddSubtask: () => void;
  /** Open the inline title editor — the only rename path on touch, which has no double-click. */
  onRename: () => void;
  /** Open the row's inline detail panel (the primary, leading entry). */
  onOpenDetails: () => void;
  onClassify: (itemType: ClassifyTarget) => void;
  /**
   * Send this row where its labels already say it goes (ALF-185). The row picks the path from
   * the same `dispatch` action rendered here: the residency write / factory gate, or the epic
   * conversion for a code parent.
   */
  onDispatch: () => void;
  onMoveToFolder: (targetFolderId?: string) => void;
  onDelete: () => void;
  /** The ⋯ button, for the delete confirm and the picker sheet to hand focus back to. */
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  /**
   * The label writes, the same bundle `RowMetaCluster` takes — one set of handlers, one store
   * action per field, whichever surface the value is edited from.
   */
  editing: RowMetaEditing;
}

/**
 * The task row's "More actions" dropdown. **"Open details" leads** (teal, the primary action —
 * it's how the detail is reached now), then a divider. On touch a row that may host subtasks
 * shows **"Add subtask"** (or **"Add story"** on a code root) just below that divider — the
 * inline "+" button is desktop-only, so the affordance collapses into this menu (ALF-118), as
 * does **"Rename"**, since touch has no double-click. Then the triage pair, in the
 * order the Inbox is worked: **the label group** sets the labels, **Dispatch** acts on them —
 * one entry for every destination (a folder, the factory, a new epic), disabled with the
 * blocker as its hint until the labels are complete (ALF-185).
 *
 * The label group is what a row's type has to say about it, so it is per-type — Due date / Priority
 * / Folder for a task, Project / Epic for a code story, nothing for an unclassified, knowledge,
 * research or article row. **Classify as…** sits ALONGSIDE it (ALF-253), not in its place: reclassifying a mis-triaged
 * row is an ordinary Inbox correction, and `classifyItem`'s `classifyPatch` already drops exactly
 * the fields the new type forbids (a task's due date/recurrence, a code row's project/epic hints,
 * every label on an idea, a research question or an article) in the same write — so nothing is silently stranded by the flip. It is
 * gated to an **Inbox row** (`isInboxRow`) — once a row has left the Inbox (filed to a folder, sent
 * to the factory) or is Completed-view history, its type is settled along with the rest of it — AND
 * the SHAPE gate (`canChangeType`): a top-level row with no subtasks, since a parent's flip is the
 * one `enforce_subtask_shape` can't catch. A row still carrying a temp id shows neither the label
 * group nor Classify as…: a PATCH by that id would 400 and roll back, so every entry here waits out
 * the reconcile.
 *
 * A row that has already left the Inbox offers **Move to…** in place of the Folder submenu — the
 * only place a folder is a move rather than a label. Finally a destructive Delete below a
 * divider. Every conditional stays encapsulated here (and in `useRowMenuFields`) so the row body
 * composes the menu without restating them.
 *
 * Every entry that leads on to a list opens a submenu with a mouse. A touch device has no room
 * beside the menu for one, so there the entry closes the menu and raises a bottom sheet.
 */
export function TaskRowMenu({
  node,
  canChangeType,
  isTask,
  isCode,
  canAddSubtask,
  isCompletedView,
  isInboxRow,
  dispatch,
  folders,
  canMoveToFolder,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onAddSubtask,
  onRename,
  onOpenDetails,
  onClassify,
  onDispatch,
  onMoveToFolder,
  onDelete,
  triggerRef,
  editing,
}: TaskRowMenuProperties) {
  const isTouch = useMediaQuery(TOUCH_QUERY);
  const [calendarOpen, setCalendarOpen] = React.useState(false);
  // "Custom… was picked" — read by the menu's own close, which is when the calendar opens.
  const calendarPending = React.useRef(false);
  // Likewise "Rename": the editor takes focus, which the closing menu would take back.
  const renamePending = React.useRef(false);
  // And a touch entry that leads to a sheet: the closing menu still holds the page modal.
  const sheetPending = React.useRef<RowMenuField['key'] | null>(null);
  // Which field the sheet shows and whether it is open are separate, so the sheet keeps its
  // content while it fades out.
  const [sheetKey, setSheetKey] = React.useState<RowMenuField['key'] | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  // "Custom…" swaps the sheet's due-date list for the calendar in place.
  const [sheetCalendar, setSheetCalendar] = React.useState(false);

  const isSaving = isTempId(node.id);
  const currentDue = node.due_date === null ? null : node.due_date.slice(0, 10);

  const fields = useRowMenuFields({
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
    onCustomDate: () => {
      // Not `setCalendarOpen(true)` here: the menu is still tearing down, and its focus
      // restoration lands outside the just-mounted popover, which dismisses itself. Hand the
      // open to `onCloseAutoFocus` below instead.
      if (isTouch) setSheetCalendar(true);
      else calendarPending.current = true;
    },
  });
  const sheetField = fields.find((field) => field.key === sheetKey && field.disabled !== true);
  // The row changed under an open sheet and no longer offers its field: nothing left to pick.
  if (sheetOpen && sheetField === undefined) setSheetOpen(false);

  const closeSheet = () => {
    setSheetOpen(false);
  };

  const fieldEntry = (field: RowMenuField) =>
    isTouch ? (
      <DropdownMenuItem
        key={field.key}
        disabled={field.disabled === true}
        title={field.disabled === true ? field.disabledHint : undefined}
        aria-haspopup="dialog"
        className="justify-between"
        onSelect={() => {
          sheetPending.current = field.key;
        }}
      >
        <SubTriggerContent
          label={field.label}
          disabled={field.disabled === true}
          {...(field.disabledHint !== undefined && { hint: field.disabledHint })}
        />
      </DropdownMenuItem>
    ) : (
      <DropdownMenuSelectSub
        key={field.key}
        label={field.label}
        value={field.value}
        options={field.options}
        disabled={field.disabled === true}
        {...(field.disabledHint !== undefined && { hint: field.disabledHint })}
        {...(field.separatorAfter !== undefined && { separatorAfter: field.separatorAfter })}
        onSelect={field.onSelect}
        truncateLabels={field.truncateLabels === true}
      />
    );

  return (
    <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* The calendar the Due-date submenu's "Custom…" opens is anchored to this same
            button: the menu closes on select, so the popover cannot live inside it. */}
          <PopoverAnchor asChild>
            <IconButton ref={triggerRef} size="md" aria-label="More actions">
              {/* Enlarged glyph on touch. */}
              <MoreHorizontal size={14} className="h-3.5 w-3.5 touch:h-[18px] touch:w-[18px]" />
            </IconButton>
          </PopoverAnchor>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (renamePending.current) {
              renamePending.current = false;
              event.preventDefault();
              onRename();
              return;
            }
            const pending = sheetPending.current;
            if (pending !== null) {
              sheetPending.current = null;
              event.preventDefault();
              setSheetKey(pending);
              setSheetCalendar(false);
              setSheetOpen(true);
              return;
            }
            if (!calendarPending.current) return;
            calendarPending.current = false;
            // The menu is done closing, so this is the moment the calendar can take the
            // surface. Suppressing the menu's own focus return is the load-bearing half: left
            // to run, it moves focus to the ⋯ button — outside the popover — and Radix reads
            // that as an outside interaction and closes the calendar the frame it appears.
            event.preventDefault();
            setCalendarOpen(true);
          }}
        >
          {/* Open details — the primary action, highlighted teal. Opens the inline detail panel
            with the auto-saving Due / Repeat / Priority chips and the notes editor. */}
          <DropdownMenuItem
            onSelect={onOpenDetails}
            className="font-semibold text-accent-teal focus:text-accent-teal data-[highlighted]:bg-accent-teal/10"
          >
            Open details
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          {/* Add subtask / Add story — touch-only: the inline "+" button is hidden on touch,
            so its affordance lives here, below the divider under "Open details"
            (ALF-118). Rows that may host subtasks only — a code CHILD never shows it (1-deep). */}
          {canAddSubtask && (
            <DropdownMenuItem className="hidden touch:flex" onSelect={onAddSubtask}>
              <Plus size={16} className="text-muted-foreground" />
              {isCode ? 'Add story' : 'Add subtask'}
            </DropdownMenuItem>
          )}

          {!isSaving && (
            <DropdownMenuItem
              className="hidden touch:flex"
              onSelect={() => {
                renamePending.current = true;
              }}
            >
              Rename
            </DropdownMenuItem>
          )}

          {/* Move up / Move down — reorder an active subtask among its siblings (ALF-117). The
            deterministic, keyboard/screen-reader-friendly path (the gap-drop gesture is
            pointer-only). Each item is hidden at the end of the group it can't move toward, and
            the whole group is absent on roots and in the Completed view (both flags false). */}
          {(canMoveUp || canMoveDown) && (
            <>
              {canMoveUp && (
                <DropdownMenuItem onSelect={onMoveUp}>
                  <ArrowUp size={16} className="text-muted-foreground" />
                  Move up
                </DropdownMenuItem>
              )}
              {canMoveDown && (
                <DropdownMenuItem onSelect={onMoveDown}>
                  <ArrowDown size={16} className="text-muted-foreground" />
                  Move down
                </DropdownMenuItem>
              )}
            </>
          )}

          {/* The lists, each a submenu or (on touch) an entry that opens a sheet. Due date is
            presets plus "Custom…", not a calendar grid: a 7-column grid inside a submenu breaks
            Radix's roving focus (arrows move between items, not cells). */}
          {fields.filter((field) => field.key !== 'move').map((field) => fieldEntry(field))}

          {/* Dispatch — one entry for every destination: the row's labels name where it goes (a
            task to its folder, a code story through the factory gate, a code parent into a new
            epic, an idea to the wiki, a question to research, an article to the Reader). Always rendered on an Inbox row, disabled while the labels
            are incomplete with the blocker itself as the hint — the same words the bulk bar's
            readiness line uses. The "…" appears only when a dialog will open (a code parent with
            no project). */}
          {dispatch !== null && (
            <DropdownMenuItem
              disabled={dispatch.kind === 'blocked'}
              title={dispatch.kind === 'blocked' ? `Not ready — ${dispatch.blocker}` : undefined}
              onSelect={onDispatch}
            >
              <SendHorizontal size={16} className="text-muted-foreground" />
              {dispatch.kind === 'epic' && dispatch.opensDialog ? 'Dispatch…' : 'Dispatch'}
            </DropdownMenuItem>
          )}

          {/* Move to folder — below Dispatch, unlike the label fields above it. */}
          {fields.filter((field) => field.key === 'move').map((field) => fieldEntry(field))}

          <DropdownMenuSeparator />

          {/* Delete */}
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* The "Custom…" due-date picker, anchored to the ⋯ button the menu just closed over. */}
      <PopoverContent align="end">
        <DueDatePicker
          dueDate={currentDue}
          dueTime={normalizeDueTime(node.due_time)}
          onSelect={(iso) => {
            editing.onSelectDueDate(iso);
            setCalendarOpen(false);
          }}
          onClear={() => {
            editing.onClearDueDate();
            setCalendarOpen(false);
          }}
          onSetTime={editing.onSetDueTime}
        />
      </PopoverContent>

      {sheetKey !== null && (
        <PickerSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title={sheetField?.title ?? ''}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          {sheetKey === 'due' && sheetCalendar ? (
            <DueDatePicker
              fill
              dueDate={currentDue}
              dueTime={normalizeDueTime(node.due_time)}
              onSelect={(iso) => {
                editing.onSelectDueDate(iso);
                closeSheet();
              }}
              onClear={() => {
                editing.onClearDueDate();
                closeSheet();
              }}
              onSetTime={editing.onSetDueTime}
            />
          ) : (
            sheetField !== undefined && (
              <SheetOptionList
                options={sheetField.options}
                value={sheetField.value}
                separatorAfter={sheetField.separatorAfter}
                onSelect={(value) => {
                  sheetField.onSelect(value);
                  // "Custom…" swaps the list for the calendar, so the sheet stays.
                  if (value !== CUSTOM_DATE) closeSheet();
                }}
              />
            )
          )}
        </PickerSheet>
      )}
    </Popover>
  );
}
