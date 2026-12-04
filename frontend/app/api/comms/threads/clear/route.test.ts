/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSignedOutDouble } from '@/lib/api/supabase-route-double';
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

const clear = (body: unknown) =>
  POST(threadRequest('clear', body), { params: Promise.resolve({}) });

describe('POST /api/comms/threads/clear', () => {
  it('leaves a drawn message that has left the queue since — e.g. a re-run moved it to FYI', async () => {
    const supabase = signedIn([LEAD, { ...SIBLING, tier: 'fyi' }]);

    await clear({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID, exit: 'not_replying' });

    expect(supabase.table('comm_messages').in).toHaveBeenCalledWith('id', [LEAD_ID]);
  });

  it('clears every drawn, still-open message as not_replying and returns the rows written', async () => {
    const cleared = [
      { ...LEAD, cleared_by: 'not_replying' },
      { ...SIBLING, cleared_by: 'not_replying' },
    ];
    const supabase = signedIn([LEAD, SIBLING], cleared);

    const response = await clear({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ messages: cleared });
    const write = supabase.table('comm_messages');
    expect(write.update).toHaveBeenCalledWith({
      cleared_at: expect.any(String) as unknown,
      cleared_by: 'not_replying',
    });
    expect(write.in).toHaveBeenCalledWith('id', [LEAD_ID, SIBLING_ID]);
    // Guarded in the write itself, so a reply landing between the read and the update still wins.
    expect(write.is).toHaveBeenCalledWith('cleared_at', null);
  });

  it('records no correction — declining is not disagreeing', async () => {
    const supabase = signedIn([LEAD, SIBLING]);

    await clear({ message_ids: [LEAD_ID, SIBLING_ID], lead_id: LEAD_ID, exit: 'not_replying' });

    expect(supabase.table('comm_corrections').insert).not.toHaveBeenCalled();
  });

  it('leaves a message a reply already drained out of the write, without failing', async () => {
    const supabase = signedIn([LEAD, DRAINED]);

    const response = await clear({
      message_ids: [LEAD_ID, DRAINED_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(200);
    expect(supabase.table('comm_messages').in).toHaveBeenCalledWith('id', [LEAD_ID]);
  });

  it('refuses ids from two threads with 400 and writes nothing', async () => {
    const supabase = signedIn([LEAD, STRANGER]);

    const response = await clear({
      message_ids: [LEAD_ID, STRANGER_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(400);
    expect(supabase.table('comm_messages').update).not.toHaveBeenCalled();
  });

  it('answers 404 when any drawn id is gone, and writes nothing', async () => {
    const supabase = signedIn([LEAD]);

    const response = await clear({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(404);
    expect(supabase.table('comm_messages').update).not.toHaveBeenCalled();
  });

  it('refuses a lead that is not one of the drawn ids with 400, before reading anything', async () => {
    const supabase = signedIn([LEAD, SIBLING]);

    const response = await clear({
      message_ids: [SIBLING_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('accepts only not_replying — "nothing to answer" is a per-message correction', async () => {
    signedIn([LEAD, SIBLING]);

    const response = await clear({
      message_ids: [LEAD_ID, SIBLING_ID],
      lead_id: LEAD_ID,
      exit: 'nothing_to_answer',
    });

    expect(response.status).toBe(400);
  });

  it('answers 401 without a session', async () => {
    mockCreateClient.mockResolvedValue(makeSignedOutDouble() as never);

    const response = await clear({
      message_ids: [LEAD_ID],
      lead_id: LEAD_ID,
      exit: 'not_replying',
    });

    expect(response.status).toBe(401);
  });
});
