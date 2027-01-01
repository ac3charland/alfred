/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { CODE_ITEM_COLUMNS } from '@/lib/data/code-columns';
import { createClient } from '@/lib/supabase/server';

import { GET, POST } from './route';

// The GET handler reads through lib/data/code (a server-only module); neutralise
// `import 'server-only'` so the route's transitive import doesn't throw under Jest.
jest.mock('server-only', () => ({}));

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}));

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: jest.fn(),
}));

const mockCreateClient = jest.mocked(createClient);

const TEST_USER = { id: 'user-123' };
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const EPIC_ID = '33333333-3333-4333-8333-333333333333';

const TEST_STORY = { item_id: ITEM_ID, ref: 'ALF-9', factory_state: 'needs_refinement' };
const TEST_SIDECAR = {
  item_id: ITEM_ID,
  project_id: PROJECT_ID,
  epic_id: EPIC_ID,
  ref: 'ALF-9',
  ref_number: 9,
  factory_state: 'needs_refinement',
};

interface MockResult {
  data: unknown;
  error: { message: string } | undefined;
}

/**
 * Chainable mock covering the v_code_stories read
 * (`from().select().order().overrideTypes()`) and the gate RPC (`rpc().single()`).
 * `overrideTypes` and `single` resolve with `result`.
 */
function makeChain(result: MockResult) {
  const chain = {
    select: jest.fn().mockReturnThis(),
    not: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockReturnThis(),
    overrideTypes: jest.fn().mockResolvedValue(result),
    single: jest.fn().mockResolvedValue(result),
  };
  return chain;
}

function makeMockSupabase(user: { id: string } | undefined, result: MockResult) {
  const chain = makeChain(result);
  return {
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user } }) },
    from: jest.fn().mockReturnValue(chain),
    rpc: jest.fn().mockReturnValue(chain),
    _chain: chain,
  };
}

const STUB_CONTEXT = { params: Promise.resolve({}) };

function makeRequest(url: string, init?: RequestInit): Request {
  return new Request(url, init);
}

function postRequest(body: unknown): Request {
  return makeRequest('http://localhost/api/code', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GET /api/code', () => {
  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/code'), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });

  it('returns the code-story list from v_code_stories, ordered by ref_number', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [TEST_STORY], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/code'), STUB_CONTEXT);
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toStrictEqual([TEST_STORY]);
    expect(mockSupabase.from).toHaveBeenCalledWith('v_code_stories');
    expect(mockSupabase._chain.order).toHaveBeenCalledWith('ref_number', { ascending: true });
  });

  it('returns 500 on a Supabase error', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, {
      data: undefined,
      error: { message: 'DB error' },
    });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/code'), STUB_CONTEXT);
    expect(response.status).toBe(500);
  });
});

describe('GET /api/code query', () => {
  it.each([
    'scope=everything',
    'project=22222222-2222-4222-8222-222222222222',
    'ids=not-a-uuid',
    'ids=11111111-1111-4111-8111-111111111111&scope=finished',
    `ids=${Array.from({ length: 101 }, () => '11111111-1111-4111-8111-111111111111').join(',')}`,
  ])('returns 400 for %s', async (query) => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest(`http://localhost/api/code?${query}`), STUB_CONTEXT);

    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });
});

describe('POST /api/code (the gate)', () => {
  const VALID_BODY = { item_id: ITEM_ID, project_id: PROJECT_ID, epic_id: EPIC_ID };

  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(VALID_BODY), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });

  it('returns 400 for an invalid JSON body', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest('not-json'), STUB_CONTEXT);
    expect(response.status).toBe(400);
  });

  it('returns 400 when a required id is missing', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      postRequest({ item_id: ITEM_ID, project_id: PROJECT_ID }),
      STUB_CONTEXT,
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when an id is not a uuid', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest({ ...VALID_BODY, item_id: 'nope' }), STUB_CONTEXT);
    expect(response.status).toBe(400);
  });

  it('calls enter_code_module with the three ids and returns 201', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(VALID_BODY), STUB_CONTEXT);

    expect(response.status).toBe(201);
    // The reply names its columns, so the new row comes back without the spec's text.
    expect(mockSupabase._chain.select).toHaveBeenCalledWith(CODE_ITEM_COLUMNS);
    expect(mockSupabase.rpc).toHaveBeenCalledWith('enter_code_module', {
      p_item: ITEM_ID,
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
    });
    const body: unknown = await response.json();
    expect(body).toStrictEqual(TEST_SIDECAR);
  });

  it('returns 500 when the RPC errors', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, {
      data: undefined,
      error: { message: 'rpc error' },
    });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(VALID_BODY), STUB_CONTEXT);
    expect(response.status).toBe(500);
  });
});

describe('POST /api/code (new story)', () => {
  const NEW_BODY = { title: 'Wire the webhook', project_id: PROJECT_ID, epic_id: EPIC_ID };

  it('calls create_code_story with the project, epic, and title and returns 201', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest(NEW_BODY), STUB_CONTEXT);

    expect(response.status).toBe(201);
    expect(mockSupabase.rpc).toHaveBeenCalledWith('create_code_story', {
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_title: 'Wire the webhook',
    });
    const body: unknown = await response.json();
    expect(body).toStrictEqual(TEST_SIDECAR);
  });

  it('forwards notes when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(postRequest({ ...NEW_BODY, notes: 'Some detail' }), STUB_CONTEXT);

    expect(mockSupabase.rpc).toHaveBeenCalledWith('create_code_story', {
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_title: 'Wire the webhook',
      p_notes: 'Some detail',
    });
  });

  it('omits p_notes when notes is null (the RPC defaults it to NULL)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(postRequest({ ...NEW_BODY, notes: null }), STUB_CONTEXT);

    expect(mockSupabase.rpc).toHaveBeenCalledWith('create_code_story', {
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_title: 'Wire the webhook',
    });
  });

  it('forwards p_requires_refinement when the body carries the flag', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(postRequest({ ...NEW_BODY, requires_refinement: false }), STUB_CONTEXT);

    expect(mockSupabase.rpc).toHaveBeenCalledWith('create_code_story', {
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_title: 'Wire the webhook',
      p_requires_refinement: false,
    });
  });

  it('omits p_requires_refinement when absent (the RPC defaults it to true)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(postRequest(NEW_BODY), STUB_CONTEXT);

    expect(mockSupabase.rpc).toHaveBeenCalledWith('create_code_story', {
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_title: 'Wire the webhook',
    });
  });

  it('forwards the flag on a GATE body too — a Bug:/Spike: task skips refinement (ALF-215)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_SIDECAR, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      postRequest({
        item_id: ITEM_ID,
        project_id: PROJECT_ID,
        epic_id: EPIC_ID,
        requires_refinement: false,
      }),
      STUB_CONTEXT,
    );

    expect(mockSupabase.rpc).toHaveBeenCalledWith('enter_code_module', {
      p_item: ITEM_ID,
      p_project: PROJECT_ID,
      p_epic: EPIC_ID,
      p_requires_refinement: false,
    });
  });

  it('returns 400 when title (and item_id) are missing', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      postRequest({ project_id: PROJECT_ID, epic_id: EPIC_ID }),
      STUB_CONTEXT,
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });

  it('returns 400 when the title is empty (or whitespace only)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(postRequest({ ...NEW_BODY, title: ' '.repeat(3) }), STUB_CONTEXT);
    expect(response.status).toBe(400);
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });
});
