/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { createClient } from '@/lib/supabase/server';

import { DELETE, PATCH } from './route';

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}));
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: jest.fn(),
}));

const mockCreateClient = jest.mocked(createClient);

const TEST_USER = { id: 'user-123' };
const TEST_ITEM = { id: 'item-1', title: 'Updated', status: 'active' };
// A fixed, deterministic UUID — the [id] segment is now UUID-validated (parseUUID),
// so the fixture id must be a real UUID (a placeholder like 'item-1' would 400).
const TEST_ID = '00000000-0000-4000-8000-000000000001';

interface MockResult {
  data: unknown;
  error: { message: string } | undefined;
}

function makeQueryChain(result: MockResult) {
  return {
    select: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue(result),
  };
}

function makeMockSupabase(user: { id: string } | undefined, result: MockResult) {
  const chain = makeQueryChain(result);
  return {
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user } }) },
    from: jest.fn().mockReturnValue(chain),
    _chain: chain,
  };
}

/** Extract the first-call first-arg from a mock as a plain object. */
function firstCallArg(mockFn: jest.Mock): Record<string, unknown> {
  const calls = mockFn.mock.calls as [Record<string, unknown>][];
  const firstCall = calls[0];
  if (!firstCall) throw new Error('mock was never called');
  return firstCall[0];
}

const routeContext = { params: Promise.resolve({ id: TEST_ID }) };

// ---------------------------------------------------------------------------
// PATCH /api/items/[id]
// ---------------------------------------------------------------------------

