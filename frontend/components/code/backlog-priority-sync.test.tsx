import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { stableSorted } from '@/lib/sort';
import { renderWithProviders } from '@/lib/test-utils';
import type { CodeItem, CodeStory, Epic, Project } from '@/lib/types';

import { Backlog } from './backlog';

// ALF-250: what the Backlog shows while its priority writes are still on their way to the server.
// The api-client is backed by a fake server that applies a write only when the test says so, which
// is the window every one of these defects lived in.
jest.mock('@/lib/api-client');

let mockEmitCodeItem: ((payload: { new: CodeItem }) => void) | undefined;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = {
      on: (
        _event: string,
        filter: { table?: string },
        handler: (payload: { new: CodeItem }) => void,
      ) => {
        if (filter.table === 'code_items') mockEmitCodeItem = handler;
        return channel;
      },
      subscribe: () => channel,
    };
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

const PROJECT_2: Project = { ...PROJECT, id: 'p2', key: 'RLP', name: 'Relay' };

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Refinement',
  notes: null,
  ref_number: 3,
  ref: 'ALF-3',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

function makeStory(id: string, priority: number, projectId = 'p1'): CodeStory {
  return {
    item_id: id,
    project_id: projectId,
    epic_id: 'e1',
    ref_number: 1,
    ref: `ALF-${id}`,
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
    code_created_at: '2025-01-01T00:00:00Z',
    code_updated_at: '2025-01-01T00:00:00Z',
    title: `Story ${id}`,
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Refinement',
    epic_ref: 'ALF-3',
    epic_archived_at: null,
    epic_spec_path: null,
    priority,
  };
}

