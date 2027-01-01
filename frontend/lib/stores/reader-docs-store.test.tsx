import { act, renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { makeDocProject, makeDocStory, makeProjectDoc } from '@/lib/reader/doc-fixtures';
import { CodeProvider, useCodeActions } from '@/lib/stores/code-store';
import type { CodeItem, CodeStory, ProjectDoc, ProjectDocListItem } from '@/lib/types';

import {
  ReaderDocsProvider,
  useDocEntries,
  useDocSendInFlight,
  useReaderDocsActions,
  useUnreadDocCount,
} from './reader-docs-store';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client'),
  fetchReaderDocs: jest.fn(),
  listCode: jest.fn(),
  patchReaderDoc: jest.fn(),
  sendDocActionItems: jest.fn(),
  updateCodeState: jest.fn(),
}));
const mockApi = jest.mocked(api);

const mockShowToast = jest.fn();
jest.mock('@/lib/stores/toast-store', () => ({
  ...jest.requireActual<typeof import('@/lib/stores/toast-store')>('@/lib/stores/toast-store'),
  useToastActions: () => ({ showToast: mockShowToast, dismissToast: jest.fn() }),
}));

function listed(overrides: Partial<ProjectDoc> = {}): ProjectDocListItem {
  const { body: _body, ...doc } = makeProjectDoc({ id: 'doc-1', ...overrides });
  return doc;
}

function useStore() {
  return {
    actions: useReaderDocsActions(),
    code: useCodeActions(),
    docs: useDocEntries().map(({ doc }) => doc),
    unread: useUnreadDocCount(),
    sending: useDocSendInFlight('doc-1'),
  };
}

function setup(docs: ProjectDocListItem[], stories: CodeStory[] = []) {
  return renderHook(useStore, {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <CodeProvider
        initialProjects={[makeDocProject()]}
        initialEpics={[]}
        initialStories={stories}
        initialFinished={['all']}
      >
        <ReaderDocsProvider initialDocs={docs}>{children}</ReaderDocsProvider>
      </CodeProvider>
    ),
  });
}

function deferred<T>(): { promise: Promise<T>; settle: (value: T) => void } {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.listCode.mockResolvedValue([]);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});

describe('setRead', () => {
  it('leaves the count at once and keeps the server’s stamp', async () => {
    const write = deferred<ProjectDocListItem>();
    mockApi.patchReaderDoc.mockReturnValue(write.promise);
    const { result } = setup([listed({ updated_since_seen: true })]);
    expect(result.current.unread).toBe(1);

    act(() => {
      void result.current.actions.setRead('doc-1', true);
    });
    expect(result.current.unread).toBe(0);
    expect(result.current.docs[0]?.updated_since_seen).toBe(false);
    expect(mockApi.patchReaderDoc).toHaveBeenCalledWith('doc-1', { read: true });

    await act(async () => {
      write.settle(listed({ read_at: '2026-12-27T00:00:00.000Z' }));
      await write.promise;
    });
    expect(result.current.docs[0]?.read_at).toBe('2026-12-27T00:00:00.000Z');
  });

  it('puts the row and the count back, with a toast, when the write fails', async () => {
    mockApi.patchReaderDoc.mockRejectedValue(new Error('offline'));
    const { result } = setup([listed({ updated_since_seen: true })]);

    await act(async () => {
      await result.current.actions.setRead('doc-1', true).catch(() => {});
    });

    expect(result.current.unread).toBe(1);
    expect(result.current.docs[0]?.updated_since_seen).toBe(true);
    expect(mockShowToast).toHaveBeenCalledWith("Couldn't mark that read");
  });

  it('marks a document unread again', async () => {
    mockApi.patchReaderDoc.mockResolvedValue(listed());
    const { result } = setup([listed({ read_at: '2026-12-26T00:00:00.000Z' })]);
    await act(async () => {
      await result.current.actions.setRead('doc-1', false);
    });
    expect(result.current.unread).toBe(1);
  });
});

describe('the story behind a spec', () => {
  it('clears the spec from the count when its build starts anywhere, and returns it after', async () => {
    mockApi.updateCodeState.mockImplementation((_ref, state) =>
      Promise.resolve({ item_id: 'item-1', factory_state: state } as unknown as CodeItem),
    );
    const { result } = setup(
      [listed({ kind: 'spec', item_id: 'item-1' })],
      [makeDocStory({ item_id: 'item-1', ref: 'ALF-1', factory_state: 'ready_for_dev' })],
    );
    expect(result.current.unread).toBe(1);

    await act(async () => {
      await result.current.code.updateCodeState('ALF-1', 'in_development');
    });
    expect(result.current.unread).toBe(0);

    await act(async () => {
      await result.current.code.updateCodeState('ALF-1', 'ready_for_dev');
    });
    expect(result.current.unread).toBe(1);
  });
});

