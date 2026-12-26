import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react';

import type { SortOption } from '@/components/atoms/sort-menu';
import { byReceivedAscending, byReceivedDescending } from '@/lib/reader/list';
import type { ReaderPostListItem } from '@/lib/types';

/** Which end of the reading list comes first, by when each post arrived. */
export type ReaderSortOrder = 'newest' | 'oldest';

/** The order the reading list opens in. */
export const DEFAULT_READER_SORT: ReaderSortOrder = 'newest';

/** The orders in menu order. */
export const READER_SORT_OPTIONS: readonly SortOption<ReaderSortOrder>[] = [
  { value: 'newest', label: 'Newest', icon: ArrowDownWideNarrow },
  { value: 'oldest', label: 'Oldest', icon: ArrowUpNarrowWide },
];

/** Order `posts` by arrival, returning a new array. */
export function sortPosts(
  posts: readonly ReaderPostListItem[],
  order: ReaderSortOrder,
): ReaderPostListItem[] {
  return order === 'oldest' ? byReceivedAscending(posts) : byReceivedDescending(posts);
}
