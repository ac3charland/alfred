/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { READER_DOC_LIST_COLUMNS } from '@/lib/data/reader-docs';
import { makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';

import { GET } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);
const REQUEST = new Request('http://localhost/api/reader/docs');
const STUB_CONTEXT = { params: Promise.resolve({}) };

describe('GET /api/reader/docs', () => {
  it('lists every document without asking for its text', async () => {
    const doc = makeProjectDoc();
    const supabase = makeSupabaseDouble({ project_docs: { list: { data: [doc] } } });
    mockCreateClient.mockResolvedValue(supabase as never);

    const response = await GET(REQUEST, STUB_CONTEXT);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([doc]);
    expect(supabase.table('project_docs').select).toHaveBeenCalledWith(READER_DOC_LIST_COLUMNS);
    expect(READER_DOC_LIST_COLUMNS.split(',')).not.toContain('body');
  });

  it('answers 500 when the read fails', async () => {
    mockCreateClient.mockResolvedValue(
      makeSupabaseDouble({
        project_docs: { list: { data: null, error: { message: 'boom' } } },
      }) as never,
    );
    const response = await GET(REQUEST, STUB_CONTEXT);
    expect(response.status).toBe(500);
  });

  it('401s with no session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);
    const response = await GET(REQUEST, STUB_CONTEXT);
    expect(response.status).toBe(401);
  });
});
