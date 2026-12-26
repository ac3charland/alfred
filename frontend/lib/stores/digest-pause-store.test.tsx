import { act, renderHook } from '@testing-library/react';
import * as React from 'react';

import * as apiClient from '@/lib/api-client';
import type { DigestPause } from '@/lib/types';

import { DigestPauseProvider, useDigestPause, useDigestPauseActions } from './digest-pause-store';

jest.mock('@/lib/api-client');

const mockPut = jest.mocked(apiClient.putDigestPause);
const mockDelete = jest.mocked(apiClient.deleteDigestPause);

const mockShowToast = jest.fn();
jest.mock('@/lib/stores/toast-store', () => ({
  ...jest.requireActual<typeof import('@/lib/stores/toast-store')>('@/lib/stores/toast-store'),
  useToastActions: () => ({ showToast: mockShowToast, dismissToast: jest.fn() }),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

const SAVED: DigestPause = { paused_at: '2026-12-04T15:00:00.000Z', resume_on: '2026-12-07' };

function setup(initial: DigestPause | null) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <DigestPauseProvider initialPause={initial}>{children}</DigestPauseProvider>
  );
  return renderHook(() => ({ pause: useDigestPause(), actions: useDigestPauseActions() }), {
    wrapper,
  });
}

/** A promise the test settles by hand, to look at the store mid-write. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('DigestPauseProvider', () => {
  it('seeds the stored pause', () => {
    const { result } = setup(SAVED);
    expect(result.current.pause).toEqual(SAVED);
  });

  it('pauses optimistically, reconciles with the saved row and toasts the resume date', async () => {
    const write = deferred<DigestPause>();
    mockPut.mockReturnValue(write.promise);
    const { result } = setup(null);

    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.actions.pause('2026-12-07');
    });
    expect(result.current.pause?.resume_on).toBe('2026-12-07');
    expect(mockPut).toHaveBeenCalledWith('2026-12-07');

    await act(async () => {
      write.resolve(SAVED);
      await pending;
    });
    expect(result.current.pause).toEqual(SAVED);
    expect(mockShowToast).toHaveBeenCalledWith('Morning digest paused until Mon, Dec 7');
  });

  it('toasts an indefinite pause as such', async () => {
    mockPut.mockResolvedValue({ paused_at: SAVED.paused_at, resume_on: null });
    const { result } = setup(null);

    await act(() => result.current.actions.pause(null));

    expect(result.current.pause?.resume_on).toBeNull();
    expect(mockShowToast).toHaveBeenCalledWith('Morning digest paused indefinitely');
  });

  it('rolls a failed pause back to the earlier pause and toasts an error', async () => {
    mockPut.mockRejectedValue(new Error('500'));
    const { result } = setup(SAVED);

    await act(async () => {
      await expect(result.current.actions.pause(null)).rejects.toThrow('500');
    });

    expect(result.current.pause).toEqual(SAVED);
    expect(mockShowToast).toHaveBeenCalledWith("Couldn't pause the morning digest");
  });

  it('resumes at once and toasts', async () => {
    mockDelete.mockResolvedValue(undefined);
    const { result } = setup(SAVED);

    await act(() => result.current.actions.resume());

    expect(result.current.pause).toBeNull();
    expect(mockShowToast).toHaveBeenCalledWith('Morning digest resumed');
  });

  it('rolls a failed resume back and toasts an error', async () => {
    mockDelete.mockRejectedValue(new Error('500'));
    const { result } = setup(SAVED);

    await act(async () => {
      await expect(result.current.actions.resume()).rejects.toThrow('500');
    });

    expect(result.current.pause).toEqual(SAVED);
    expect(mockShowToast).toHaveBeenCalledWith("Couldn't resume the morning digest");
  });

  it('a slow pause answering after a later resume does not bring the pause back', async () => {
    const write = deferred<DigestPause>();
    mockPut.mockReturnValue(write.promise);
    mockDelete.mockResolvedValue(undefined);
    const { result } = setup(null);

    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.actions.pause('2026-12-07');
    });
    await act(() => result.current.actions.resume());
    await act(async () => {
      write.resolve(SAVED);
      await pending;
    });

    expect(result.current.pause).toBeNull();
  });
});
