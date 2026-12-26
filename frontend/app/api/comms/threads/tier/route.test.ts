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

function signedIn(...args: Parameters<typeof threadDouble>) {
  const supabase = threadDouble(...args);
  mockCreateClient.mockResolvedValue(supabase as never);
  return supabase;
}

const retier = (body: unknown) =>
  POST(threadRequest('tier', body), { params: Promise.resolve({}) });

describe('POST /api/comms/threads/tier', () => {
  it("records exactly one correction — the lead's — and moves every drawn message", async () => {
    const moved = [
      { ...LEAD, tier: 'today', judged_by: 'owner' },
      { ...SIBLING, judged_by: 'owner' },
    ];
    const supabase = signedIn([LEAD, SIBLING], moved);

    const response = await retier({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      tier: 'today',
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ messages: moved });
    const corrections = supabase.table('comm_corrections');
    expect(corrections.insert).toHaveBeenCalledTimes(1);
    expect(corrections.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        message_id: LEAD_ID,
        model_tier: 'asap',
        chosen_tier: 'today',
        kind: 'tier_change',
        account_label: 'RealPlay',
      }),
    );
    const write = supabase.table('comm_messages');
    expect(write.update).toHaveBeenCalledWith({ tier: 'today', judged_by: 'owner' });
    expect(write.in).toHaveBeenCalledWith('id', [LEAD_ID, SIBLING_ID]);
    expect(write.is).toHaveBeenCalledWith('cleared_at', null);
  });

  it("writes nothing when the chosen tier is the thread's own — re-picking is not a correction", async () => {
    const supabase = signedIn([LEAD, SIBLING]);

    const response = await retier({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      tier: 'asap',
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ messages: [] });
    expect(supabase.table('comm_corrections').insert).not.toHaveBeenCalled();
    expect(supabase.table('comm_messages').update).not.toHaveBeenCalled();
  });

  it('does not re-open a message a reply drained meanwhile', async () => {
    const supabase = signedIn([LEAD, DRAINED]);

    await retier({ message_ids: [LEAD_ID, DRAINED_ID], lead_id: LEAD_ID, tier: 'whenever' });

    expect(supabase.table('comm_messages').in).toHaveBeenCalledWith('id', [LEAD_ID]);
  });

  it('refuses ids from two threads with 400 and records nothing', async () => {
    const supabase = signedIn([LEAD, STRANGER]);

    const response = await retier({
      message_ids: [LEAD_ID, STRANGER_ID],
      lead_id: LEAD_ID,
      tier: 'fyi',
    });

    expect(response.status).toBe(400);
    expect(supabase.table('comm_corrections').insert).not.toHaveBeenCalled();
    expect(supabase.table('comm_messages').update).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing id and records nothing', async () => {
    const supabase = signedIn([SIBLING]);

    const response = await retier({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      tier: 'fyi',
    });

    expect(response.status).toBe(404);
    expect(supabase.table('comm_corrections').insert).not.toHaveBeenCalled();
  });

  it('fails the whole verb, moving nothing, when the correction cannot be recorded', async () => {
    const supabase = signedIn([LEAD, SIBLING]);
    supabase.table('comm_corrections').single.mockResolvedValue({
      data: null,
      error: { message: 'boom' },
    });

    const response = await retier({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      tier: 'fyi',
    });

    expect(response.status).toBe(500);
    expect(supabase.table('comm_messages').update).not.toHaveBeenCalled();
  });
});
