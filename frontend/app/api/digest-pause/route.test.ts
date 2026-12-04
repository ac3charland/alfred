/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { pinClock } from '@/lib/pin-clock';
import { createClient } from '@/lib/supabase/server';

import { DELETE, GET, PUT } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

// 23:30 UTC on Friday, December 4, 2026 — the server's today is the 4th.
pinClock('2026-12-04T23:30:00.000Z');

const mockCreateClient = jest.mocked(createClient);

const ROW = { paused_at: '2026-12-04T23:30:00.000Z', resume_on: '2026-12-07' };

function signedIn(
  overrides: Parameters<typeof makeSupabaseDouble>[0] = {},
): ReturnType<typeof makeSupabaseDouble> {
  const supabase = makeSupabaseDouble({
    digest_pause: { maybeSingle: { data: ROW }, single: { data: ROW } },
    ...overrides,
  });
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

const STUB_CONTEXT = { params: Promise.resolve({}) };
const URL_ = 'http://localhost/api/digest-pause';

function put(body: unknown): Request {
  return new Request(URL_, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('GET /api/digest-pause', () => {
  it('returns the stored pause', async () => {
    signedIn();
    const response = await GET(new Request(URL_), STUB_CONTEXT);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(ROW);
  });

  it('returns null when nothing is paused', async () => {
    signedIn({ digest_pause: { maybeSingle: { data: null } } });
    const response = await GET(new Request(URL_), STUB_CONTEXT);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toBeNull();
  });

  it('returns 401 without a session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await GET(new Request(URL_), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });
});

describe('PUT /api/digest-pause', () => {
  it('upserts the single row and returns it', async () => {
    const supabase = signedIn();
    const response = await PUT(put({ resume_on: '2026-12-07' }), STUB_CONTEXT);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(ROW);
    expect(supabase.table('digest_pause').upsert).toHaveBeenCalledWith(
      { id: true, resume_on: '2026-12-07', paused_at: '2026-12-04T23:30:00.000Z' },
      { onConflict: 'id' },
    );
  });

  it('accepts no end date', async () => {
    const supabase = signedIn();
    const response = await PUT(put({ resume_on: null }), STUB_CONTEXT);
    expect(response.status).toBe(200);
    expect(supabase.table('digest_pause').upsert).toHaveBeenCalledWith(
      expect.objectContaining({ resume_on: null }),
      { onConflict: 'id' },
    );
  });

  it('accepts the server’s today and today + 91 — a day of slack for another zone', async () => {
    signedIn();
    const earliest = await PUT(put({ resume_on: '2026-12-04' }), STUB_CONTEXT);
    const latest = await PUT(put({ resume_on: '2027-03-05' }), STUB_CONTEXT);
    expect([earliest.status, latest.status]).toEqual([200, 200]);
  });

  it.each([
    ['a malformed date', { resume_on: '2026-13-01' }],
    ['not a date at all', { resume_on: 'Monday' }],
    ['a missing field', {}],
    ['yesterday', { resume_on: '2026-12-03' }],
    ['past today + 91', { resume_on: '2027-03-06' }],
  ])('returns 400 for %s, writing nothing', async (_label, body) => {
    const supabase = signedIn();
    const response = await PUT(put(body), STUB_CONTEXT);
    expect(response.status).toBe(400);
    expect(supabase.table('digest_pause').upsert).not.toHaveBeenCalled();
  });

  it('returns 401 without a session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await PUT(put({ resume_on: null }), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });
});

describe('DELETE /api/digest-pause', () => {
  it('deletes the row and returns 204 — the same with no row to delete', async () => {
    const supabase = signedIn({ digest_pause: { list: { data: null } } });
    const response = await DELETE(new Request(URL_, { method: 'DELETE' }), STUB_CONTEXT);
    expect(response.status).toBe(204);
    expect(supabase.table('digest_pause').delete).toHaveBeenCalled();
    expect(supabase.table('digest_pause').eq).toHaveBeenCalledWith('id', true);
  });

  it('maps a database error', async () => {
    signedIn({
      digest_pause: { list: { data: null, error: { message: 'boom', code: '42501' } } },
    });
    const response = await DELETE(new Request(URL_, { method: 'DELETE' }), STUB_CONTEXT);
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('returns 401 without a session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await DELETE(new Request(URL_), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });
});
