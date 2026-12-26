import { READER_DEFAULT_DAILY_CAP, readReaderConfig } from './config';

const MODELS = { READER_MODEL: 'claude-sonnet-5', CLASSIFIER_MODEL: 'claude-haiku-5-5' };

describe('readReaderConfig', () => {
  it('parses both models and a positive-integer ceiling', () => {
    expect(readReaderConfig({ ...MODELS, READER_DAILY_CAP: '30' })).toEqual({
      ok: true,
      config: { model: 'claude-sonnet-5', pickModel: 'claude-haiku-5-5', dailyCap: 30 },
    });
  });

  it('defaults the ceiling when the var is absent', () => {
    expect(readReaderConfig({ ...MODELS })).toEqual({
      ok: true,
      config: {
        model: 'claude-sonnet-5',
        pickModel: 'claude-haiku-5-5',
        dailyCap: READER_DEFAULT_DAILY_CAP,
      },
    });
  });

  it('fails closed on a missing or blank model', () => {
    expect(readReaderConfig({})).toEqual({ ok: false, error: 'READER_MODEL is not set' });
    expect(readReaderConfig({ READER_MODEL: '  ' })).toEqual({
      ok: false,
      error: 'READER_MODEL is not set',
    });
  });

  it('fails closed on a missing or blank pick model, the same way', () => {
    const { READER_MODEL } = MODELS;
    const refused = { ok: false, error: 'CLASSIFIER_MODEL is not set' };
    expect(readReaderConfig({ READER_MODEL })).toEqual(refused);
    expect(readReaderConfig({ READER_MODEL, CLASSIFIER_MODEL: ' ' })).toEqual(refused);
  });

  it.each(['0', '-1', '3.5', 'thirty', '', '1e3', '0x10'])(
    'fails closed on a ceiling that is not a positive integer (%j) rather than reading it as unlimited',
    (raw) => {
      const result = readReaderConfig({ ...MODELS, READER_DAILY_CAP: raw });
      expect(result.ok).toBe(false);
      expect(result).toHaveProperty('error', expect.stringContaining('READER_DAILY_CAP'));
    },
  );
});
