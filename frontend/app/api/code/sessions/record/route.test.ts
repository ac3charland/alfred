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

// The RPC helper lives in the server-only data layer.
jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);
const mockCreateAdminClient = jest.mocked(createAdminClient);

const LEDGER_KEY = 'ledger-key-xyz';
const INGEST_KEY = 'ingest-key-abc';

/** The stop body the hook's --dry-run assembles from its fixture transcript — the shared contract. */
const CONTRACT = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      '../../../../../../tools/session-ledger/src/hook/__fixtures__/recorded-row.json',
    ),
    'utf8',
  ),
) as Record<string, unknown>;

const START = {
  event: 'session-start',
  session_id: 'session_01Fixture',
  repo: 'ac3charland/alfred',
  base_sha: 'a'.repeat(40),
  builder_sha: null,
  session_created_at: '2026-10-03T09:12:40.000Z',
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

function keyed(rpcResult: Parameters<typeof makeSupabaseDouble>[1] = RPC_OK): SupabaseDouble {
  mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
  const admin = makeSupabaseDouble({}, rpcResult);
  mockCreateAdminClient.mockReturnValue(admin as never);
  return admin;
}

describe('POST /api/code/sessions/record', () => {
  const originalEnvironment = { ...process.env };
  const withKey = { authorization: `Bearer ${LEDGER_KEY}` };

  beforeEach(() => {
    process.env.LEDGER_API_KEY = LEDGER_KEY;
    process.env.INGEST_API_KEY = INGEST_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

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
      expect(await response.json()).toStrictEqual({ error: 'Unauthorized' });
      expect(admin.rpc).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it('lands the contract stop body through record_code_session and answers inserted', async () => {
      const admin = keyed({ data: [{ inserted: false }], error: undefined });

      const response = await POST(post(CONTRACT, withKey));

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ inserted: false });
      expect(admin.rpc).toHaveBeenCalledWith('record_code_session', { p_row: CONTRACT });
    });

    it('accepts a session-start body', async () => {
      const admin = keyed();

      const response = await POST(post(START, withKey));

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ inserted: true });
      expect(admin.rpc).toHaveBeenCalledWith('record_code_session', { p_row: START });
    });

    it.each<[string, Record<string, unknown>]>([
      ['a cost', { ...CONTRACT, cost_usd: 1.5 }],
      ['an unknown key', { ...CONTRACT, pr_state: 'merged' }],
      ['a malformed session id', { ...CONTRACT, session_id: 'cse_01Fixture' }],
      ['a malformed repo', { ...CONTRACT, repo: 'alfred' }],
      ['a warning code the hook does not own', { ...CONTRACT, warnings: ['price_unknown'] }],
      ['an unknown event', { ...CONTRACT, event: 'session-end' }],
      ['a negative token count', { ...CONTRACT, output_tokens: -1 }],
      [
        'a usage entry missing a token class',
        { ...CONTRACT, usage_by_model: { main: { m: { requests: 1 } }, subagents: {} } },
      ],
      ['no warnings', { event: 'stop', session_id: 'session_01X', repo: 'a/b' }],
    ])('rejects %s with 400 and writes nothing', async (_label, body) => {
      const admin = keyed();

      const response = await POST(post(body, withKey));

      expect(response.status).toBe(400);
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('rejects a non-JSON body with 400', async () => {
      const admin = keyed();

      const response = await POST(post('{', withKey));

      expect(response.status).toBe(400);
      expect(admin.rpc).not.toHaveBeenCalled();
    });
  });

  it('maps an RPC error through mapSupabaseError', async () => {
    keyed({ data: undefined, error: { code: '42501', message: 'permission denied' } });

    const response = await POST(post(CONTRACT, withKey));

    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
