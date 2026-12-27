/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSupabaseDouble } from '@/lib/api/supabase-route-double';

import { getDigestPause } from './digest-pause';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const ROW = { paused_at: '2026-12-04T15:00:00.000Z', resume_on: '2026-12-07' };

describe('getDigestPause', () => {
  it('reads the single row', async () => {
    const supabase = makeSupabaseDouble({ digest_pause: { maybeSingle: { data: ROW } } });

    await expect(getDigestPause(supabase as never)).resolves.toEqual(ROW);
    expect(supabase.table('digest_pause').select).toHaveBeenCalledWith('paused_at, resume_on');
  });

  it('is null when nothing is paused', async () => {
    const supabase = makeSupabaseDouble({ digest_pause: { maybeSingle: { data: null } } });
    await expect(getDigestPause(supabase as never)).resolves.toBeNull();
  });

  it('degrades a failed read to "not paused" rather than taking down the shell', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const supabase = makeSupabaseDouble({
      digest_pause: { maybeSingle: { data: null, error: { message: 'boom' } } },
    });

    await expect(getDigestPause(supabase as never)).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
