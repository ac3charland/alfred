import {
  digestPausePresets,
  earliestResumeOn,
  formatResumeLong,
  formatResumeShort,
  isDigestPaused,
  isResumeOnAccepted,
  latestResumeOn,
} from './digest-pause';

// Friday, December 4, 2026.
const FRIDAY = '2026-12-04';

describe('isDigestPaused', () => {
  it('is false with no row', () => {
    expect(isDigestPaused(null, FRIDAY)).toBe(false);
  });

  it('is true with no end date', () => {
    expect(isDigestPaused({ paused_at: 'x', resume_on: null }, FRIDAY)).toBe(true);
  });

  it('is true while resume_on is after today', () => {
    expect(isDigestPaused({ paused_at: 'x', resume_on: '2026-12-05' }, FRIDAY)).toBe(true);
  });

  it('is false once resume_on is today or earlier — an expired row is not a pause', () => {
    expect(isDigestPaused({ paused_at: 'x', resume_on: FRIDAY }, FRIDAY)).toBe(false);
    expect(isDigestPaused({ paused_at: 'x', resume_on: '2026-11-30' }, FRIDAY)).toBe(false);
  });
});

describe('the pickable range', () => {
  it('starts tomorrow and ends 90 days out', () => {
    expect(earliestResumeOn(FRIDAY)).toBe('2026-12-05');
    expect(latestResumeOn(FRIDAY)).toBe('2027-03-04');
  });
});

describe('digestPausePresets', () => {
  it('offers tomorrow, the next Monday, a week and two weeks out', () => {
    expect(digestPausePresets(FRIDAY)).toEqual([
      { label: 'Tomorrow', hint: 'Sat', resumeOn: '2026-12-05' },
      { label: 'Monday', hint: 'Dec 7', resumeOn: '2026-12-07' },
      { label: 'In a week', hint: 'Dec 11', resumeOn: '2026-12-11' },
      { label: 'In two weeks', hint: 'Dec 18', resumeOn: '2026-12-18' },
    ]);
  });

  it('on a Sunday, Monday is tomorrow — both presets name the same day', () => {
    const [tomorrow, monday] = digestPausePresets('2026-12-06');
    expect(tomorrow?.resumeOn).toBe('2026-12-07');
    expect(monday?.resumeOn).toBe('2026-12-07');
  });

  it('on a Monday, Monday is a week away, never today', () => {
    expect(digestPausePresets('2026-12-07')[1]?.resumeOn).toBe('2026-12-14');
  });
});

describe('labels', () => {
  it('formats the short and long resume dates', () => {
    expect(formatResumeShort('2026-12-07')).toBe('Mon, Dec 7');
    expect(formatResumeLong('2026-12-07')).toBe('Monday, December 7');
  });
});

describe('isResumeOnAccepted (the server’s range, with a day of slack either side)', () => {
  const UTC_TODAY = '2026-12-04';

  it('accepts UTC today through UTC today + 91', () => {
    expect(isResumeOnAccepted('2026-12-04', UTC_TODAY)).toBe(true);
    expect(isResumeOnAccepted('2027-03-05', UTC_TODAY)).toBe(true);
  });

  it('rejects yesterday and anything past today + 91', () => {
    expect(isResumeOnAccepted('2026-12-03', UTC_TODAY)).toBe(false);
    expect(isResumeOnAccepted('2027-03-06', UTC_TODAY)).toBe(false);
  });
});
