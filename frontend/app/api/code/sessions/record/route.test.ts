/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  type SupabaseDouble,
  makeSignedOutDouble,
  makeSupabaseDouble,
} from '@/lib/api/supabase-route-double';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

// Neutralise the data layer's `import 'server-only'` under Jest.
jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);
const mockCreateAdminClient = jest.mocked(createAdminClient);

const LEDGER_KEY = 'ledger-key-xyz';
const INGEST_KEY = 'ingest-key-abc';

/**
 * The body the recording hook's own tests require it to send, read from the hook's package so the
 * two sides of this route cannot drift apart.
 */
const CONTRACT = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      '../../../../../../tools/session-ledger/src/hook/__fixtures__/recorded-row.json',
    ),
    'utf8',
  ),
) as Record<string, unknown>;

/** What a session-start sends; `builder_sha` is null when the shallow history can't say. */
const START = {
  event: 'session-start',
  session_id: 'session_01Fixture',
  repo: 'ac3charland/alfred',
  base_sha: 'a'.repeat(40),
  builder_sha: null,
  session_created_at: '2026-10-03T09:12:41.000Z',
  warnings: [],
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/code/sessions/record', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const RPC_OK = { data: [{ inserted: true }], error: undefined };

/** A keyed caller: no cookie, served by the admin client. */
function keyed(rpcResult: typeof RPC_OK = RPC_OK): SupabaseDouble {
  mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
  const admin = makeSupabaseDouble({}, rpcResult);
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

  const withKey = { authorization: `Bearer ${LEDGER_KEY}` };

  describe('auth', () => {
    it('records through the admin client for the ledger key', async () => {
      const admin = keyed();

      const response = await POST(post(CONTRACT, withKey));

      expect(response.status).toBe(200);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
    });

    it('records through the session client for the signed-in owner', async () => {
      const session = makeSupabaseDouble({}, RPC_OK);
      mockCreateClient.mockResolvedValue(session as never);

      const response = await POST(post(CONTRACT));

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

      const response = await POST(post(CONTRACT, headers));

      expect(response.status).toBe(401);
      expect(admin.rpc).not.toHaveBeenCalled();
    });
  });

  describe('the body', () => {
    it('hands the hook’s body to record_code_session and says whether it inserted', async () => {
      const admin = keyed();

      const response = await POST(post(CONTRACT, withKey));

      expect(await response.json()).toStrictEqual({ inserted: true });
      expect(admin.rpc).toHaveBeenCalledWith('record_code_session', { p_row: CONTRACT });
    });

    it('accepts a session-start with no usage and an unknown builder', async () => {
      const admin = keyed({ data: [{ inserted: false }], error: undefined });

      const response = await POST(post(START, withKey));

      expect(await response.json()).toStrictEqual({ inserted: false });
      expect(admin.rpc).toHaveBeenCalledWith('record_code_session', { p_row: START });
    });

    it.each([
      ['a cost, which alfred alone computes', { cost_usd: 1.5 }],
      ['an unknown key', { pr_number: 1 }],
      ['a malformed session id', { session_id: 'cse_01Fixture' }],
      ['a session id with a path in it', { session_id: 'session_../x' }],
      ['a repo that is not owner/name', { repo: 'alfred' }],
      ['an unknown event', { event: 'session-end' }],
      ['a warning the database sets itself', { warnings: ['price_unknown'] }],
      ['no warnings array', { warnings: undefined }],
      ['a negative token count', { output_tokens: -1 }],
      ['a usage entry missing a class', { usage_by_model: { main: { m: {} }, subagents: {} } }],
      ['a usage breakdown without a thread', { usage_by_model: { main: {} } }],
    ])('rejects %s with 400', async (_label, change) => {
      const admin = keyed();

      const response = await POST(post({ ...CONTRACT, ...change }, withKey));

      expect(response.status).toBe(400);
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('rejects a body that is not JSON with 400', async () => {
      keyed();

      const response = await POST(post('{not json', withKey));

      expect(response.status).toBe(400);
    });
  });

  it('maps an RPC failure to its status', async () => {
    keyed({ data: null, error: { message: 'connection refused' } } as never);

    const response = await POST(post(CONTRACT, withKey));

    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({ error: 'connection refused' });
  });
});
