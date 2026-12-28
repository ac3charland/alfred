'use client';

import { Check, ChevronRight } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { CheckboxButton } from '@/components/atoms/checkbox-button';
import { IconButton } from '@/components/atoms/icon-button';
import { CascadeModal } from '@/components/tasks/cascade-modal';
import { DueDateChip } from '@/components/tasks/due-date-chip';
import { PriorityChip } from '@/components/tasks/priority-chip';
import {
  checkboxIncompleteClass,
  checkboxSizeClass,
  chevronButtonClass,
  chevronIconClass,
} from '@/components/tasks/task-row.styles';
import { TypeGlyph } from '@/components/tasks/type-glyph';
import { useDueDateEditing } from '@/components/tasks/use-due-date-editing';
import { useIndentation } from '@/lib/hooks/use-indentation';
import { useNavigateToTask } from '@/lib/hooks/use-navigate-to-task';
import type { TaskPriority } from '@/lib/priority';
import { useTaskActions, useTasks } from '@/lib/stores/tasks-store';
import { taskDestination } from '@/lib/tasks/task-location';
import type { ItemNode } from '@/lib/tree';
import { getDescendantIds, hasActiveDescendant } from '@/lib/tree';
import { isPlainLeftClick } from '@/lib/ui/plain-click';
import { cn } from '@/lib/utils';

/**
 * One row of a **triage list** — the cross-cutting views (By Priority, Today) that gather tasks
 * from every folder into a single ranked list. A normal, actionable task component rather than a
 * read-only index entry: it carries a completion checkbox (opening the cascade modal when the
 * task hides active subtasks) and — when it has subtasks — an expand chevron that reveals them,
 * recursively, each rendered by this same component. The right-hand task-row affordances
 * (add-subtask, the ⋯ menu) are deliberately omitted: a triage list is for working the list down
 * and ticking things off, not for restructuring.
 *
 * The title stays a real `<a href>` that jumps to the task in its containing view and rings it
 * there via {@link useNavigateToTask}, so ⌘/middle-clicks still open a new tab. The priority
 * chip opens its own picker to re-prioritise in place; an unprioritised row shows the view's
 * `priorityPrompt` (By Priority's "Set priority") or nothing at all (Today — ALF-349).
 * Only a depth-0 row shows the folder/Inbox label — subtasks share their root's bucket.
 *
 * Below `md` the meta (due, priority, folder) drops to a second line under the title, so a phone
 * gives the title the row's full width instead of squeezing it beside the chips (ALF-349).
 *
 * Must be mounted under a `TasksProvider` (the shell-seeded store).
 */
