'use client';

import * as React from 'react';

import {
  type SearchResult,
  type SearchResults,
  buildResults,
  flattenResults,
  optionDomId,
} from '@/components/shell/search-results';
import { useNavigateToTask } from '@/lib/hooks/use-navigate-to-task';
import { useCodeStories, useFinishedStories } from '@/lib/stores/code-store';
import { useFolders } from '@/lib/stores/folders-store';
import { useSearch, useSearchActions } from '@/lib/stores/search-store';
import { useTasks } from '@/lib/stores/tasks-store';
import { ALL_PROJECTS, type LoadState } from '@/lib/stores/use-code-loads';
import { useWikiPages } from '@/lib/stores/wiki-store';

/**
 * The `md` breakpoint: at or above it the header field is the search surface, below it the
 * full-screen mobile sheet is. Each surface gates its results on this, so only one ever opens.
 */
export const DESKTOP_QUERY = '(min-width: 768px)';

export interface SearchCombobox {
  query: string;
  open: boolean;
  showCompleted: boolean;
  results: SearchResults;
  /** All three groups concatenated, in keyboard-nav order, so the active index maps across them. */
  flat: SearchResult[];
  /** The active option's index into `flat`, already clamped to the current result set. */
  activeIndex: number;
  /** The active option's DOM id, for the input's `aria-activedescendant`. */
  activeDescendant: string | undefined;
  setActiveIndex: (index: number) => void;
  setQuery: (query: string) => void;
  setShowCompleted: (showCompleted: boolean) => void;
  /** Where the finished stories "Show completed" searches stand; `loaded` when not asked for. */
  history: { status: LoadState; retry: () => void };
  select: (result: SearchResult) => void;
  handleKeyDown: (event_: React.KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * The combobox logic shared by both search surfaces — the desktop header field and the mobile
 * sheet — so their results, ranking, keyboard handling, and navigation can't drift apart. Reads
 * the already-seeded tasks/stories/folders/wiki stores and filters client-side (no network
 * round-trip); the surfaces only differ in how they lay the results out.
 *
 * Choosing a result navigates — a task switches to its view and fires the row-focus event; a
 * story or wiki page pushes its href — then closes (and clears) the shared search state.
 */
export function useSearchCombobox({
  inputRef,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
}): SearchCombobox {
  const { query, open, showCompleted } = useSearch();
  const { setQuery, openDropdown, closeDropdown, setShowCompleted } = useSearchActions();
  const tasks = useTasks();
  const stories = useCodeStories();
  const folders = useFolders();
  const pages = useWikiPages();
  const navigateToTask = useNavigateToTask();
  const [activeIndex, setActiveIndex] = React.useState(0);
  // Searching completed work needs every project's finished stories, once there is something typed.
  const history = useFinishedStories(showCompleted && query.trim() !== '' ? [ALL_PROJECTS] : []);

  const results = React.useMemo(
    () => buildResults(query, tasks, stories, folders, showCompleted, pages),
    [query, tasks, stories, folders, showCompleted, pages],
  );
  const flat = React.useMemo(() => flattenResults(results), [results]);

  // Reset the active option to the first match whenever the query changes (the derive-during-
  // render pattern — no setState effect).
  const [lastQuery, setLastQuery] = React.useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    setActiveIndex(0);
  }
  // Keep the active index in range as the result set shrinks under the cursor.
  const clampedIndex = flat.length === 0 ? 0 : Math.min(activeIndex, flat.length - 1);
  const activeOption = open && flat.length > 0 ? flat[clampedIndex] : undefined;

  const select = React.useCallback(
    (result: SearchResult) => {
      // Client-side view switch (ViewLink convention). A task additionally scrolls its destination
      // row in + highlights it; a story just routes to the board with `?story=`.
      if (result.kind === 'task') {
        navigateToTask(result.id, result.href);
      } else {
        globalThis.history.pushState(null, '', result.href);
      }
      closeDropdown();
      inputRef.current?.blur();
    },
    [closeDropdown, inputRef, navigateToTask],
  );

  const handleKeyDown = (event_: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event_.key) {
      case 'Escape': {
        event_.preventDefault();
        closeDropdown();
        return;
      }
      case 'ArrowDown': {
        event_.preventDefault();
        openDropdown();
        if (flat.length > 0) setActiveIndex((index) => Math.min(index + 1, flat.length - 1));
        return;
      }
      case 'ArrowUp': {
        event_.preventDefault();
        if (flat.length > 0) setActiveIndex((index) => Math.max(index - 1, 0));
        return;
      }
      case 'Enter': {
        const result = flat[clampedIndex];
        if (open && result !== undefined) {
          event_.preventDefault();
          select(result);
        }
        return;
      }
      default:
    }
  };

  return {
    query,
    open,
    showCompleted,
    results,
    flat,
    activeIndex: clampedIndex,
    activeDescendant: activeOption ? optionDomId(activeOption) : undefined,
    setActiveIndex,
    setQuery,
    setShowCompleted,
    history,
    select,
    handleKeyDown,
  };
}
