/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { createClient } from '@/lib/supabase/server';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const DOC_ID = '11111111-1111-4111-8111-111111111111';

const PATH = 'docs/specs/ALF-374.html';

function get(doc: unknown, story?: unknown): Promise<Response> {
  mockCreateClient.mockResolvedValue(
    makeSupabaseDouble({
      project_docs: { maybeSingle: { data: doc } },
      code_items: { maybeSingle: { data: story ?? null } },
    }) as never,
  );
  return GET(new Request(`http://localhost/api/reader/docs/${DOC_ID}/body`), {
    params: Promise.resolve({ id: DOC_ID }),
  });
}

describe('GET /api/reader/docs/[id]/body', () => {
  it("answers the document's own text, though its story has another", async () => {
    const response = await get(
      { body: 'the draft', path: PATH, item_id: 'item-1' },
      { spec_markdown: 'the approved spec' },
    );
    await expect(response.json()).resolves.toEqual({ markdown: 'the draft', path: PATH });
  });

  it("answers the story's text when the document has none of its own", async () => {
    const response = await get(
      { body: null, path: PATH, item_id: 'item-1' },
      { spec_markdown: 'the approved spec' },
    );
    await expect(response.json()).resolves.toEqual({ markdown: 'the approved spec', path: PATH });
  });

  it.each([
    ['no such document', null, undefined],
    [
      'no text on it or its story',
      { body: null, path: PATH, item_id: 'i' },
      { spec_markdown: null },
    ],
    [
      'a ticketless document with no text yet',
      { body: null, path: PATH, item_id: null },
      undefined,
    ],
  ])('404s for %s', async (_what, doc, story) => {
    const response = await get(doc, story);
    expect(response.status).toBe(404);
  });

  it('401s with no session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: DOC_ID }),
    });
    expect(response.status).toBe(401);
  });
});
