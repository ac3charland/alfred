/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import { GET, POST } from './route';

// ---------------------------------------------------------------------------
// Mock the Supabase clients
// ---------------------------------------------------------------------------

// The GET handler reads through lib/data/items (a server-only module); neutralise
// `import 'server-only'` so the route's transitive import doesn't throw under Jest.
jest.mock('server-only', () => ({}));

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}));

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: jest.fn(),
}));

const mockCreateClient = jest.mocked(createClient);
const mockCreateAdminClient = jest.mocked(createAdminClient);

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const TEST_USER = { id: 'user-123' };
const TEST_ITEM = { id: 'item-1', title: 'Buy milk', status: 'active' };

interface MockResult {
  data: unknown;
  error: { message: string; code?: string } | undefined;
}

/** Builds a chainable Supabase query mock. Terminal methods resolve with `result`. */
function makeQueryChain(result: MockResult) {
  const chain = {
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    // The GET /api/items read path (lib/data/items#getItems) chains `.overrideTypes()` after
    // `.order()` — a type-only passthrough over the `task_items` view (see getItems's doc
    // comment) — so `.order()` returns an object with that tail rather than resolving directly.
    order: jest.fn().mockReturnValue({ overrideTypes: jest.fn().mockResolvedValue(result) }),
    single: jest.fn().mockResolvedValue(result),
  };
  return chain;
}

function makeMockSupabase(user: { id: string } | undefined, result: MockResult) {
  const chain = makeQueryChain(result);
  return {
    auth: {
      getUser: jest.fn().mockResolvedValue({ data: { user } }),
    },
    from: jest.fn().mockReturnValue(chain),
    _chain: chain,
  };
}

const STUB_CONTEXT = { params: Promise.resolve({}) };

function makeRequest(url: string, init?: RequestInit): Request {
  return new Request(url, init);
}

// ---------------------------------------------------------------------------
// GET /api/items
// ---------------------------------------------------------------------------

