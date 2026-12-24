/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { createClient } from '@/lib/supabase/server';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const RANKS = [{ item_id: '11111111-1111-4111-8111-111111111111', priority: 3 }];

function mockSupabase(
  user: { id: string } | undefined,
  result: { data: unknown; error: { message: string } | undefined },
) {
  const select = jest.fn().mockResolvedValue(result);
  const from = jest.fn().mockReturnValue({ select });
  mockCreateClient.mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user } }) },
    from,
  } as never);
  return { from, select };
}

const call = () =>
  GET(new Request('http://localhost/api/code/ranks'), { params: Promise.resolve({}) });

describe('GET /api/code/ranks', () => {
  it('reads only each story’s rank, not the specs and notes the full list carries', async () => {
    const { from, select } = mockSupabase({ id: 'user-1' }, { data: RANKS, error: undefined });

    const response = await call();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(RANKS);
    expect(from).toHaveBeenCalledWith('code_items');
    expect(select).toHaveBeenCalledWith('item_id, priority');
  });

  it('refuses a caller with no session', async () => {
    mockSupabase(undefined, { data: RANKS, error: undefined });

    const response = await call();

    expect(response.status).toBe(401);
  });

  it('maps a database error to a failure status', async () => {
    mockSupabase({ id: 'user-1' }, { data: undefined, error: { message: 'boom' } });

    const response = await call();

    expect(response.ok).toBe(false);
  });
});
