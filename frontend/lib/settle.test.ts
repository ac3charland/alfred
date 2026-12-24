import { settle } from './settle';

describe('settle', () => {
  it('resolves to nothing when the write succeeds', async () => {
    await expect(settle(Promise.resolve('saved row'))).resolves.toBeUndefined();
  });

  it('resolves to nothing when the write rejects, so the rejection is accounted for', async () => {
    await expect(settle(Promise.reject(new Error('write failed')))).resolves.toBeUndefined();
  });
});
