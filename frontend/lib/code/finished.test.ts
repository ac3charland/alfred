import { FINISHED_STATES, isFinished } from './finished';

describe('isFinished', () => {
  it('counts done and abandoned as finished', () => {
    expect(FINISHED_STATES).toEqual(['done', 'abandoned']);
    expect(isFinished('done')).toBe(true);
    expect(isFinished('abandoned')).toBe(true);
  });

  it('counts a blocked story, and every lane before done, as open', () => {
    expect(isFinished('blocked')).toBe(false);
    expect(isFinished('needs_refinement')).toBe(false);
    expect(isFinished('ready_for_review')).toBe(false);
    expect(isFinished(null)).toBe(false);
  });
});
