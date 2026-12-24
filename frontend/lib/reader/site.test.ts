import { siteOf } from './site';

describe('siteOf', () => {
  it.each([
    ['https://www.WorksInProgress.co/issue/quiet-cities', 'worksinprogress.co'],
    ['https://open.substack.com/pub/Gridwork/p/gridwork-212', 'gridwork.substack.com'],
    ['https://open.substack.com/', 'open.substack.com'],
    [' https://arxiv.org/abs/2609.01234 ', 'arxiv.org'],
  ])('reads %p as %p', (url, site) => {
    expect(siteOf(url)).toBe(site);
  });

  it.each(['', 'nope', 'mailto:x@example.com'])('has no site for %p', (url) => {
    expect(siteOf(url)).toBeNull();
  });
});
