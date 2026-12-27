/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const DOC_ID = '11111111-1111-4111-8111-111111111111';

function post(body: unknown): Promise<Response> {
  const request = new Request(`http://localhost/api/reader/docs/${DOC_ID}/action-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ id: DOC_ID }) });
}

describe('POST /api/reader/docs/[id]/action-items', () => {
  it('sends the ticked titles through the one transaction and answers with what it made', async () => {
    const result = { doc: makeProjectDoc({ sent_action_items: ['Do it'] }), items: [{ id: 'i' }] };
    const supabase = makeSupabaseDouble({}, { data: result });
    mockCreateClient.mockResolvedValue(supabase as never);

    const response = await post({ titles: ['Do it'] });

    expect(supabase.rpc).toHaveBeenCalledWith('send_doc_action_items', {
      p_doc_id: DOC_ID,
      p_titles: ['Do it'],
    });
    await expect(response.json()).resolves.toEqual(result);
  });

  it('404s an unknown document', async () => {
    mockCreateClient.mockResolvedValue(makeSupabaseDouble({}, { data: null }) as never);
    const response = await post({ titles: ['Do it'] });
    expect(response.status).toBe(404);
  });

  it.each([{ titles: [] }, { titles: Array.from({ length: 9 }, String) }, { titles: [''] }, {}])(
    'refuses the body %j',
    async (body) => {
      mockCreateClient.mockResolvedValue(makeSupabaseDouble({}) as never);
      const response = await post(body);
      expect(response.status).toBe(400);
    },
  );

  it('401s with no session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await post({ titles: ['Do it'] });
    expect(response.status).toBe(401);
  });
});
