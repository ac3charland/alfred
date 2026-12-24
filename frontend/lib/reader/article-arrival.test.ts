import { ARTICLE_LATE_MS, articleArrivalLine, isAwaitingArticle } from './article-arrival';
import { makeReaderArticle, makeReaderPost } from './fixtures';

describe('isAwaitingArticle', () => {
  it('is a pending article with no words', () => {
    expect(isAwaitingArticle(makeReaderArticle({ word_count: 0 }))).toBe(true);
  });

  it.each([
    ['an article whose text is in', makeReaderArticle({ word_count: 900 })],
    [
      'an article Instapaper had no text for',
      makeReaderArticle({ word_count: 0, summary_state: 'failed' }),
    ],
    ['a newsletter', makeReaderPost('pub', { word_count: 0 })],
  ])('is not %s', (_label, post) => {
    expect(isAwaitingArticle(post)).toBe(false);
  });
});

describe('articleArrivalLine', () => {
  const created_at = '2026-09-18T11:00:00.000Z';
  const after = (ms: number) => new Date(Date.parse(created_at) + ms);

  it('promises a few minutes for the first hour', () => {
    expect(articleArrivalLine({ created_at }, after(ARTICLE_LATE_MS))).toBe(
      'Fetching the article from Instapaper — its summary lands here in a few minutes.',
    );
  });

  it('says it is still waiting, and what the owner can check, after that', () => {
    expect(articleArrivalLine({ created_at }, after(ARTICLE_LATE_MS + 1))).toBe(
      'Still waiting for the article. It is fetched from “To Reader” in Instapaper — if you moved ' +
        'it out of there, archive this.',
    );
  });
});