export function TriageRow({
  node,
  depth,
  folderName,
  showCompleted,
  priorityPrompt,
}: {
  node: ItemNode;
  depth: number;
  /** The containing folder/Inbox label — only supplied (and shown) at the top level. */
  folderName?: string;
  showCompleted: boolean;
  /** The muted chip an unprioritised row shows; omit to show nothing until a level is set. */
  priorityPrompt?: string | undefined;
}) {
  const { completeTask, uncompleteTask, updateTask } = useTaskActions();
  const allTasks = useTasks();
  const { selectDueDate, clearDueDate, setDueTime } = useDueDateEditing(node);
  const navigateToTask = useNavigateToTask();
  const [isExpanded, setIsExpanded] = React.useState(false);
  const [showCascadeModal, setShowCascadeModal] = React.useState(false);

  const isTask = node.item_type === 'task';
  const isCompleted = node.status === 'completed';
  const { rowLeft } = useIndentation(depth);

  // Completed subtasks are hidden alongside completed top-level tasks (the view-wide toggle), so
  // a parent whose only children are done shows no chevron until "Show completed" is on.
  const visibleChildren = showCompleted
    ? node.children
    : node.children.filter((child) => child.status === 'active');
  const hasChildren = visibleChildren.length > 0;

  // Each meta piece renders only when it has something to say, and the wrapper only when one
  // does — an empty wrapper would add a blank second line on a phone.
  const showDue = isTask && Boolean(node.due_date);
  const showPriority = isTask && (node.priority != null || priorityPrompt !== undefined);
  const hasMeta = showDue || showPriority || folderName !== undefined;

  const href = React.useMemo(() => taskDestination(node, allTasks), [node, allTasks]);

  const handlePriorityChange = (next: TaskPriority | null) => {
    void updateTask(node.id, { priority: next }).catch(() => {
      // The store already rolled the row back.
    });
  };

  const handleToggleComplete = () => {
    if (isCompleted) {
      void uncompleteTask(node.id).catch(() => {
        // The store already restored the row.
      });
      return;
    }
    // Warn before sweeping still-active subtasks complete (spec §3.6); skip the modal when the
    // cascade would change nothing (no subtasks, or every descendant already done — ALF-73).
    if (hasActiveDescendant(node)) {
      setShowCascadeModal(true);
      return;
    }
    void completeTask(node.id).catch(() => {
      // The store already restored the row.
    });
  };

  const handleCascadeConfirm = () => {
    setShowCascadeModal(false);
    void completeTask(node.id).catch(() => {
      // The store already restored the row.
    });
  };

  return (
    <li className={depth === 0 ? 'rounded-lg border border-border bg-surface' : 'list-none'}>
      <div
        className="flex items-start gap-2 rounded-lg py-2 pr-3 touch:min-h-11 md:items-center transition-colors duration-100 hover:bg-secondary/30 motion-reduce:transition-none"
        style={{ paddingLeft: rowLeft }}
      >
        {/* Expand/collapse — only for a row that actually has visible subtasks; otherwise an
            invisible spacer keeps every title aligned down the list. */}
        {hasChildren ? (
          <IconButton
            size="sm"
            onClick={() => {
              setIsExpanded((open) => !open);
            }}
            aria-label={isExpanded ? 'Collapse subtasks' : 'Expand subtasks'}
            aria-expanded={isExpanded}
            className={chevronButtonClass}
          >
            <ChevronRight
              size={14}
              className={cn(chevronIconClass, 'h-3.5 w-3.5', isExpanded && 'rotate-90')}
            />
          </IconButton>
        ) : (
          // Dropped on a phone, where the title wants the width.
          <span className={cn('h-5 w-5 max-md:hidden', chevronButtonClass)} aria-hidden="true" />
        )}

        {/* Completion checkbox — task-only; a non-task row keeps a spacer so titles stay aligned,
            which touch fills with the row's type glyph (and drops for an unclassified row). */}
        {isTask ? (
          <CheckboxButton
            onClick={handleToggleComplete}
            aria-label={
              isCompleted ? `Mark "${node.title}" active` : `Mark "${node.title}" complete`
            }
            className={cn(
              checkboxSizeClass,
              isCompleted ? 'bg-accent-teal border-accent-teal' : checkboxIncompleteClass,
            )}
          >
            {isCompleted && (
              <Check size={10} className="h-2.5 w-2.5 text-background" strokeWidth={3} />
            )}
          </CheckboxButton>
        ) : (
          <span
            className={cn(
              checkboxSizeClass,
              'flex shrink-0 items-center justify-center',
              node.item_type === 'unclassified' && 'max-md:hidden',
            )}
          >
            <TypeGlyph
              itemType={node.item_type}
              className="hidden h-4 w-4 text-muted-foreground touch:block"
            />
          </span>
        )}

        <div className="relative flex min-w-0 flex-1 flex-col gap-1 touch:gap-3 md:flex-row md:items-center md:gap-2">
          <a
            href={href}
            onClick={(event_) => {
              // Let the browser handle a modified/middle click (new tab); hijack only a plain click.
              if (!isPlainLeftClick(event_)) return;
              event_.preventDefault();
              navigateToTask(node.id, href);
            }}
            className={cn(
              // Mobile: a 24px line box so the title centres on the 24px checkbox it is top-aligned with.
              'min-w-0 truncate rounded-sm text-sm leading-6 transition-colors duration-100 md:flex-1 md:leading-5',
              'hover:text-accent-teal focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-teal motion-reduce:transition-none',
              // Touch: two lines, and the whole content column follows the link.
              'touch:line-clamp-2 touch:whitespace-normal touch:[overflow-wrap:anywhere]',
              "touch:after:absolute touch:after:inset-0 touch:after:content-['']",
              isCompleted ? 'text-muted-foreground line-through' : 'text-foreground',
            )}
          >
            {node.title}
          </a>

          {hasMeta && (
            // The chips are lifted above the stretched link; the rest of the line follows it.
            <div className="flex min-w-0 items-center gap-2 touch:[&_button]:relative">
              {isTask && node.due_date && (
                <DueDateChip
                  dueDate={node.due_date}
                  dueTime={node.due_time}
                  onSelect={(iso) => {
                    void selectDueDate(iso);
                  }}
                  onClear={() => {
                    void clearDueDate();
                  }}
                  onSetTime={(time) => {
                    void setDueTime(time);
                  }}
                />
              )}

              {showPriority && (
                <PriorityChip
                  priority={node.priority}
                  emptyLabel={priorityPrompt}
                  menuAlign="end"
                  onChange={handlePriorityChange}
                />
              )}

              {folderName !== undefined && (
                <span className="min-w-0 truncate text-xs text-muted-foreground md:w-20 md:shrink-0 md:text-right">
                  {folderName}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {hasChildren && (
        <AnimatedHeightCollapse open={isExpanded}>
          <ul aria-label="Subtasks" className="pb-1">
            {visibleChildren.map((child) => (
              <TriageRow
                key={child.id}
                node={child}
                depth={depth + 1}
                showCompleted={showCompleted}
                priorityPrompt={priorityPrompt}
              />
            ))}
          </ul>
        </AnimatedHeightCollapse>
      )}

      <CascadeModal
        open={showCascadeModal}
        onOpenChange={setShowCascadeModal}
        taskTitle={node.title}
        subtaskCount={getDescendantIds(node).length}
        onConfirm={handleCascadeConfirm}
        isPending={false}
      />
    </li>
  );
}
