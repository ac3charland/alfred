/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { createClient } from '@/lib/supabase/server';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const request = () => new Request('http://localhost/api/code/ALF-2/detail');
const context = { params: Promise.resolve({ ref: 'ALF-2' }) };

function serve(double: unknown) {
  jest.mocked(createClient).mockResolvedValue(double as never);
}

describe('GET /api/code/[ref]/detail', () => {
  it('returns 401 without a session', async () => {
    serve(makeSignedOutDouble());
    const response = await GET(request(), context);
    expect(response.status).toBe(401);
  });

  it('returns the spec and sessions of one ticket', async () => {
    serve(
      makeSupabaseDouble({
        code_items: {
          maybeSingle: { data: { spec_sha: 'abc', spec_markdown: '# Spec', project_id: 'p1' } },
        },
        projects: { maybeSingle: { data: { repo_owner: 'ac3charland', repo_name: 'alfred' } } },
        code_sessions: { list: { data: [] } },
      }),
    );

    const response = await GET(request(), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      spec_sha: 'abc',
      spec_markdown: '# Spec',
      sessions: [],
    });
  });

  it('returns 404 for an unknown ref', async () => {
    serve(makeSupabaseDouble({ code_items: { maybeSingle: { data: null } } }));
    const response = await GET(request(), context);
    expect(response.status).toBe(404);
  });
});