function sidecar(story: CodeStory, priority = story.priority ?? 0): CodeItem {
  return {
    item_id: story.item_id ?? '',
    project_id: story.project_id ?? '',
    epic_id: 'e1',
    ref_number: 1,
    ref: story.ref ?? '',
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

/** The server's side of the priority writes: nothing is applied until `answer()`. */
function fakeServer(seed: CodeStory[]) {
  const rows = seed.map((story) => ({ ...story }));
  const received: string[] = [];
  const waiting: { run: () => CodeItem[]; resolve: (saved: CodeItem[]) => void }[] = [];

  const find = (ref: string): CodeStory => {
    const row = rows.find((candidate) => candidate.ref === ref);
    if (row === undefined) throw new Error(`no such story ${ref}`);
    return row;
  };
  const receive = (label: string, run: () => CodeItem[]) => {
    received.push(label);
    return new Promise<CodeItem[]>((resolve) => {
      waiting.push({ run, resolve });
    });
  };

  jest.mocked(api.reorderCode).mockImplementation((a, b) =>
    receive(`swap ${a} ${b}`, () => {
      const first = find(a);
      const second = find(b);
      [first.priority, second.priority] = [second.priority, first.priority];
      return [sidecar(first), sidecar(second)];
    }),
  );
  jest.mocked(api.moveCode).mockImplementation((ref, toTop) =>
    receive(`${toTop ? 'top' : 'bottom'} ${ref}`, () => {
      const target = find(ref);
      const others = rows.filter((row) => row !== target).map((row) => row.priority ?? 0);
      target.priority = toTop ? Math.min(...others) - 1 : Math.max(...others) + 1;
      return [sidecar(target)];
    }),
  );
  jest
    .mocked(api.listCode)
    .mockImplementation(() => Promise.resolve(rows.map((row) => ({ ...row }))));

  /** Apply and answer the oldest unanswered write. */
  const answer = async () => {
    const next = waiting.shift();
    await act(async () => {
      next?.resolve(next.run());
      await Promise.resolve();
    });
  };

  return {
    received,
    answer,
    /** Keep answering until no write is waiting or being queued. */
    async drain() {
      await settle();
      while (waiting.length > 0) {
        await answer();
        await settle();
      }
    },
    order: () =>
      stableSorted(rows, (a, b) => (a.priority ?? 0) - (b.priority ?? 0)).map((row) => row.ref),
  };
}

/** Let any client-side delay before a write is sent run out. */
async function settle() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

function rowOrder(): string[] {
  return screen
    .getAllByRole('button', { name: /Move .+ up/ })
    .map((button) => /Move (\S+) up/.exec(button.getAttribute('aria-label') ?? '')?.[1] ?? '');
}

function setup(stories: CodeStory[], projects: Project[] = [PROJECT]) {
  const server = fakeServer(stories);
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Backlog />, { projects, epics: [EPIC], stories });
  const click = (name: string) => user.click(screen.getByRole('button', { name }));
  return { server, user, click };
}

const abc = () => [makeStory('a', 1), makeStory('b', 2), makeStory('c', 3)];

describe('Backlog priority sync (ALF-250)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('never steps a row back while the server is still catching up', async () => {
    const { server, click } = setup(abc());
    await click('Move ALF-a down');
    await click('Move ALF-a down');
    await settle();

    await server.answer();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);

    await server.drain();
    expect(rowOrder()).toEqual(['ALF-b', 'ALF-c', 'ALF-a']);
    expect(server.order()).toEqual(rowOrder());
  });

  it('sends one write at a time, even when a second burst starts before the first is saved', async () => {
    const { server, click } = setup(abc());
    await click('Move ALF-a down');
    await settle();
    await click('Move ALF-a down');
    await settle();

    expect(server.received).toEqual(['swap ALF-a ALF-b']);

    await server.drain();
    expect(server.received).toEqual(['swap ALF-a ALF-b', 'swap ALF-a ALF-c']);
  });

  it('sends writes from different rows and buttons in the order they were clicked', async () => {
    const { server, click } = setup(abc());
    await click('Move ALF-a down'); // b a c
    await click('Move ALF-c to top of list'); // c b a
    await click('Move ALF-a up'); // c a b
    const shown = rowOrder();

    await server.drain();

    expect(server.received).toEqual(['swap ALF-a ALF-b', 'top ALF-c', 'swap ALF-a ALF-b']);
    expect(rowOrder()).toEqual(shown);
    expect(server.order()).toEqual(shown);
  });

  it('ignores the passing priority a realtime echo of its own swap carries', async () => {
    const stories = abc();
    const { server, click } = setup(stories);
    const [, b] = stories;
    if (b === undefined) throw new Error('seed');
    await click('Move ALF-b down');
    await server.drain();

    // `swap_code_priority` parks one row below every rank before landing it, and realtime
    // replays that step — often after the request has already been answered.
    await act(async () => {
      mockEmitCodeItem?.({ new: sidecar(b, 0) });
      await Promise.resolve();
    });

    expect(rowOrder()).toEqual(['ALF-a', 'ALF-c', 'ALF-b']);
  });

  it('picks up a re-rank made somewhere else', async () => {
    const stories = abc();
    const { click, server } = setup(stories);
    const c = stories[2];
    if (c === undefined) throw new Error('seed');
    // Another tab sends c to the top; this tab only hears about it over realtime.
    await act(async () => {
      void api.moveCode('ALF-c', true);
      await Promise.resolve();
    });
    await server.answer();
    await act(async () => {
      mockEmitCodeItem?.({ new: sidecar(c, 0) });
      await Promise.resolve();
    });

    expect(rowOrder()).toEqual(['ALF-c', 'ALF-a', 'ALF-b']);
    await click('Move ALF-c down');
    expect(rowOrder()).toEqual(['ALF-a', 'ALF-c', 'ALF-b']);
  });

  it('still saves a click whose row is filtered off the list straight afterwards', async () => {
    const { server, user, click } = setup(
      [makeStory('a', 1), makeStory('b', 2), makeStory('x', 3, 'p2')],
      [PROJECT, PROJECT_2],
    );
    await click('Move ALF-a down');
    await user.click(screen.getByRole('button', { name: /filter by project/i }));
    await user.keyboard('[ArrowDown][ArrowDown][Enter]');
    await user.keyboard('[Escape]');
    expect(rowOrder()).toEqual(['ALF-x']);

    await server.drain();

    expect(server.received).toEqual(['swap ALF-a ALF-b']);
  });
});
