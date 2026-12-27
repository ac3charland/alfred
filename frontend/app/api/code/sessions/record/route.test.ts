/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  type SupabaseDouble,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import contractRow from '../../../../../../tools/session-ledger/src/hook/__fixtures__/recorded-row.json';
import { POST } from './route';

// The write helper lives in the server-only data layer.
jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);
const mockCreateAdminClient = jest.mocked(createAdminClient);

const LEDGER_KEY = 'ledger-key-xyz';
const INGEST_KEY = 'ingest-key-abc';
const withKey = { authorization: `Bearer ${LEDGER_KEY}` };

const START = {
  event: 'session-start',
  session_id: 'session_01Fixture',
  repo: 'ac3charland/alfred',
  session_created_at: '2030-01-02T08:59:00.000Z',
  base_sha: 'a'.repeat(40),
  warnings: [],
};

function post(body: unknown, headers: Record<string, string> = withKey): Request {
  return new Request('http://localhost/api/code/sessions/record', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const RPC_OK = { data: [{ inserted: true }], error: undefined };

/** A keyed caller: no cookie, served by the admin client. */
function keyed(rpcResult: unknown = RPC_OK): SupabaseDouble {
  mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
  const admin = makeSupabaseDouble({}, rpcResult as typeof RPC_OK);
  mockCreateAdminClient.mockReturnValue(admin as never);
  return admin;
}

describe('POST /api/code/sessions/record', () => {
  const originalEnvironment = { ...process.env };

  beforeEach(() => {
    process.env.LEDGER_API_KEY = LEDGER_KEY;
    process.env.INGEST_API_KEY = INGEST_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  it.each([
    ['the hook’s turn row', contractRow],
    ['a session-start row', START],
  ])('records %s through record_code_session', async (_label, row) => {
    const admin = keyed();

    const response = await POST(post(row));

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ inserted: true });
    expect(admin.rpc).toHaveBeenCalledWith('record_code_session', { p_row: row });
  });

  it('records through the session client for the signed-in owner', async () => {
    const session = makeSupabaseDouble({}, RPC_OK);
    mockCreateClient.mockResolvedValue(session as never);

    const response = await POST(post(START, {}));

    expect(response.status).toBe(200);
    expect(session.rpc).toHaveBeenCalledTimes(1);
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['the ingest key as a Bearer token', { authorization: `Bearer ${INGEST_KEY}` }],
    ['the ingest key as x-api-key', { 'x-api-key': INGEST_KEY }],
    ['a wrong key', { authorization: 'Bearer not-the-key' }],
    ['no auth at all', {}],
  ])('rejects %s with 401 and writes nothing', async (_label, headers) => {
    const admin = keyed();

    const response = await POST(post(START, headers));

    expect(response.status).toBe(401);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  const { usage_by_model: _usage, ...withoutBreakdown } = contractRow;

  it.each([
    ['a cost, which alfred computes itself', { ...contractRow, cost_usd: 1 }],
    ['a prompt source, which the database sets', { ...contractRow, prompt_source: 'recorded' }],
    ['an unknown key', { ...START, pr_number: 4 }],
    ['a malformed session id', { ...START, session_id: 'cse_01Fixture' }],
    ['a malformed repo', { ...START, repo: 'alfred' }],
    ['an unknown event', { ...START, event: 'session-end' }],
    ['a warning the hook does not own', { ...START, warnings: ['price_unknown'] }],
    ['a row with no warnings array', { ...START, warnings: undefined }],
    ['token totals without their breakdown', withoutBreakdown],
    ['a negative token count', { ...contractRow, output_tokens: -1 }],
    [
      'a usage entry missing a class',
      {
        ...contractRow,
        usage_by_model: { main: { 'claude-opus-9': { requests: 1 } }, subagents: {} },
      },
    ],
    ['a body that is not JSON', '{not json'],
  ])('rejects %s with 400', async (_label, body) => {
    const admin = keyed();

    const response = await POST(post(body));

    expect(response.status).toBe(400);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('maps an RPC failure to its status', async () => {
    keyed({ data: null, error: { message: 'connection refused' } });

    const response = await POST(post(START));

    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({ error: 'connection refused' });
  });
});
