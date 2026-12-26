import { readClassifierVars } from './classifier-config';

const vars = { CLASSIFIER_MODEL: 'claude-haiku-5-5', CLASSIFIER_TIMEZONE: 'America/Chicago' };

describe('readClassifierVars', () => {
  it('returns both vars when both arrived', () => {
    expect(readClassifierVars(vars)).toEqual({ ok: true, vars });
  });

  it.each(['CLASSIFIER_MODEL', 'CLASSIFIER_TIMEZONE'] as const)(
    'names %s when it is absent or empty',
    (name) => {
      const expected = { ok: false, missing: [name] };

      expect(readClassifierVars({ ...vars, [name]: undefined })).toEqual(expected);
      expect(readClassifierVars({ ...vars, [name]: '' })).toEqual(expected);
    },
  );

  it('names every missing var at once', () => {
    expect(readClassifierVars({})).toEqual({
      ok: false,
      missing: ['CLASSIFIER_MODEL', 'CLASSIFIER_TIMEZONE'],
    });
  });
});
