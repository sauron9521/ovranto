import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';

import { PrivacyCenter } from '@features/app-settings';

const receipt = {
  id: 'f0481c71-45b5-4a5f-9ed4-903465661af2',
  status: 'REQUESTED' as const,
  requestedAt: '2026-12-24T10:00:00.000Z',
};
const noRequest = { kind: 'ready' as const, request: null };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  const refreshAction = vi.fn().mockResolvedValue({ kind: 'ready', request: receipt });
  const submitAction = vi.fn().mockResolvedValue({ kind: 'unavailable' });
  render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')} timeZone="UTC">
      <PrivacyCenter
        accountId="a"
        initialStatus={noRequest}
        refreshAction={refreshAction}
        submitAction={submitAction}
      />
    </NextIntlClientProvider>,
  );
  return { refreshAction, submitAction };
}

describe('privacy center deletion intake', () => {
  it('requires explicit password and confirmation, clears secrets, and reconciles only through a read', async () => {
    const { refreshAction, submitAction } = mount();
    const input = screen.getByLabelText('Current password') as HTMLInputElement;
    const form = input.closest('form')!;
    fireEvent.change(input, { target: { value: 'password' } });
    // Never serialize a password in native form submission before hydration.
    expect(form.method).toBe('post');
    expect(Array.from(new FormData(form).values())).not.toContain('password');
    fireEvent.submit(form);
    expect(submitAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(form);
    expect(input.value).toBe('');
    expect(submitAction).toHaveBeenCalledExactlyOnceWith('a', 'password', true);
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Submit deletion request' })).toBeNull();
    expect(refreshAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh request status' }));
    await screen.findByText('Deletion request received — awaiting review');
    expect(refreshAction).toHaveBeenCalledExactlyOnceWith('a');
    expect(submitAction).toHaveBeenCalledTimes(1);
  });

  it('clears confirmation on a hidden tab and refuses a hidden submission', async () => {
    const { submitAction } = mount();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const input = screen.getByLabelText('Current password') as HTMLInputElement;
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    const form = input.closest('form')!;
    const fill = () => {
      fireEvent.change(input, { target: { value: 'password' } });
      fireEvent.click(checkbox);
    };

    fill();
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);

    fill();
    fireEvent.submit(form);
    expect(submitAction).not.toHaveBeenCalled();
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);

    // Discard values that might have been restored while hidden, too.
    fill();
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);
    fireEvent.submit(form);
    expect(submitAction).not.toHaveBeenCalled();
    fill();
    fireEvent.submit(form);
    expect(submitAction).toHaveBeenCalledExactlyOnceWith('a', 'password', true);
    await screen.findByRole('alert');
  });

  it('clears form data on pagehide and on persisted pageshow restoration', () => {
    const { submitAction } = mount();
    const input = screen.getByLabelText('Current password') as HTMLInputElement;
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    const fill = () => {
      fireEvent.change(input, { target: { value: 'password' } });
      fireEvent.click(checkbox);
    };
    fill();
    fireEvent(window, new Event('pagehide'));
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);

    // Model a browser restoring form controls from history.
    fill();
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);
    expect(submitAction).not.toHaveBeenCalled();
  });

  it('clears credentials before a status refresh even when the receipt stays empty', async () => {
    const { submitAction, refreshAction } = mount();
    refreshAction.mockResolvedValue(noRequest);
    const input = screen.getByLabelText('Current password') as HTMLInputElement;
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'password' } });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh request status' }));
    expect(input.value).toBe('');
    expect(checkbox.checked).toBe(false);
    expect(refreshAction).toHaveBeenCalledExactlyOnceWith('a');
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Refresh request status' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.submit(input.closest('form')!);
    expect(submitAction).not.toHaveBeenCalled();
  });

  it('suppresses duplicate submissions and hides the form after owner mismatch', async () => {
    const { submitAction } = mount();
    let finish!: (result: { kind: 'scopeChanged' }) => void;
    submitAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const input = screen.getByLabelText('Current password') as HTMLInputElement;
    const form = input.closest('form')!;
    fireEvent.change(input, { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(submitAction).toHaveBeenCalledTimes(1);
    finish({ kind: 'scopeChanged' });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('account changed'));
    expect(screen.queryByRole('button', { name: 'Refresh request status' })).toBeNull();
    expect(screen.queryByLabelText('Current password')).toBeNull();
  });
});
