/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import {
  DRAINED,
  DRAINED_ID,
  LEAD,
  LEAD_ID,
  SIBLING,
  SIBLING_ID,
  STRANGER,
  STRANGER_ID,
  threadDouble,
  threadRequest,
} from '@/lib/api/thread-route-fixtures';
import { createClient } from '@/lib/supabase/server';

import { POST } from './route';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const mockCreateClient = jest.mocked(createClient);

const ITEM = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'Needs the Q3 invoice approved.',
};

function rpcResult(created = true) {
  return {
    data: {
      item: ITEM,
      message: { ...LEAD, cleared_by: 'inbox_item', inbox_item_id: ITEM.id },
      cleared: [{ ...SIBLING, cleared_by: 'inbox_item', inbox_item_id: ITEM.id }],
      created,
    },
    error: undefined,
  };
}

function signedIn(read: unknown[], rpc: Parameters<typeof threadDouble>[2] = rpcResult()) {
  const supabase = threadDouble(read, [], rpc);
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

const makeItem = (body: unknown) =>
  POST(threadRequest('inbox-item', body), { params: Promise.resolve({}) });

describe('POST /api/comms/threads/inbox-item', () => {
  it('builds one item from the lead and asks the RPC to clear the rest of the thread to it', async () => {
    const supabase = signedIn([LEAD, SIBLING]);

    const response = await makeItem({ message_ids: [SIBLING_ID, LEAD_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(201);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('comm_create_inbox_item', {
      p_message: LEAD_ID,
      p_title: 'Needs the Q3 invoice approved.',
      p_notes: 'From Dana Whitfield via RealPlay\n\nCan you approve the Q3 invoice?',
      p_source_url: 'message://%3Cinvoice-99@realplay.example%3E',
      p_also_clear: [SIBLING_ID],
    });
    expect(supabase.table('items').insert).not.toHaveBeenCalled();
  });

  it('returns the item and every message it cleared', async () => {
    signedIn([LEAD, SIBLING]);

    const response = await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    const { data } = rpcResult();
    await expect(response.json()).resolves.toEqual({
      messages: [data.message, ...data.cleared],
      item: ITEM,
      created: true,
    });
  });

  it('answers 200 with the same item when a retry reused it — no second item', async () => {
    signedIn([LEAD, SIBLING], rpcResult(false));

    const response = await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ item: ITEM, created: false }),
    );
  });

  it('does not ask to clear a message a reply already drained', async () => {
    const supabase = signedIn([LEAD, SIBLING, DRAINED]);

    await makeItem({ message_ids: [LEAD_ID, SIBLING_ID, DRAINED_ID], lead_id: LEAD_ID });

    expect(supabase.rpc).toHaveBeenCalledWith(
      'comm_create_inbox_item',
      expect.objectContaining({ p_also_clear: [SIBLING_ID] }),
    );
  });

  it('keeps a lead a reply drained as it is and builds the item from the newest loudest open message', async () => {
    const drainedLead = { ...LEAD, cleared_at: DRAINED.cleared_at, cleared_by: 'reply' };
    const supabase = signedIn([drainedLead, SIBLING]);

    await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    expect(supabase.rpc).toHaveBeenCalledWith(
      'comm_create_inbox_item',
      expect.objectContaining({ p_message: SIBLING_ID, p_also_clear: [] }),
    );
  });

  it('answers 409 and creates nothing when no drawn message is still waiting', async () => {
    const supabase = signedIn([
      { ...LEAD, cleared_at: DRAINED.cleared_at, cleared_by: 'reply' },
      DRAINED,
    ]);

    const response = await makeItem({ message_ids: [LEAD_ID, DRAINED_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('retries through a lead already cleared to an item, so the RPC reuses it', async () => {
    const linkedLead = {
      ...LEAD,
      cleared_at: DRAINED.cleared_at,
      cleared_by: 'inbox_item',
      inbox_item_id: ITEM.id,
    };
    const supabase = signedIn([linkedLead, SIBLING], rpcResult(false));

    await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    expect(supabase.rpc).toHaveBeenCalledWith(
      'comm_create_inbox_item',
      expect.objectContaining({ p_message: LEAD_ID, p_also_clear: [SIBLING_ID] }),
    );
  });

  it('refuses ids from two threads with 400 and creates nothing', async () => {
    const supabase = signedIn([LEAD, STRANGER]);

    const response = await makeItem({ message_ids: [LEAD_ID, STRANGER_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing id and creates nothing', async () => {
    const supabase = signedIn([SIBLING]);

    const response = await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(404);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('answers 500 when the RPC hands back an unexpected shape', async () => {
    signedIn([LEAD, SIBLING], { data: { item: ITEM }, error: undefined });

    const response = await makeItem({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID });

    expect(response.status).toBe(500);
  });
});
