import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { stableSorted } from '@/lib/sort';
import { renderWithProviders } from '@/lib/test-utils';
import type { CodeItem, CodeStory, Epic, Project } from '@/lib/types';

import { Backlog } from './backlog';

/**
 * ALF-250: the Backlog's arrows against a server that answers LATE. Each request is held until the
 * test releases it, so what the owner sees (and can click) between a click and its response is
 * pinned, not only the settled order.
 */
jest.mock('@/lib/api-client');

jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel };
    return {
      realtime: { setAuth: () => Promise.resolve() },
      channel: () => channel,
      removeChannel: () => Promise.resolve('ok'),
    };
  },
}));

const PROJECT: Project = {
  color: null,
  description: null,
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 5,
  created_at: '2025-01-01T00:00:00Z',
};

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Refinement',
  notes: null,
  ref_number: 9,
  ref: 'ALF-9',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

const IDS = ['a', 'b', 'c', 'd'];

function makeSidecar(itemId: string, priority: number): CodeItem {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: 1,
    ref: `ALF-${itemId}`,
    factory_state: 'in_development',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    created_at: '2025-01-01T00:00:00Z',
    done_at: null,
    updated_at: '2025-01-02T00:00:00Z',
    priority,
  };
}

function makeStory(itemId: string, priority: number): CodeStory {
  const { created_at, updated_at, done_at: _doneAt, ...sidecar } = makeSidecar(itemId, priority);
  return {
    ...sidecar,
    code_created_at: created_at,
    code_updated_at: updated_at,
    title: `Story ${itemId}`,
    notes: null,
    source_url: null,
    item_created_at: created_at,
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Refinement',
    epic_ref: 'ALF-9',
    epic_archived_at: null,
    epic_spec_path: null,
  };
}

/**
 * A server that applies each write when the test releases it, never before. `log` is every request
 * in the order the server received it.
 */
function heldServer() {
  const priorities = new Map(IDS.map((id, index): [string, number] => [`ALF-${id}`, index + 1]));
  const log: string[] = [];
  const held: (() => void)[] = [];
  const row = (ref: string) => makeSidecar(ref.slice(4), priorities.get(ref) ?? 0);
  const hold = (name: string, apply: () => CodeItem[]) => {
    log.push(name);
    return new Promise<CodeItem[]>((resolve) => {
      held.push(() => {
        resolve(apply());
      });
    });
  };

  jest.mocked(api.reorderCode).mockImplementation((a, b) =>
    hold(`swap ${a} ${b}`, () => {
      const first = priorities.get(a) ?? 0;
      priorities.set(a, priorities.get(b) ?? 0);
      priorities.set(b, first);
      return [row(a), row(b)];
    }),
  );
  jest.mocked(api.moveCode).mockImplementation((ref, toTop) =>
    hold(`move ${ref} ${toTop ? 'top' : 'bottom'}`, () => {
      const others = [...priorities].filter(([key]) => key !== ref).map(([, value]) => value);
      priorities.set(ref, toTop ? Math.min(...others) - 1 : Math.max(...others) + 1);
      return [row(ref)];
    }),
  );

  return {
    log,
    /** Answer the oldest unanswered request. */
    async answer() {
      await waitFor(() => {
        expect(held.length).toBeGreaterThan(0);
      });
      await act(async () => {
        held.shift()?.();
        await Promise.resolve();
      });
    },
    order: () => stableSorted([...priorities], ([, a], [, b]) => a - b).map(([ref]) => ref),
  };
}

function renderBacklog() {
  return renderWithProviders(<Backlog />, {
    projects: [PROJECT],
    epics: [EPIC],
    stories: IDS.map((id, index) => makeStory(id, index + 1)),
  });
}

function rowOrder(): string[] {
  return screen
    .getAllByRole('button', { name: /Move .+ up/ })
    .map((button) => /Move (\S+) up/.exec(button.getAttribute('aria-label') ?? '')?.[1] ?? '');
}

/** Long enough for any debounce on the network sync to have fired. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

describe('Backlog arrows while the server is still answering (ALF-250)', () => {
  it('a response to an earlier click never moves the row back up', async () => {
    const user = userEvent.setup();
    const server = heldServer();
    renderBacklog();
    const down = () => user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));

    await down();
    await down();
    await down();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);

    await server.answer();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    await server.answer();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    await server.answer();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('the arrow keeps working when clicked between two responses', async () => {
    const user = userEvent.setup();
    const server = heldServer();
    renderBacklog();
    const down = () => user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));

    await down();
    await down();
    await settle();
    await server.answer();
    await down();

    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    await server.answer();
    await server.answer();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-d', 'ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('sends one write at a time, in click order, even across rows', async () => {
    const user = userEvent.setup();
    const server = heldServer();
    renderBacklog();

    await user.click(screen.getByRole('button', { name: 'Move ALF-a down' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Move ALF-c up' }));
    await settle();
    // The second swap waits for the first: two in flight at once can 409 or land out of order.
    expect(server.log).toEqual(['swap ALF-a ALF-b']);

    await server.answer();
    await server.answer();
    expect(server.log).toEqual(['swap ALF-a ALF-b', 'swap ALF-c ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('keeps click order when a swap follows a still-debouncing jump', async () => {
    const user = userEvent.setup();
    const server = heldServer();
    renderBacklog();

    await user.click(screen.getByRole('button', { name: 'Move ALF-d to top of list' }));
    await user.click(screen.getByRole('button', { name: 'Move ALF-d down' }));
    await settle();
    await server.answer();
    await server.answer();

    expect(server.log).toEqual(['move ALF-d top', 'swap ALF-d ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('still sends a jump whose row left the list before the debounce fired', async () => {
    const user = userEvent.setup();
    const server = heldServer();
    renderBacklog();

    await user.click(screen.getByRole('button', { name: 'Move ALF-d to top of list' }));
    // Uncheck "In development": every row unmounts.
    await user.click(screen.getByRole('button', { name: /filter by status/i }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /in development/i }));
    await settle();

    expect(server.log).toEqual(['move ALF-d top']);
  });
});
