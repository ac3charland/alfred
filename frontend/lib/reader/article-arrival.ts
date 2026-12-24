import { isInstapaperPost } from '@/lib/reader/source';
import type { ReaderPostListItem } from '@/lib/types';

/**
 * An article whose post is here before its text is. Sending a link to the Reader writes the post
 * at once, with the link's title, site and address; the Worker's tick fetches the article from
 * Instapaper's "To Reader" folder a few minutes later and fills that same row.
 */

/** How long a post may wait for its article before its line stops promising "a few minutes". */
export const ARTICLE_LATE_MS = 60 * 60_000;

/** The line in the gist's place while the article is on its way. */
const ON_ITS_WAY =
  'Fetching the article from Instapaper — its summary lands here in a few minutes.';

/**
 * The line once it is late. Nothing records why: the day's summaries may be spent, Instapaper may
 * not be answering, or the owner may have moved the bookmark — the one case only they can settle.
 */
const LATE =
  'Still waiting for the article. It is fetched from “To Reader” in Instapaper — if you moved it ' +
  'out of there, archive this.';

/**
 * Whether a post is still waiting for its article: pending, with no words. The Worker decides
 * which post to fill by the same rule (`BookmarkedPost.awaitingText`); an article Instapaper has
 * no text for is filed failed, so nothing else is ever in this state.
 */
export function isAwaitingArticle(
  post: Pick<ReaderPostListItem, 'source' | 'summary_state' | 'word_count'>,
): boolean {
  return isInstapaperPost(post) && post.summary_state === 'pending' && post.word_count === 0;
}

/** What a post still waiting for its article says in the gist's place. */
export function articleArrivalLine(
  post: Pick<ReaderPostListItem, 'created_at'>,
  now: Date,
): string {
  return now.getTime() - new Date(post.created_at).getTime() > ARTICLE_LATE_MS ? LATE : ON_ITS_WAY;
}
