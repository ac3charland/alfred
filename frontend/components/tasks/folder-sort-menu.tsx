'use client';

import * as React from 'react';

import { SortMenu } from '@/components/atoms/sort-menu';
import { DEFAULT_TASK_SORT, TASK_SORT_OPTIONS, type TaskSortMode } from '@/lib/tasks/task-sort';

export interface FolderSortMenuProperties {
  /** The ordering the folder is showing. */
  value: TaskSortMode;
  /** Switch the folder to another ordering. */
  onChange: (next: TaskSortMode) => void;
}

/**
 * The folder header's "Sort by" control: the shared `SortMenu` over the two task orderings
 * (Priority / Due date). Sits beside Collapse-all in the same header cluster.
 */
export function FolderSortMenu({ value, onChange }: FolderSortMenuProperties) {
  return (
    <SortMenu
      options={TASK_SORT_OPTIONS}
      value={value}
      defaultValue={DEFAULT_TASK_SORT}
      onChange={onChange}
    />
  );
}
