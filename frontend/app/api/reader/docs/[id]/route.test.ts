/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { pinClock } from '@/lib/pin-clock';
import { makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';

import { PATCH } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const DOC_ID = '11111111-1111-4111-8111-111111111111';

const NOW = '2026-12-27T12:00:00.000Z';
pinClock(NOW);

function signedIn(doc: unknown): ReturnType<typeof makeSupabaseDouble> {
  const supabase = makeSupabaseDouble({ project_docs: { maybeSingle: { data: doc } } });
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

function patch(body: unknown, id = DOC_ID): Promise<Response> {
  const request = new Request(`http://localhost/api/reader/docs/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return PATCH(request, { params: Promise.resolve({ id }) });
}

describe('PATCH /api/reader/docs/[id]', () => {
  it('marks a document read, which also counts as having looked at it', async () => {
    const supabase = signedIn(makeProjectDoc());

    const response = await patch({ read: true });

    expect(response.status).toBe(200);
    expect(supabase.table('project_docs').update).toHaveBeenCalledWith({
      read_at: NOW,
      seen_at: NOW,
      updated_since_seen: false,
    });
  });

  it('marks it unread and nothing more', async () => {
    const supabase = signedIn(makeProjectDoc());
    await patch({ read: false });
    expect(supabase.table('project_docs').update).toHaveBeenCalledWith({ read_at: null });
  });

  it('notes an open without marking the document read', async () => {
    const supabase = signedIn(makeProjectDoc());
    await patch({ seen: true });
    expect(supabase.table('project_docs').update).toHaveBeenCalledWith({
      seen_at: NOW,
      updated_since_seen: false,
    });
  });

  it('queues a failed summary again with its attempts back at zero', async () => {
    const supabase = signedIn(makeProjectDoc({ summary_state: 'failed' }));

    const response = await patch({ resummarize: true });

    expect(response.status).toBe(200);
    const table = supabase.table('project_docs');
    expect(table.update).toHaveBeenCalledWith({
      summary_state: 'pending',
      attempts: 0,
      last_error: null,
      summarizing_since: null,
    });
    // The rule rides in the write too, for a tick that takes the row after the pre-read.
    expect(table.neq).toHaveBeenCalledWith('summary_state', 'pending');
  });

  it.each([
    ['one already queued', makeProjectDoc({ summary_state: 'pending' }), 'already queued'],
    ['a spec', makeProjectDoc({ kind: 'spec' }), 'no summary'],
  ])('refuses to re-summarise %s', async (_what, doc, reason) => {
    const supabase = signedIn(doc);

    const response = await patch({ resummarize: true });

    expect(response.status).toBe(409);
    const answer = (await response.json()) as { error: string };
    expect(answer.error).toContain(reason);
    expect(supabase.table('project_docs').update).not.toHaveBeenCalled();
  });

  it.each([{ read: true }, { seen: true }, { resummarize: true }])(
    '404s an unknown document for %j',
    async (body) => {
      signedIn(null);
      const response = await patch(body);
      expect(response.status).toBe(404);
    },
  );

  it.each([{}, { read: 'yes' }, { seen: false }, { read: true, seen: true }])(
    'refuses the body %j',
    async (body) => {
      signedIn(makeProjectDoc());
      const response = await patch(body);
      expect(response.status).toBe(400);
    },
  );

  it('401s with no session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await patch({ read: true });
    expect(response.status).toBe(401);
  });
});
