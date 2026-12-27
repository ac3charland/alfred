/**
 * ALF-250 — the Backlog's reorder controls against a stand-in server that behaves like the real
 * one: each write applies when it is sent, its response (and its realtime echo) lands later. The
 * invariant throughout: the order on screen is the order the clicks asked for, and the server ends
 * up agreeing with it.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { BacklogList } from '@/components/code/backlog/backlog-list';
import * as api from '@/lib/api-client';
import { stableSorted } from '@/lib/sort';
import { CodeProvider, DEFAULT_BACKLOG_STATUSES, useBacklog } from '@/lib/stores/code-store';
import type { CodeItem, CodeStory } from '@/lib/types';

jest.mock('@/lib/api-client');

let mockRealtimeHandler: ((payload: { new: CodeItem }) => void) | undefined;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = {
      on: (_event: string, filter: { table?: string }, handler: (payload: never) => void) => {
        if (filter.table === 'code_items') {
          mockRealtimeHandler = handler as (payload: { new: CodeItem }) => void;
        }
        return channel;
      },
      subscribe: () => channel,
    };
    return {
      realtime: { setAuth: () => Promise.resolve() },
      channel: () => channel,
      removeChannel: () => null,
    };
  },
}));

jest.mock('@/lib/stores/toast-store', () => ({
  useToastActions: () => ({ showToast: jest.fn(), dismissToast: jest.fn() }),
}));

const ranks = new Map<string, number>();
// Bumped per row by a rank change, as the database's trigger does. `updated_at` stays put: no
// rank write touches it.
const versions = new Map<string, number>();
let clock = 0;
let latency = () => 50;
let echo = false;
let echoLatency = () => 50;
let echoAt = 0;

function row(ref: string): CodeItem {
  return {
    item_id: ref,
    ref,
    ref_number: 1,
    project_id: 'p1',
    epic_id: 'e1',
    factory_state: 'ready_for_dev',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    done_at: null,
    requires_refinement: true,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    priority: ranks.get(ref) ?? 0,
    priority_version: versions.get(ref) ?? 0,
  };
}

function setRank(ref: string, rank: number) {
  clock += 1;
  ranks.set(ref, rank);
  versions.set(ref, clock);
}

function respond(refs: string[]): Promise<CodeItem[]> {
  const rows = refs.map((ref) => row(ref));
  if (echo) {
    // Realtime is one ordered stream: an echo never overtakes an earlier one.
    echoAt = Math.max(echoAt, Date.now() + echoLatency());
    globalThis.setTimeout(() => {
      act(() => {
        for (const written of rows) mockRealtimeHandler?.({ new: written });
      });
    }, echoAt - Date.now());
  }
  return new Promise((resolve) => {
    globalThis.setTimeout(() => {
      resolve(rows);
    }, latency());
  });
}

function jump(ref: string, toTop: boolean): Promise<CodeItem[]> {
  const others = [...ranks].filter(([other]) => other !== ref).map(([, rank]) => rank);
  setRank(ref, toTop ? Math.min(...others) - 1 : Math.max(...others) + 1);
  return respond([ref]);
}

const REFS = ['ALF-1', 'ALF-2', 'ALF-3', 'ALF-4'];

function story(ref: string, priority: number): CodeStory {
  const { created_at, updated_at, ...sidecar } = row(ref);
  return {
    ...sidecar,
    priority,
    code_created_at: created_at,
    code_updated_at: updated_at,
    title: `Story ${ref}`,
    notes: null,
    source_url: null,
    item_created_at: created_at,
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'o',
    repo_name: 'r',
    epic_name: 'Epic',
    epic_ref: 'ALF-9',
    epic_archived_at: null,
    epic_spec_path: null,
  };
}

function Harness() {
  const stories = useBacklog({ statuses: DEFAULT_BACKLOG_STATUSES });
  return <BacklogList stories={stories} emptyMessage="none" />;
}

function renderBacklog() {
  return render(
    <CodeProvider
      initialProjects={[]}
      initialEpics={[]}
      initialStories={REFS.map((ref, index) => story(ref, index + 1))}
    >
      <Harness />
    </CodeProvider>,
  );
}

const shown = () =>
  screen
    .getAllByRole('link')
    .map((link) => (link.getAttribute('aria-label') ?? '').split(' ', 2)[1]);

const served = () => stableSorted(REFS, (a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0));

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

function setup() {
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime, delay: null });
}

const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.useFakeTimers();
  ranks.clear();
  for (const [index, ref] of REFS.entries()) ranks.set(ref, index + 1);
  versions.clear();
  clock = 0;
  echoAt = 0;
  echoLatency = () => 50;
  latency = () => 50;
  echo = false;
  jest.mocked(api.reorderCode).mockImplementation((a, b) => {
    const rankA = ranks.get(a) ?? 0;
    setRank(a, ranks.get(b) ?? 0);
    setRank(b, rankA);
    return respond([a, b]);
  });
  jest.mocked(api.moveCode).mockImplementation(jump);
  jest.mocked(api.moveCodeInProject).mockImplementation(jump);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Backlog reordering against a slow server (ALF-250)', () => {
  it('sends swaps made from different rows in the order they were clicked', async () => {
    const user = setup();
    renderBacklog();

    await user.click(button('Move ALF-1 down'));
    await user.click(button('Move ALF-3 up'));
    await user.click(button('Move ALF-1 up'));
    await wait(1000);

    expect(shown()).toEqual(['ALF-2', 'ALF-1', 'ALF-3', 'ALF-4']);
    expect(served()).toEqual(shown());
  });

  it('keeps a later click on screen when an earlier response arrives', async () => {
    const user = setup();
    renderBacklog();
    latency = () => 500;

    await user.click(button('Move ALF-1 down'));
    await wait(300);
    await user.click(button('Move ALF-1 down'));
    const clicked = shown();
    await wait(500); // the first swap's response lands; the second's has not

    expect(shown()).toEqual(clicked);
  });

  it('ignores a realtime echo of a write that a later one has replaced', async () => {
    const user = setup();
    renderBacklog();

    await user.click(button('Move ALF-1 down'));
    await wait(1000);
    const stale = row('ALF-1');
    await user.click(button('Move ALF-1 down'));
    await wait(1000);
    act(() => {
      mockRealtimeHandler?.({ new: stale });
    });

    expect(shown()).toEqual(['ALF-2', 'ALF-3', 'ALF-1', 'ALF-4']);
  });

  it('does not jump back when echoes arrive after the responses', async () => {
    const user = setup();
    renderBacklog();
    echo = true;
    latency = () => 100;
    echoLatency = () => 400;

    await user.click(button('Move ALF-1 down'));
    await wait(200);
    await user.click(button('Move ALF-1 down'));
    await wait(250); // the first echo lands; the second has not
    expect(shown()).toEqual(['ALF-2', 'ALF-3', 'ALF-1', 'ALF-4']);

    await user.click(button('Move ALF-1 down'));
    await wait(2000);
    expect(shown()).toEqual(['ALF-2', 'ALF-3', 'ALF-4', 'ALF-1']);
    expect(served()).toEqual(shown());
  });

  it('still saves a jump when the list closes straight after the click', async () => {
    const user = setup();
    const view = renderBacklog();

    await user.click(button('Move ALF-4 to top of list'));
    view.unmount();
    await wait(1000);

    expect(served()[0]).toBe('ALF-4');
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    'stays in step with the server through random clicking (seed %i)',
    async (seed) => {
      let state = seed;
      const random = (limit: number) => {
        state = (state * 48_271) % 2_147_483_647;
        return state % limit;
      };
      latency = () => 10 + random(600);
      echoLatency = () => 10 + random(900);
      echo = true;
      const user = setup();
      renderBacklog();

      for (let click = 0; click < 25; click += 1) {
        const enabled = screen
          .getAllByRole('button')
          .filter((candidate) => !candidate.hasAttribute('disabled'));
        const target = enabled[random(enabled.length)];
        if (target !== undefined) await user.click(target);
        await wait(random(350));
      }
      await wait(30_000);

      expect(shown()).toEqual(served());
    },
  );
});
