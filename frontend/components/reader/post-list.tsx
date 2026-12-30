'use client';

import * as React from 'react';

import { PostRow, type PostRowVariant } from '@/components/reader/post-row';
import type { ReaderPostListItem } from '@/lib/types';

import { useRowSelection } from './use-row-selection';

/**
 * The rows, and the one selection they share — the body of both the reading list and the
 * archive, which differ only in which posts they hand it and which way its archive verb runs.
 */

interface PostListProperties {
  /** The posts to draw, already filtered and ordered by whichever view owns them. */
  posts: ReaderPostListItem[];
  /** The instant every row's dates are read against. */
  now: Date;
  /** Which list this is; the archive reverses the archive verb. */
  variant?: PostRowVariant;
}

export function PostList({ posts, now, variant = 'list' }: PostListProperties) {
  const { selectedId, select, onExit } = useRowSelection(posts);

  // On touch the rows give up their own inset, so their text starts where the heading's does.
  return (
    <div className="flex flex-col gap-2 touch:-mx-3">
      {posts.map((post) => (
        <PostRow
          key={post.id}
          post={post}
          now={now}
          variant={variant}
          selected={selectedId === post.id}
          onSelect={select}
          onExit={onExit}
        />
      ))}
    </div>
  );
}
