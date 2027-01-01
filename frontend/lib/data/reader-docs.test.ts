/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';

import { READER_DOC_LIST_COLUMNS, getReaderDocs, getReaderDocsSeed } from './reader-docs';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

describe('READER_DOC_LIST_COLUMNS', () => {
  it('is every column but the text', () => {
    const { body: _body, story: _story, session: _session, ...listed } = makeProjectDoc();
    expect(READER_DOC_LIST_COLUMNS.split(',').toSorted()).toEqual(Object.keys(listed).toSorted());
  });
});

describe('getReaderDocsSeed', () => {
  it('degrades to an empty list on a read error, so the shell still renders', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const supabase = makeSupabaseDouble({
      project_docs: { list: { data: null, error: { message: 'boom' } } },
    });
    jest.mocked(createClient).mockResolvedValue(supabase as never);

    await expect(getReaderDocsSeed()).resolves.toEqual([]);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe('getReaderDocs', () => {
  it('still lists the documents, without session links, when only the sessions read fails', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const {
      story: _story,
      session: _session,
      body: _body,
      ...row
    } = makeProjectDoc({
      kind: 'spec',
      item_id: 'item-old',
    });
    const supabase = makeSupabaseDouble({
      project_docs: { list: { data: [row] } },
      v_code_stories: {
        list: {
          data: [
            {
              item_id: 'item-old',
              ref: 'ALF-7',
              title: 'Shipped long ago',
              factory_state: 'done',
              blocked_from: null,
              repo_owner: 'ac3charland',
              repo_name: 'alfred',
            },
          ],
        },
      },
      code_sessions: { list: { data: null, error: { message: 'boom' } } },
    });

    const { data, error } = await getReaderDocs(supabase as never);

    expect(error).toBeNull();
    expect(data?.[0]?.story?.ref).toBe('ALF-7');
    expect(data?.[0]?.session).toBeNull();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  const session = {
    session_id: 'cse_1',
    ref: 'ALF-7',
    repo: 'ac3charland/alfred',
    launch_lane: 'refinement',
    session_created_at: null,
  };

  it('carries each document’s own story and the session of its lane, without spec text', async () => {
    const {
      story: _story,
      session: _session,
      body: _body,
      ...row
    } = makeProjectDoc({ kind: 'spec', item_id: 'item-old' });
    const supabase = makeSupabaseDouble({
      project_docs: { list: { data: [row] } },
      v_code_stories: {
        list: {
          data: [
            {
              item_id: 'item-old',
              ref: 'ALF-7',
              title: 'Shipped long ago',
              factory_state: 'done',
              blocked_from: null,
              repo_owner: 'ac3charland',
              repo_name: 'alfred',
            },
          ],
        },
      },
      code_sessions: {
        list: {
          data: [{ ...session, session_id: 'cse_2', launch_lane: 'implementation' }, session],
        },
      },
    });

    const { data } = await getReaderDocs(supabase as never);

    expect(data?.[0]?.story).toEqual({
      ref: 'ALF-7',
      title: 'Shipped long ago',
      factory_state: 'done',
      blocked_from: null,
    });
    expect(data?.[0]?.session?.session_id).toBe('cse_1');
    expect(supabase.table('v_code_stories').select).not.toHaveBeenCalledWith(
      expect.stringContaining('spec_markdown'),
    );
  });
});
