import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { ReceivedTemplateReview } from '@features/workouts/ui/received-template-review';
import {
  applyReceivedTemplate,
  type ApplyResult,
} from '@features/workouts/api/apply-received-template';
import type { ReceivedTemplate } from '@features/workouts/lib/received-template';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@features/workouts/api/apply-received-template', async (original) => ({
  ...(await original<typeof import('@features/workouts/api/apply-received-template')>()),
  applyReceivedTemplate: vi.fn(),
}));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  share = uuid(2),
  workout = uuid(3);
const content: ReceivedTemplate = {
  shareId: share,
  revision: 'a'.repeat(64),
  title: 'Strength session',
  notes: null,
  exercises: [
    {
      id: uuid(4),
      exerciseId: uuid(5),
      exerciseNameSnapshot: 'Bench',
      exerciseTypeSnapshot: 'STRENGTH',
      sortOrder: 0,
      notes: null,
      sets: [
        {
          id: uuid(6),
          setNumber: 1,
          setType: 'WORKING',
          plannedReps: 8,
          plannedWeightKg: '62.5',
          plannedDurationSeconds: null,
          plannedDistanceMeters: null,
          restSeconds: 0,
          targetRpe: null,
          targetRir: 0,
          notes: null,
        },
      ],
    },
  ],
};
function mount() {
  const client = new QueryClient();
  return render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      <QueryClientProvider client={client}>
        <ReceivedTemplateReview actorId={actor} content={content} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
describe('Received template review', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it('displays reviewed prescription and suppresses duplicate clicks', async () => {
    let resolve!: (value: ApplyResult) => void;
    vi.mocked(applyReceivedTemplate).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount();
    expect(screen.getByText('62.5')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Create workout' });
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(button);
    expect(applyReceivedTemplate).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(applyReceivedTemplate).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ kind: 'saved', id: workout }));
    expect(screen.getByRole('link', { name: 'Open workout' }).getAttribute('href')).toBe(
      '/workouts/' + workout,
    );
    expect(sessionStorage.length).toBe(0);
  });
  it('reuses pending key after unmount and explicit retry', async () => {
    vi.mocked(applyReceivedTemplate)
      .mockResolvedValueOnce({ kind: 'uncertain' })
      .mockResolvedValueOnce({ kind: 'saved', id: workout });
    const view = mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workout' }));
    });
    const key = vi.mocked(applyReceivedTemplate).mock.calls[0]![3];
    expect(screen.getByRole('button', { name: 'Retry same request' })).toBeTruthy();
    view.unmount();
    mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workout' }));
    });
    expect(vi.mocked(applyReceivedTemplate).mock.calls[1]![3]).toBe(key);
  });
  it('hides prescription after lost access', async () => {
    vi.mocked(applyReceivedTemplate).mockResolvedValueOnce({ kind: 'not_found' });
    mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workout' }));
    });
    expect(screen.queryByText('Bench')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create workout' })).toBeNull();
  });
  it('does not send if browser storage cannot retain the request key', async () => {
    const path = 'ovranto:received-template:v1:' + actor + ':' + share + ':' + content.revision;
    sessionStorage.setItem(path, 'invalid');
    mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workout' }));
    });
    expect(applyReceivedTemplate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('No request was sent.');
  });
});
