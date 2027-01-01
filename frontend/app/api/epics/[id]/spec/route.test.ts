/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { createClient } from '@/lib/supabase/server';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const ID = '11111111-1111-4111-8111-111111111111';

const call = (id: string) =>
  GET(new Request(`http://localhost/api/epics/${id}/spec`), { params: Promise.resolve({ id }) });

function serve(double: unknown) {
  jest.mocked(createClient).mockResolvedValue(double as never);
}

describe('GET /api/epics/[id]/spec', () => {
  it('returns the epic’s spec snapshot', async () => {
    const supabase = makeSupabaseDouble({
      epics: { maybeSingle: { data: { spec_sha: 'abc', spec_markdown: '# Epic' } } },
    });
    serve(supabase);

    const response = await call(ID);

    await expect(response.json()).resolves.toEqual({ spec_sha: 'abc', spec_markdown: '# Epic' });
    expect(supabase.table('epics').eq).toHaveBeenCalledWith('id', ID);
  });

  it('returns 404 for an unknown epic', async () => {
    serve(makeSupabaseDouble({ epics: { maybeSingle: { data: null } } }));
    const response = await call(ID);
    expect(response.status).toBe(404);
  });

  it('returns 400 for an id that is not a uuid', async () => {
    serve(makeSupabaseDouble({}));
    const response = await call('nope');
    expect(response.status).toBe(400);
  });
});
