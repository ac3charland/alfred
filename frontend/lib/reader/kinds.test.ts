import { SUMMARY_KIND_OPTIONS, pinnedKindOf, summaryKindLabel } from './kinds';

describe('pinnedKindOf', () => {
  it.each(['essay', 'roundup', 'alerts'] as const)('reads %s as its own pin', (kind) => {
    expect(pinnedKindOf({ summary_kind: kind })).toBe(kind);
  });

  it.each([null, 'interview'])('reads %s as Auto-pick', (stored) => {
    expect(pinnedKindOf({ summary_kind: stored })).toBeNull();
  });
});

describe('summaryKindLabel', () => {
  it('names every setting, null included', () => {
    expect(SUMMARY_KIND_OPTIONS.map((option) => summaryKindLabel(option.value))).toEqual([
      'Auto-pick',
      'Essay',
      'Roundup',
      'Alerts',
    ]);
  });
});
