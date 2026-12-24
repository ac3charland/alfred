/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

// Neutralise `import 'server-only'` reached transitively through the auth helper under Jest.
jest.mock('server-only', () => ({}));

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}));

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: jest.fn(),
}));

const mockCreateClient = jest.mocked(createClient);

const TEST_USER = { id: 'user-123' };
const ROW_A = { item_id: 'i1', ref: 'ALF-1', priority: 2 };
const ROW_B = { item_id: 'i2', ref: 'ALF-2', priority: 1 };

interface RpcResult {
  data: unknown;
  error: { message: string } | undefined;
}

/** Supabase stub: `reorder_code_priorities` is a setof RPC, awaited directly (no `.single()`). */
function makeMockSupabase(user: { id: string } | undefined, result: RpcResult) {
  return {
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user } }) },
    rpc: jest.fn().mockResolvedValue(result),
  };
}

function postRequest(body: unknown): Request {
  return new Request('http://localhost/api/code/reorder', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

const STUB_CONTEXT = { params: Promise.resolve({}) };

const BURST = {
  ranks: [
    { ref: 'ALF-1', priority: 2 },
    { ref: 'ALF-2', priority: 1 },
  ],
};

describe('POST /api/code/reorder', () => {
  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(BURST), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });

  it('returns 400 for an invalid JSON body', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest('not-json'), STUB_CONTEXT);
    expect(response.status).toBe(400);
  });

  it('returns 400 when only one story is ranked', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      postRequest({ ranks: [{ ref: 'ALF-1', priority: 1 }] }),
      STUB_CONTEXT,
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when a story is ranked twice', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      postRequest({
        ranks: [
          { ref: 'ALF-1', priority: 1 },
          { ref: 'ALF-1', priority: 2 },
        ],
      }),
      STUB_CONTEXT,
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });

  it('calls reorder_code_priorities with the refs and their final ranks and returns the rows', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [ROW_A, ROW_B], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(BURST), STUB_CONTEXT);

    expect(response.status).toBe(200);
    expect(mockSupabase.rpc).toHaveBeenCalledWith('reorder_code_priorities', {
      p_refs: ['ALF-1', 'ALF-2'],
      p_priorities: [2, 1],
    });
    const body: unknown = await response.json();
    expect(body).toStrictEqual({ rows: [ROW_A, ROW_B] });
  });

  it('maps a Supabase error to its status', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, {
      data: undefined,
      error: { message: 'reorder_code_priorities: stale ranks' },
    });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(BURST), STUB_CONTEXT);
    expect(response.status).toBe(500);
  });
});
