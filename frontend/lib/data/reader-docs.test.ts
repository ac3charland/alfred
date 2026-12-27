/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { makeSupabaseDouble } from '@/lib/api/supabase-route-double';
import { makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { createClient } from '@/lib/supabase/server';

import { READER_DOC_LIST_COLUMNS, getReaderDocsSeed } from './reader-docs';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));

describe('READER_DOC_LIST_COLUMNS', () => {
  it('is every column but the text', () => {
    const { body: _body, ...listed } = makeProjectDoc();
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