describe('markSeen', () => {
  it('clears the badge and leaves the document unread, even when the stamp fails', async () => {
    mockApi.patchReaderDoc.mockRejectedValue(new Error('offline'));
    const { result } = setup([listed({ updated_since_seen: true })]);

    await act(async () => {
      result.current.actions.markSeen('doc-1');
      await Promise.resolve();
    });

    expect(result.current.docs[0]?.updated_since_seen).toBe(false);
    expect(result.current.unread).toBe(1);
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('does not undo a Mark read its answer crossed', async () => {
    const seen = deferred<ProjectDocListItem>();
    mockApi.patchReaderDoc.mockReturnValueOnce(seen.promise);
    mockApi.patchReaderDoc.mockResolvedValueOnce(listed({ read_at: '2026-12-27T00:00:00.000Z' }));
    const { result } = setup([listed()]);

    await act(async () => {
      result.current.actions.markSeen('doc-1');
      await result.current.actions.setRead('doc-1', true);
      seen.settle(listed({ read_at: null }));
      await seen.promise;
    });
    expect(result.current.unread).toBe(0);
  });
});

describe('resummarize', () => {
  it('reads pending at once, and quotes a refusal', async () => {
    mockApi.patchReaderDoc.mockRejectedValue(
      new api.ApiError('409', 409, 'That summary is already queued'),
    );
    const { result } = setup([listed({ summary_state: 'failed', last_error: 'schema' })]);

    let write!: Promise<unknown>;
    act(() => {
      write = result.current.actions.resummarize('doc-1').catch(() => {});
    });
    expect(result.current.docs[0]?.summary_state).toBe('pending');
    await act(async () => {
      await write;
    });
    expect(result.current.docs[0]?.summary_state).toBe('failed');
    expect(result.current.docs[0]?.last_error).toBe('schema');
    expect(mockShowToast).toHaveBeenCalledWith('That summary is already queued');
  });
});

describe('sendActionItems', () => {
  it('marks what the server marked, and links the toast to the Inbox', async () => {
    const send = deferred<Awaited<ReturnType<typeof api.sendDocActionItems>>>();
    mockApi.sendDocActionItems.mockReturnValue(send.promise);
    const { result } = setup([listed()]);

    act(() => {
      void result.current.actions.sendActionItems('doc-1', ['Do it']);
    });
    expect(result.current.sending).toBe(true);
    expect(result.current.docs[0]?.sent_action_items).toEqual([]);
    await expect(result.current.actions.sendActionItems('doc-1', ['Do it'])).rejects.toThrow(
      'already in flight',
    );

    await act(async () => {
      send.settle({ doc: listed({ sent_action_items: ['Do it'] }), items: [] });
      await send.promise;
    });
    expect(result.current.sending).toBe(false);
    expect(result.current.docs[0]?.sent_action_items).toEqual(['Do it']);
    expect(mockApi.sendDocActionItems).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith('Added to Inbox', 'default', '/?view=inbox');
  });

  it('toasts a failure and hands it back', async () => {
    mockApi.sendDocActionItems.mockRejectedValue(new Error('offline'));
    const { result } = setup([listed()]);
    await act(async () => {
      await expect(result.current.actions.sendActionItems('doc-1', ['Do it'])).rejects.toThrow();
    });
    expect(mockShowToast).toHaveBeenCalledWith("Couldn't add those to the Inbox");
    expect(result.current.sending).toBe(false);
  });
});

describe('refresh', () => {
  it('re-reads when the tab returns, taking new, changed and removed rows', async () => {
    mockApi.fetchReaderDocs.mockResolvedValue([listed({ sha: 'sha-2' }), listed({ id: 'doc-3' })]);
    const { result } = setup([listed(), listed({ id: 'doc-2' })]);

    act(() => {
      globalThis.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(result.current.docs.map(({ id, sha }) => [id, sha])).toEqual([
        ['doc-1', 'sha-2'],
        ['doc-3', 'sha-1'],
      ]);
    });
    expect(mockApi.fetchReaderDocs).toHaveBeenCalledTimes(1);
  });

  it('keeps a spec listed when its PR merged while the tab was asleep', async () => {
    const story = makeDocStory({ item_id: 'item-1', factory_state: 'in_refinement' });
    const doc = { kind: 'spec', item_id: 'item-1' } as const;
    const docs = deferred<ProjectDocListItem[]>();
    const stories = deferred<CodeStory[]>();
    mockApi.fetchReaderDocs.mockReturnValue(docs.promise);
    mockApi.listCode.mockReturnValue(stories.promise);
    const { result } = setup([listed({ ...doc, state: 'in_review' })], [story]);

    act(() => {
      globalThis.dispatchEvent(new Event('focus'));
    });
    // The documents answer first: the row must not blink out while its story is still the old one.
    await act(async () => {
      docs.settle([listed({ ...doc, state: 'merged' })]);
      await docs.promise;
    });
    expect(result.current.unread).toBe(1);

    await act(async () => {
      stories.settle([{ ...story, factory_state: 'ready_for_dev' }]);
      await stories.promise;
    });
    await waitFor(() => {
      expect(result.current.docs[0]?.state).toBe('merged');
    });
    expect(result.current.unread).toBe(1);
  });

  it('does not undo a Mark read made while the read was in the air', async () => {
    const read = deferred<ProjectDocListItem[]>();
    mockApi.fetchReaderDocs.mockReturnValue(read.promise);
    mockApi.patchReaderDoc.mockResolvedValue(listed({ read_at: '2026-12-27T00:00:00.000Z' }));
    const { result } = setup([listed()]);

    await act(async () => {
      result.current.actions.refresh();
      await result.current.actions.setRead('doc-1', true);
      read.settle([listed()]);
      await read.promise;
    });
    expect(result.current.unread).toBe(0);
  });

  it('skips a hidden tab and stays quiet when the read fails', async () => {
    const { result } = setup([listed()]);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => {
      result.current.actions.refresh();
    });
    expect(mockApi.fetchReaderDocs).not.toHaveBeenCalled();

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    mockApi.fetchReaderDocs.mockRejectedValue(new Error('offline'));
    await act(async () => {
      result.current.actions.refresh();
      await Promise.resolve();
    });
    expect(result.current.docs).toHaveLength(1);
    expect(mockShowToast).not.toHaveBeenCalled();
  });
});
