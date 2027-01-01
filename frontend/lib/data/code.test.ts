/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeChain, makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import {
  CODE_ITEM_COLUMNS,
  CODE_STORY_COLUMNS,
  EPIC_COLUMNS,
  SESSION_LINK_COLUMNS,
} from '@/lib/data/code-columns';
import { makeDocStory } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';
import type { CodeItemReply, CodeSessionLink, Epic } from '@/lib/types';

import {
  getCodeStoryList,
  getEpicList,
  getOpenStories,
  getStoryDetail,
  listLedgerEpics,
  listLedgerStories,
} from './code';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Core',
  notes: null,
  ref_number: 1,
  ref: 'ALF-1',
  archived_at: null,
  created_at: '2025-01-01T00:00:00Z',
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
};

const ITEM: CodeItemReply = {
  item_id: 'i1',
  project_id: 'p1',
  epic_id: 'e1',
  ref_number: 2,
  ref: 'ALF-2',
  factory_state: 'done',
  lane: 'human',
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
  implementation_pr_url: null,
  blocked_reason: null,
  blocked_from: null,
  requires_refinement: true,
  done_at: null,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  priority: 1,
  priority_rev: 0,
};

const LINK: CodeSessionLink = {
  session_id: 's1',
  ref: 'ALF-2',
  repo: 'ac3charland/alfred',
  launch_lane: 'implementation',
  session_created_at: null,
};

const sorted = (columns: string) => columns.split(',').toSorted();

function serve(supabase: ReturnType<typeof makeSupabaseDouble>) {
  jest.mocked(createClient).mockResolvedValue(supabase as never);
}

describe('the code column lists', () => {
  // The types leave the spec text off each row, so a list matching its fixture's keys is a list
  // that neither selects it nor drops a column the row promises.
  it.each([
    ['stories', CODE_STORY_COLUMNS, makeDocStory()],
    ['epics', EPIC_COLUMNS, EPIC],
    ['write replies', CODE_ITEM_COLUMNS, ITEM],
    ['session links', SESSION_LINK_COLUMNS, LINK],
  ])('name every column of %s and no spec text', (_what, columns, row) => {
    expect(sorted(columns)).toEqual(Object.keys(row).toSorted());
    expect(columns).not.toContain('spec_markdown');
  });
});

describe('story reads', () => {
  it('leaves the finished stories out of the up-front read', async () => {
    const supabase = makeSupabaseDouble({ v_code_stories: { list: { data: [] } } });
    serve(supabase);

    await getOpenStories();

    const chain = supabase.table('v_code_stories');
    expect(chain.select).toHaveBeenCalledWith(CODE_STORY_COLUMNS);
    expect(chain.not).toHaveBeenCalledWith('factory_state', 'in', '(done,abandoned)');
  });

  it('reads only done and abandoned stories, of the named project', async () => {
    const supabase = makeSupabaseDouble({ v_code_stories: { list: { data: [] } } });
    serve(supabase);

    await getCodeStoryList({ scope: 'finished', project: 'p1' });

    const chain = supabase.table('v_code_stories');
    expect(chain.select).toHaveBeenCalledWith(CODE_STORY_COLUMNS);
    expect(chain.in).toHaveBeenCalledWith('factory_state', ['done', 'abandoned']);
    expect(chain.eq).toHaveBeenCalledWith('project_id', 'p1');
  });

  it('reads every project’s finished stories when none is named', async () => {
    const supabase = makeSupabaseDouble({ v_code_stories: { list: { data: [] } } });
    serve(supabase);

    await getCodeStoryList({ scope: 'finished' });

    expect(supabase.table('v_code_stories').eq).not.toHaveBeenCalled();
  });

  it('reads named stories in whatever state they are', async () => {
    const supabase = makeSupabaseDouble({ v_code_stories: { list: { data: [] } } });
    serve(supabase);

    await getCodeStoryList({ ids: ['a', 'b'] });

    const chain = supabase.table('v_code_stories');
    expect(chain.in).toHaveBeenCalledWith('item_id', ['a', 'b']);
    expect(chain.not).not.toHaveBeenCalled();
  });

  it('reads past a full page, under a total order, repeating nothing', async () => {
    const rows = Array.from({ length: 2300 }, (_, index) =>
      makeDocStory({ item_id: `i${String(index)}`, ref_number: index, factory_state: 'done' }),
    );
    const chain = makeChain();
    // PostgREST answers at most a thousand rows, whatever range was asked for.
    chain.range.mockImplementation((from: number, to: number) => ({
      overrideTypes: () =>
        Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }),
    }));
    jest.mocked(createClient).mockResolvedValue({ from: () => chain } as never);

    const { data } = await getCodeStoryList({ scope: 'finished' });

    expect(data).toHaveLength(2300);
    expect(new Set(data?.map((row) => row.item_id)).size).toBe(2300);
    expect(chain.order).toHaveBeenCalledWith('ref_number', { ascending: true });
    expect(chain.order).toHaveBeenCalledWith('item_id', { ascending: true });
  });

  it('logs a failed seed read instead of losing it silently', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    serve(
      makeSupabaseDouble({ v_code_stories: { list: { data: null, error: { message: 'boom' } } } }),
    );

    await expect(getOpenStories()).resolves.toEqual([]);

    expect(consoleError).toHaveBeenCalled();
  });
});

describe('epic and ledger reads', () => {
  it('names the epic columns', async () => {
    const supabase = makeSupabaseDouble({ epics: { list: { data: [] } } });
    serve(supabase);

    await getEpicList({});
    await listLedgerEpics(supabase as never, 'p1');

    expect(supabase.table('epics').select.mock.calls).toEqual([[EPIC_COLUMNS], [EPIC_COLUMNS]]);
  });

  it('names the ledger’s story columns', async () => {
    const supabase = makeSupabaseDouble({ v_code_stories: { list: { data: [] } } });

    await listLedgerStories(supabase as never, 'p1');

    expect(supabase.table('v_code_stories').select).toHaveBeenCalledWith(CODE_STORY_COLUMNS);
  });
});

describe('getStoryDetail', () => {
  it('returns the spec snapshot and the sessions of the story’s own repo', async () => {
    const supabase = makeSupabaseDouble({
      code_items: {
        maybeSingle: { data: { spec_sha: 'abc', spec_markdown: '# Spec', project_id: 'p1' } },
      },
      projects: { maybeSingle: { data: { repo_owner: 'ac3charland', repo_name: 'alfred' } } },
      code_sessions: { list: { data: [LINK] } },
    });

    const { data } = await getStoryDetail(supabase as never, 'ALF-2');

    expect(data).toEqual({
      spec_sha: 'abc',
      spec_markdown: '# Spec',
      sessions: [LINK],
    });
    const sessions = supabase.table('code_sessions');
    expect(sessions.select).toHaveBeenCalledWith(SESSION_LINK_COLUMNS);
    expect(sessions.eq).toHaveBeenCalledWith('ref', 'ALF-2');
    expect(sessions.eq).toHaveBeenCalledWith('repo', 'ac3charland/alfred');
  });

  it('is null for a ref no story has', async () => {
    const supabase = makeSupabaseDouble({ code_items: { maybeSingle: { data: null } } });

    await expect(getStoryDetail(supabase as never, 'ALF-999')).resolves.toEqual({
      data: null,
      error: undefined,
    });
  });
});
