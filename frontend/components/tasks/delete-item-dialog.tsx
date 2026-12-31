'use client';

import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { DialogDescription, DialogTitle, FormDialog } from '@/components/atoms/dialog';

/**
 * The confirm before an Inbox item (or one of its subtasks) is deleted: the item named, and
 * what goes with it counted, because delete is permanent and takes the whole subtree.
 *
 * Focus lands on Cancel, so a stray Return never destroys the row.
 */
export function DeleteItemDialog({
  open,
  onOpenChange,
  title,
  subtaskCount,
  isCode,
  onConfirm,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Every descendant, at any depth and in any status. */
  subtaskCount: number;
  /** A code item's children are its stories. */
  isCode: boolean;
  onConfirm: () => void;
  /** Where focus goes when the dialog closes: the control whose menu opened it. */
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  const noun = isCode ? 'story' : 'subtask';
  const nouns = isCode ? 'stories' : 'subtasks';

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenAutoFocus={(event_) => {
        event_.preventDefault();
        cancelRef.current?.focus();
      }}
      onCloseAutoFocus={(event_) => {
        event_.preventDefault();
        returnFocusRef?.current?.focus();
      }}
    >
      {/* An Inbox title is raw captured text: it can run to paragraphs, or be one long URL. */}
      <DialogTitle className="line-clamp-3 text-base font-semibold [overflow-wrap:anywhere] text-foreground">
        Delete “{title}”?
      </DialogTitle>
      <DialogDescription className="mt-2 text-sm text-muted-foreground">
        {subtaskCount > 0 &&
          `Its ${String(subtaskCount)} ${
            subtaskCount === 1 ? `${noun} is` : `${nouns} are`
          } deleted with it. `}
        This can’t be undone.
      </DialogDescription>

      <div className="mt-6 flex justify-end gap-3">
        <Button
          variant="outline"
          size="sm"
          ref={cancelRef}
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Cancel
        </Button>
        <Button variant="destructive" size="sm" onClick={onConfirm}>
          Delete
        </Button>
      </div>
    </FormDialog>
  );
}
