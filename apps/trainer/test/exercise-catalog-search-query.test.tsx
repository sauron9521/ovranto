// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExerciseCatalogSearch } from '../src/shared/api/use-exercise-catalog-search';
import { searchTrainerExercises } from '../src/shared/api/search-trainer-exercises';

vi.mock('../src/shared/api/search-trainer-exercises', () => ({ searchTrainerExercises: vi.fn() }));
const send = vi.mocked(searchTrainerExercises);
const data = { items: [{ id: 'exercise', name: 'Bench' }], pages: 2 };

function mount(owner = 'owner-a') {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(({ owner }) => useExerciseCatalogSearch(owner), {
      initialProps: { owner },
      wrapper,
    }),
  };
}

describe('explicit trainer catalog queries', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('does not fetch until submitted and sends fresh explicit searches and pages', async () => {
    send.mockResolvedValue(data);
    const { result } = mount();
    expect(send).not.toHaveBeenCalled();
    act(() => result.current.search('Bench', 1));
    await waitFor(() => expect(result.current.result).toMatchObject({ kind: 'ready', page: 1 }));
    expect(send).toHaveBeenNthCalledWith(1, 'Bench', 1, 'owner-a', expect.any(AbortSignal));
    act(() => result.current.search('Bench', 2));
    await waitFor(() => expect(result.current.result).toMatchObject({ kind: 'ready', page: 2 }));
    act(() => result.current.search('Bench', 2));
    await waitFor(() => expect(result.current.result).toMatchObject({ kind: 'ready', page: 2 }));
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('aborts and discards a late response when cleared or replaced', async () => {
    let resolve!: (value: typeof data) => void;
    send
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValueOnce({ items: [], pages: 0 });
    const { result } = mount();
    act(() => result.current.search('Bench', 1));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const signal = send.mock.calls[0]![3];
    act(() => result.current.clear());
    expect(signal.aborted).toBe(true);
    expect(result.current.result).toBeNull();
    act(() => result.current.search('Row', 1));
    await waitFor(() => expect(result.current.result).toMatchObject({ kind: 'ready', items: [] }));
    await act(async () => resolve(data));
    expect(result.current.result).toMatchObject({ kind: 'ready', items: [] });
  });

  it('does not reuse old results on owner change or allow queries after session end', async () => {
    send.mockResolvedValue(data);
    const { result, rerender } = mount();
    act(() => result.current.search('Bench', 1));
    await waitFor(() => expect(result.current.result?.kind).toBe('ready'));
    rerender({ owner: 'owner-b' });
    expect(result.current.result).toBeNull();
    rerender({ owner: 'owner-a' });
    expect(result.current.result).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    act(() => window.dispatchEvent(new Event('trainer-session-ended')));
    act(() => result.current.search('Bench', 1));
    expect(result.current.result).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports failure without retry, then permits an explicit new search', async () => {
    send.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(data);
    const { result } = mount();
    act(() => result.current.search('Bench', 1));
    await waitFor(() => expect(result.current.result?.kind).toBe('error'));
    expect(send).toHaveBeenCalledTimes(1);
    act(() => result.current.search('Bench', 1));
    await waitFor(() => expect(result.current.result?.kind).toBe('ready'));
    expect(send).toHaveBeenCalledTimes(2);
  });
});