/** PATCH the test item with `body` and return the payload the route built for Supabase. */
async function patchWith(body: unknown): Promise<Record<string, unknown>> {
  const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
  mockCreateClient.mockResolvedValue(mockSupabase as never);
  await PATCH(
    new Request(`http://localhost/api/items/${TEST_ID}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
    routeContext,
  );
  return firstCallArg(mockSupabase._chain.update);
}

/**
 * PATCH a row stored with the given type and residency with `body`: the response, and the update
 * mock (so a refusal can be shown to have written nothing).
 */
async function patchStoredRow(
  stored: { item_type: string; dispatched_at: string | null },
  body: unknown,
) {
  const mockSupabase = makeMockSupabase(TEST_USER, {
    data: { ...TEST_ITEM, ...stored },
    error: undefined,
  });
  mockCreateClient.mockResolvedValue(mockSupabase as never);
  const response = await PATCH(
    new Request(`http://localhost/api/items/${TEST_ID}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
    routeContext,
  );
  return { response, update: mockSupabase._chain.update };
}

const DISPATCHED_AT = '2026-09-01T00:00:00.000Z';

/** PATCH a row that is stored as Inbox knowledge with `body`. */
function patchKnowledge(body: unknown) {
  return patchStoredRow({ item_type: 'knowledge', dispatched_at: null }, body);
}

/** PATCH a row that is stored as Inbox research with `body`. */
function patchResearch(body: unknown) {
  return patchStoredRow({ item_type: 'research', dispatched_at: null }, body);
}

/** PATCH a row stored as a dispatched task with `body`. */
function patchDispatchedTask(body: unknown) {
  return patchStoredRow({ item_type: 'task', dispatched_at: DISPATCHED_AT }, body);
}

const KNOWLEDGE_REFUSAL = 'A knowledge item leaves the Inbox only by being sent to the wiki';
const RESEARCH_REFUSAL = 'A research item leaves the Inbox only by being dispatched to research';

describe('PATCH /api/items/[id]', () => {
  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(401);
  });

  it('returns 400 when the id is not a valid UUID', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request('http://localhost/api/items/not-a-uuid', {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid body (bad status value)', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid request body');
  });

  it('returns 400 for invalid JSON body', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: 'not-valid-json',
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid JSON body');
  });

  it('updates item and returns it on success', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toStrictEqual(TEST_ITEM);
  });

  it('sends only title in update payload when only title is provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'New title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).toStrictEqual(['title']);
    expect(payload['title']).toBe('New title');
  });

  it('does NOT include title in update payload when title is absent from body', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    // title key must NOT be present in the payload (strict PATCH semantics)
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('title');
  });

  it('includes notes in update payload when notes is provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ notes: 'new notes' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ notes: 'new notes' });
  });

  it('does NOT include notes in payload when notes is absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('notes');
  });

  it('includes source_url in update payload when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ source_url: 'https://example.com' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ source_url: 'https://example.com' });
  });

  it('does NOT include source_url in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('source_url');
  });

  it('includes priority in update payload when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ priority: 'high' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ priority: 'high' });
  });

  it('includes priority: null in payload to clear it', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ priority: null }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ priority: null });
  });

  it('does NOT include priority in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('priority');
  });

  it('returns 400 for an invalid priority value', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ priority: 'urgent' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it('includes due_date in update payload when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ due_date: '2026-12-31' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ due_date: '2026-12-31' });
  });

  it('does NOT include due_date in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('due_date');
  });

  it('includes folder_id in update payload when provided', async () => {
    const folderId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ folder_id: folderId }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ folder_id: folderId });
  });

  it('does NOT include folder_id in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('folder_id');
  });

  it('neither sets nor clears who filed the item', async () => {
    const edit = { title: 'Reworded', created_by_agent: false, source_session_id: null };
    await expect(patchWith(edit)).resolves.toStrictEqual({ title: 'Reworded' });
  });

  // The two pre-factory hints became PATCHable in ALF-170 (before that the project hint was
  // insert-only): present maps into the payload, null clears, absent stays out.
  describe('the pre-factory hints (intended_project_id / intended_epic_id)', () => {
    const PROJECT_ID = 'a1b2c3d4-e5f6-4a0b-8c1d-2e3f4a5b6c7d';
    const EPIC_ID = 'b2c3d4e5-f6a7-4b0c-8d1e-3f4a5b6c7d8e';

    it('maps both hints into the payload when provided', async () => {
      const payload = await patchWith({
        intended_project_id: PROJECT_ID,
        intended_epic_id: EPIC_ID,
      });
      expect(payload).toEqual({ intended_project_id: PROJECT_ID, intended_epic_id: EPIC_ID });
    });

    it('maps null through to clear either hint', async () => {
      const payload = await patchWith({ intended_project_id: null, intended_epic_id: null });
      expect(payload).toEqual({ intended_project_id: null, intended_epic_id: null });
    });

    it('leaves both hints out of the payload when absent', async () => {
      const payload = await patchWith({ title: 'Only title' });
      expect(Object.keys(payload)).not.toContain('intended_project_id');
      expect(Object.keys(payload)).not.toContain('intended_epic_id');
    });
  });

  // `dispatched` is an INTENT, not a column: the route authors the instant, so no caller can
  // backdate residency. The three cases are the whole contract.
  describe('the `dispatched` intent maps onto dispatched_at', () => {
    it('true stamps a server-authored timestamp', async () => {
      const payload = await patchWith({ dispatched: true });
      expect(typeof payload['dispatched_at']).toBe('string');
      // A real instant, not an echo of anything the caller sent.
      expect(Number.isNaN(Date.parse(String(payload['dispatched_at'])))).toBe(false);
    });

    it('false returns the item to the Inbox', async () => {
      const payload = await patchWith({ dispatched: false });
      expect(payload['dispatched_at']).toBeNull();
    });

    it('absent leaves residency untouched, and never leaks the virtual field itself', async () => {
      const payload = await patchWith({ title: 'Only title' });
      expect(Object.keys(payload)).not.toContain('dispatched_at');
      expect(Object.keys(payload)).not.toContain('dispatched');
    });

    // Knowledge leaves the Inbox only through POST /api/wiki/items: stamped here, it would need no
    // folder (migration 0038) and so render in no view at all.
    describe('refuses to stamp a knowledge row dispatched', () => {
      it('409s a row that is already knowledge, and writes nothing', async () => {
        const { response, update } = await patchKnowledge({ dispatched: true });
        expect(response.status).toBe(409);
        const body = (await response.json()) as { error: string };
        expect(body.error).toMatch(/knowledge/i);
        expect(update).not.toHaveBeenCalled();
      });

      it('409s a row retyped to knowledge in the same PATCH', async () => {
        const { response, update } = await patchKnowledge({
          item_type: 'knowledge',
          dispatched: true,
        });
        expect(response.status).toBe(409);
        expect(update).not.toHaveBeenCalled();
      });

      it('still lets a knowledge row retyped to a task be dispatched', async () => {
        const { response, update } = await patchKnowledge({ item_type: 'task', dispatched: true });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });

      it('still returns a knowledge row to the Inbox', async () => {
        const { response } = await patchKnowledge({ dispatched: false });
        expect(response.status).toBe(200);
      });
    });

    // The same folderless state is reachable from the other side: retyping a dispatched row.
    describe('refuses to retype a dispatched row to knowledge', () => {
      it('409s a folderless retype of a dispatched task, and writes nothing', async () => {
        const { response, update } = await patchDispatchedTask({
          item_type: 'knowledge',
          folder_id: null,
        });
        expect(response.status).toBe(409);
        const body = (await response.json()) as { error: string };
        expect(body.error).toMatch(/knowledge/i);
        expect(update).not.toHaveBeenCalled();
      });

      it('still lets the retype ride a return to the Inbox', async () => {
        const { response, update } = await patchDispatchedTask({
          item_type: 'knowledge',
          dispatched: false,
        });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });

      it('still lets an Inbox row be retyped to knowledge', async () => {
        const { response, update } = await patchKnowledge({ item_type: 'knowledge' });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });
    });

    // The same rule for research, whose only way out is POST /api/reader/research: stamped here,
    // the row would need no folder and render in no view, and would never become a Reader post.
    describe('refuses to stamp a research row dispatched', () => {
      it('409s a row that is already research, and writes nothing', async () => {
        const { response, update } = await patchResearch({ dispatched: true });
        expect(response.status).toBe(409);
        const body = (await response.json()) as { error: string };
        expect(body.error).toBe(RESEARCH_REFUSAL);
        expect(update).not.toHaveBeenCalled();
      });

      it('409s a row retyped to research in the same PATCH', async () => {
        const { response, update } = await patchStoredRow(
          { item_type: 'task', dispatched_at: null },
          { item_type: 'research', dispatched: true },
        );
        expect(response.status).toBe(409);
        expect(update).not.toHaveBeenCalled();
      });

      it('still lets a research row retyped to a task be dispatched', async () => {
        const { response, update } = await patchResearch({ item_type: 'task', dispatched: true });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });

      it('still returns a research row to the Inbox', async () => {
        const { response } = await patchResearch({ dispatched: false });
        expect(response.status).toBe(200);
      });
    });

    describe('refuses to retype a dispatched row to research', () => {
      it('409s a folderless retype of a dispatched task, and writes nothing', async () => {
        const { response, update } = await patchDispatchedTask({
          item_type: 'research',
          folder_id: null,
        });
        expect(response.status).toBe(409);
        const body = (await response.json()) as { error: string };
        expect(body.error).toBe(RESEARCH_REFUSAL);
        expect(update).not.toHaveBeenCalled();
      });

      it('still lets the retype ride a return to the Inbox', async () => {
        const { response, update } = await patchDispatchedTask({
          item_type: 'research',
          dispatched: false,
        });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });

      it('still lets an Inbox row be retyped to research', async () => {
        const { response, update } = await patchResearch({ item_type: 'research' });
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });
    });

    // And for articles, whose only way out is POST /api/reader/articles.
    describe('refuses to leave an article dispatched', () => {
      const ARTICLE_REFUSAL = 'An article leaves the Inbox only by being dispatched to the Reader';

      it.each([
        [
          'stamping an Inbox article',
          { item_type: 'article', dispatched_at: null },
          { dispatched: true },
        ],
        [
          'retyping and stamping in one PATCH',
          { item_type: 'task', dispatched_at: null },
          { item_type: 'article', dispatched: true },
        ],
        [
          'retyping a dispatched task',
          { item_type: 'task', dispatched_at: DISPATCHED_AT },
          { item_type: 'article' },
        ],
      ])('409s %s, and writes nothing', async (_label, stored, body) => {
        const { response, update } = await patchStoredRow(stored, body);
        expect(response.status).toBe(409);
        expect(((await response.json()) as { error: string }).error).toBe(ARTICLE_REFUSAL);
        expect(update).not.toHaveBeenCalled();
      });

      it('still lets an Inbox row be retyped to an article', async () => {
        const { response, update } = await patchStoredRow(
          { item_type: 'task', dispatched_at: null },
          { item_type: 'article' },
        );
        expect(response.status).toBe(200);
        expect(update).toHaveBeenCalled();
      });
    });

    // Each guarded type answers in its own words, and it is the type the row ENDS as that names
    // the refusal — so a retype between the two names the destination it lands on.
    describe('names the refusal for the type the row ends as', () => {
      it('keeps the knowledge wording word for word', async () => {
        const { response } = await patchKnowledge({ dispatched: true });
        expect(response.status).toBe(409);
        expect(((await response.json()) as { error: string }).error).toBe(KNOWLEDGE_REFUSAL);
      });

      it('names research for a dispatched knowledge row retyped to research', async () => {
        const { response, update } = await patchStoredRow(
          { item_type: 'knowledge', dispatched_at: DISPATCHED_AT },
          { item_type: 'research' },
        );
        expect(response.status).toBe(409);
        expect(((await response.json()) as { error: string }).error).toBe(RESEARCH_REFUSAL);
        expect(update).not.toHaveBeenCalled();
      });

      it('names knowledge for a dispatched research row retyped to knowledge', async () => {
        const { response, update } = await patchStoredRow(
          { item_type: 'research', dispatched_at: DISPATCHED_AT },
          { item_type: 'knowledge' },
        );
        expect(response.status).toBe(409);
        expect(((await response.json()) as { error: string }).error).toBe(KNOWLEDGE_REFUSAL);
        expect(update).not.toHaveBeenCalled();
      });
    });

    it('rides alongside folder_id as one coherent write', async () => {
      const folderId = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
      const payload = await patchWith({ folder_id: folderId, dispatched: true });
      expect(payload['folder_id']).toBe(folderId);
      expect(payload['dispatched_at']).not.toBeNull();
    });
  });

  it('includes parent_id in update payload when provided', async () => {
    const parentId = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789';
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ parent_id: parentId }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ parent_id: parentId });
  });

  it('does NOT include parent_id in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('parent_id');
  });

  it('includes item_type in update payload when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ item_type: 'task' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ item_type: 'task' });
  });

  it('does NOT include item_type in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('item_type');
  });

  it('includes status in update payload when provided', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(chain.update).toHaveBeenCalledWith({ status: 'completed' });
  });

  it('does NOT include status in payload when absent', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Only title' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    const payload = firstCallArg(chain.update);
    expect(Object.keys(payload)).not.toContain('status');
  });

  it('updates the "items" table filtering by the correct id', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );

    const chain = mockSupabase._chain;
    expect(mockSupabase.from).toHaveBeenCalledWith('items');
    expect(chain.eq).toHaveBeenCalledWith('id', TEST_ID);
  });

  it('returns 500 on Supabase error', async () => {
    const mockSupabase = makeMockSupabase(TEST_USER, {
      data: undefined,
      error: { message: 'DB error' },
    });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await PATCH(
      new Request(`http://localhost/api/items/${TEST_ID}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      routeContext,
    );
    expect(response.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/items/[id]
// ---------------------------------------------------------------------------

describe('DELETE /api/items/[id]', () => {
  it('returns 401 when no session', async () => {
    const mockSupabase = makeMockSupabase(undefined, { data: undefined, error: undefined });
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await DELETE(
      new Request(`http://localhost/api/items/${TEST_ID}`),
      routeContext,
    );
    expect(response.status).toBe(401);
  });

  it('returns 400 when the id is not a valid UUID', async () => {
    const chain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: undefined, error: undefined }),
    };
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await DELETE(new Request('http://localhost/api/items/not-a-uuid'), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it('returns { success: true } on successful deletion', async () => {
    // For DELETE the chain ends with .eq() resolving directly (no .single())
    const chain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: undefined, error: undefined }),
    };
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await DELETE(
      new Request(`http://localhost/api/items/${TEST_ID}`),
      routeContext,
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toStrictEqual({ success: true });
  });

  it('deletes from the "items" table filtering by the correct id', async () => {
    const chain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: undefined, error: undefined }),
    };
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    await DELETE(new Request(`http://localhost/api/items/${TEST_ID}`), routeContext);

    expect(mockSupabase.from).toHaveBeenCalledWith('items');
    expect(chain.eq).toHaveBeenCalledWith('id', TEST_ID);
  });

  it('returns 500 on Supabase error', async () => {
    const chain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: undefined, error: { message: 'DB error' } }),
    };
    const mockSupabase = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: TEST_USER } }) },
      from: jest.fn().mockReturnValue(chain),
    };
    mockCreateClient.mockResolvedValue(mockSupabase as never);

    const response = await DELETE(
      new Request(`http://localhost/api/items/${TEST_ID}`),
      routeContext,
    );
    expect(response.status).toBe(500);
  });
});

async function patchDue(body: Record<string, unknown>) {
  const mockSupabase = makeMockSupabase(TEST_USER, { data: TEST_ITEM, error: undefined });
  mockCreateClient.mockResolvedValue(mockSupabase as never);
  const response = await PATCH(
    new Request(`http://localhost/api/items/${TEST_ID}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
    routeContext,
  );
  return { response, chain: mockSupabase._chain, from: mockSupabase.from };
}

describe('PATCH /api/items/[id] — due_time', () => {
  it('forwards a time, and a null that clears it', async () => {
    const set = await patchDue({ due_time: '15:00' });
    expect(set.chain.update).toHaveBeenCalledWith({ due_time: '15:00' });
    const cleared = await patchDue({ due_date: null, due_time: null });
    expect(cleared.chain.update).toHaveBeenCalledWith({ due_date: null, due_time: null });
  });

  it.each([
    ['a time while clearing the date', { due_date: null, due_time: '15:00' }],
    ['a time with seconds', { due_time: '15:00:00' }],
    ['an out-of-range hour', { due_time: '25:00' }],
  ])('rejects %s with 400', async (_label, body) => {
    const { response, from } = await patchDue(body);
    expect(response.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
});