describe('GET /api/items', () => {
  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);
    expect(response.status).toBe(401);
  });

  it('returns items list for authenticated user (default active status)', async () => {
    const items = [TEST_ITEM];
    const mockSupabase = makeMockSupabase(TEST_USER, { data: items, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toStrictEqual(items);
  });

  it('queries the "task_items" view (not the raw "items" table) with select(*)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(mockSupabase.from).toHaveBeenCalledWith('task_items');
    expect(mockSupabase.from).not.toHaveBeenCalledWith('items');
    expect(chain.select).toHaveBeenCalledWith('*');
  });

  it('applies .eq("status", "active") by default (no status param)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.eq).toHaveBeenCalledWith('status', 'active');
  });

  it('does NOT apply status filter when status=all', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items?status=all'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.eq).not.toHaveBeenCalledWith('status', expect.anything());
  });

  it('applies .eq("status", "completed") when status=completed', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items?status=completed'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.eq).toHaveBeenCalledWith('status', 'completed');
  });

  it('orders results by created_at descending', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('scopes inbox=true to undispatched items with .is() (not .eq, and not on folder_id)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items?inbox=true'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    // The Inbox is "no human has dispatched this yet", NOT "has no folder" — an item can
    // already carry a folder and still be waiting for triage. `.is()` not `.eq()`, for SQL
    // IS NULL semantics (Supabase .eq() on a null column returns zero rows).
    expect(chain.is).toHaveBeenCalledWith('dispatched_at', null);
    expect(chain.is).not.toHaveBeenCalledWith('folder_id', null);
    expect(chain.eq).not.toHaveBeenCalledWith('folder_id', expect.anything());
  });

  it('uses .eq("folder_id", folderId) for folder filter (not inbox path)', async () => {
    const folderId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest(`http://localhost/api/items?folder=${folderId}`), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.eq).toHaveBeenCalledWith('folder_id', folderId);
    expect(chain.is).not.toHaveBeenCalled();
  });

  it('does not apply folder filter when neither inbox nor folder param is provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    // Neither .is() nor .eq('folder_id', ...) should be called for unscoped query.
    // Explicitly check no call had 'folder_id' as first arg (covers undefined second arg too).
    expect(chain.is).not.toHaveBeenCalled();
    const eqCallsWithFolderId = (jest.mocked(chain.eq).mock.calls as [string, unknown][]).filter(
      ([col]) => col === 'folder_id',
    );
    expect(eqCallsWithFolderId).toHaveLength(0);
  });

  it('reads "folder" query param by name (not a different param name)', async () => {
    const folderId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    // Use the correct 'folder' param key — a mutation to '' would not apply filter
    await GET(makeRequest(`http://localhost/api/items?folder=${folderId}`), STUB_CONTEXT);

    const chain = mockSupabase._chain;
    expect(chain.eq).toHaveBeenCalledWith('folder_id', folderId);
  });

  it('returns 400 for invalid status query param', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: [], error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(
      makeRequest('http://localhost/api/items?status=invalid'),
      STUB_CONTEXT,
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid query parameters');
  });

  it('returns 500 on Supabase error', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, {
      data: undefined,
      error: { message: 'DB error' },
    });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await GET(makeRequest('http://localhost/api/items'), STUB_CONTEXT);
    expect(response.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// POST /api/items
// ---------------------------------------------------------------------------

describe('POST /api/items', () => {
  it('returns 401 when no API key and no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Test' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(401);
  });

  it('uses createAdminClient when valid x-api-key header is present', async () => {
    process.env.INGEST_API_KEY = 'secret-key-123';

    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const adminClient = { from: jest.fn().mockReturnValue(chain) };
    mockCreateAdminClient.mockReturnValue(adminClient as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Siri capture' }),
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': 'secret-key-123',
        },
      }),
    );

    expect(mockCreateAdminClient).toHaveBeenCalled();
    expect(response.status).toBe(201);

    delete process.env.INGEST_API_KEY;
  });

  it('uses createAdminClient when valid Authorization: Bearer header is present', async () => {
    process.env.INGEST_API_KEY = 'secret-key-456';

    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const adminClient = { from: jest.fn().mockReturnValue(chain) };
    mockCreateAdminClient.mockReturnValue(adminClient as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Siri capture via Bearer' }),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer secret-key-456',
        },
      }),
    );

    expect(mockCreateAdminClient).toHaveBeenCalled();
    expect(response.status).toBe(201);

    delete process.env.INGEST_API_KEY;
  });

  it('maps text field to title + raw_capture for Siri path', async () => {
    process.env.INGEST_API_KEY = 'key-789';

    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const adminClient = { from: jest.fn().mockReturnValue(chain) };
    mockCreateAdminClient.mockReturnValue(adminClient as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ text: 'buy coffee' }),
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': 'key-789',
        },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'buy coffee', raw_capture: 'buy coffee' }),
    );

    delete process.env.INGEST_API_KEY;
  });

  it('returns 400 for missing title and text', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ notes: 'no title here' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid request body');
  });

  it('returns 400 for invalid JSON body (authenticated session)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    // Must pass auth first — use session auth path with invalid JSON body
    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: 'not-valid-json',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid JSON body');
  });

  it('creates item with 201 for authenticated session', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(response.status).toBe(201);
    const body: unknown = await response.json();
    expect(body).toStrictEqual(TEST_ITEM);
  });

  it('inserts into the "items" table', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(mockSupabase.from).toHaveBeenCalledWith('items');
  });

  it('inserts item with status="active" and item_type="unclassified" as defaults', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'active',
        item_type: 'unclassified',
      }),
    );
  });

  it('inserts item with null for optional fields not provided (notes, source_url, due_date, folder_id, parent_id)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: null,
        source_url: null,
        due_date: null,
        folder_id: null,
        parent_id: null,
      }),
    );
  });

  it('uses provided item_type instead of default unclassified', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Code task', item_type: 'task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(expect.objectContaining({ item_type: 'task' }));
  });

  it('passes through non-null optional fields (notes, source_url, due_date, folder_id)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const folderId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Task with extras',
          notes: 'some notes',
          source_url: 'https://example.com',
          folder_id: folderId,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: 'some notes',
        source_url: 'https://example.com',
        folder_id: folderId,
      }),
    );
  });

  it('coerces item_type to task when parent_id is present (prevents constraint violation)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const parentId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Subtask', parent_id: parentId }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ item_type: 'task', parent_id: parentId }),
    );
  });

  it('keeps item_type code when parent_id is present (a story under a code parent — ALF-129)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const parentId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'A story', parent_id: parentId, item_type: 'code' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ item_type: 'code', parent_id: parentId }),
    );
  });

  it('keeps item_type unclassified when no parent_id is provided (top-level capture)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Root task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ item_type: 'unclassified', parent_id: null }),
    );
  });

  it('passes through intended_project_id on a top-level code capture (ALF-62)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const projectId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Add dark mode',
          item_type: 'code',
          intended_project_id: projectId,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ item_type: 'code', intended_project_id: projectId }),
    );
  });

  it('nulls intended_project_id when a parent_id is present (subtask is forced to task) (ALF-62)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const parentId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
    const projectId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Subtask',
          parent_id: parentId,
          intended_project_id: projectId,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ item_type: 'task', intended_project_id: null }),
    );
  });

  it('defaults intended_project_id to null when omitted (ALF-62)', async () => {
    const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'Plain capture' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ intended_project_id: null }),
    );
  });

  it('returns 500 on Supabase insert error', async () => {
    const chain = makeQueryChain({ data: undefined, error: { message: 'Insert error' } });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(500);
  });

  // Behaviour change (Phase 4 D4): the unique/FK Postgres codes are now mapped to
  // 409/400 in every handler (previously only /api/projects mapped 23505) — see
  // mapSupabaseError. Proven here on a non-projects resource.
  it('returns 409 on a unique-constraint violation (23505)', async () => {
    const chain = makeQueryChain({
      data: undefined,
      error: { message: 'duplicate key value', code: '23505' },
    });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(409);
  });

  it('returns 400 on a foreign-key violation (23503)', async () => {
    const chain = makeQueryChain({
      data: undefined,
      error: { message: 'fk violation', code: '23503' },
    });
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await POST(
      makeRequest('http://localhost/api/items', {
        method: 'POST',
        body: JSON.stringify({ title: 'New task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(response.status).toBe(400);
  });
});

async function postDue(body: Record<string, unknown>) {
  const chain = makeQueryChain({ data: TEST_ITEM, error: undefined });
  const mockSupabase = {
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
    from: jest.fn().mockReturnValue(chain),
  };
  mockCreateClient.mockResolvedValue(mockSupabase as never);
  const response = await POST(
    makeRequest('http://localhost/api/items', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  return { response, chain };
}

it('POST /api/items never marks a capture as a Claude session’s, whatever the body says', async () => {
  const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
  mockCreateClient.mockResolvedValue(mockSupabase as never);
  await POST(
    makeRequest('http://localhost/api/items', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Mine',
        created_by_agent: true,
        source_session_id: 'session_01AbCd',
      }),
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const [[inserted]] = mockSupabase._chain.insert.mock.calls as [[object]];
  expect(inserted).toMatchObject({ title: 'Mine' });
  expect(inserted).not.toHaveProperty('created_by_agent');
  expect(inserted).not.toHaveProperty('source_session_id');
});

describe('POST /api/items — due_time', () => {
  it('inserts the time beside its date', async () => {
    const { chain } = await postDue({
      title: 'Dentist',
      due_date: '2026-10-04',
      due_time: '15:00',
    });
    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ due_date: '2026-10-04', due_time: '15:00' }),
    );
  });

  it('inserts a null time when none is given', async () => {
    const { chain } = await postDue({ title: 'Dentist' });
    expect(chain.insert).toHaveBeenCalledWith(expect.objectContaining({ due_time: null }));
  });

  it.each([
    ['a time with no date', { title: 'x', due_time: '15:00' }],
    ['a time with a null date', { title: 'x', due_date: null, due_time: '15:00' }],
    ['a malformed time', { title: 'x', due_date: '2026-10-04', due_time: '3pm' }],
  ])('rejects %s with 400', async (_label, body) => {
    const { response, chain } = await postDue(body);
    expect(response.status).toBe(400);
    expect(chain.insert).not.toHaveBeenCalled();
  });
});

/** The `item_type` a POST with `body` inserts. */
async function insertedType(body: Record<string, unknown>): Promise<unknown> {
  const { chain } = await postDue(body);
  const [row] = chain.insert.mock.calls[0] as [{ item_type: unknown }];
  return row.item_type;
}

describe('POST /api/items — a bare link is an article', () => {
  const LINK = 'https://worksinprogress.co/issue/x';
  const originalEnvironment = { ...process.env };

  function configure(configured: boolean): void {
    process.env = { ...originalEnvironment };
    for (const name of [
      'INSTAPAPER_CONSUMER_KEY',
      'INSTAPAPER_CONSUMER_SECRET',
      'INSTAPAPER_ACCESS_TOKEN',
      'INSTAPAPER_ACCESS_TOKEN_SECRET',
    ]) {
      process.env[name] = configured ? 'set' : '';
    }
  }

  beforeEach(() => {
    configure(true);
  });

  afterAll(() => {
    process.env = originalEnvironment;
  });

  it.each([
    ['text alone', { text: LINK }],
    ['a title', { title: LINK }],
    ['null folder and parent', { text: LINK, folder_id: null, parent_id: null }],
  ])('types a capture with %s as an article', async (_label, body) => {
    expect(await insertedType(body)).toBe('article');
  });

  it('keeps the link as the title and leaves source_url empty', async () => {
    const { chain } = await postDue({ text: LINK });
    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ title: LINK, raw_capture: LINK, source_url: null }),
    );
  });

  it.each([
    ['words beside the link', { text: `read ${LINK}` }, 'unclassified'],
    ['a title of words over a bare-link text', { title: 'Zoning', text: LINK }, 'unclassified'],
    ['an explicit type', { text: LINK, item_type: 'task' }, 'task'],
    ['an explicit unclassified', { text: LINK, item_type: 'unclassified' }, 'unclassified'],
    ['a folder', { text: LINK, folder_id: '550e8400-e29b-41d4-a716-446655440000' }, 'unclassified'],
    ['a parent', { text: LINK, parent_id: '550e8400-e29b-41d4-a716-446655440000' }, 'task'],
  ])('leaves a capture with %s to the ordinary rules', async (_label, body, type) => {
    expect(await insertedType(body)).toBe(type);
  });

  it('captures a bare link as unclassified when Instapaper is not configured', async () => {
    configure(false);
    expect(await insertedType({ text: LINK })).toBe('unclassified');
  });

  it('accepts an explicit article', async () => {
    expect(await insertedType({ title: `read ${LINK}`, item_type: 'article' })).toBe('article');
  });
});
