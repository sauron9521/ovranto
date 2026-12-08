import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getMessages } from '@ovranto/i18n';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('@ovranto/api-client', () => ({
  createBrowserSessionClient: () => ({ POST: post }),
}));

import { AdminSignOutButton } from '@/features/admin-sign-out';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function renderButton() {
  render(
    <NextIntlClientProvider locale="en" messages={getMessages('en')}>
      <AdminSignOutButton />
    </NextIntlClientProvider>,
  );
}

describe('Admin sign-out', () => {
  it('waits for scoped sign-out before replacing the protected document', async () => {
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    const reply = Promise.withResolvers<{ response: Response }>();
    post.mockReturnValueOnce(reply.promise);
    renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const pending = await screen.findByRole<HTMLButtonElement>('button', { name: 'Signing out…' });
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    expect(post).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-sign-out');
    expect(replace).not.toHaveBeenCalled();

    reply.resolve({ response: new Response(null, { status: 204 }) });
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in'));
  });

  it('returns to sign-in when the API reports an already unauthorized session', async () => {
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    post.mockResolvedValueOnce({ response: new Response(null, { status: 401 }) });
    renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in'));
  });

  it.each([403, 'transport'] as const)('keeps a failed sign-out retryable (%s)', async (error) => {
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    if (error === 'transport') {
      post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    } else {
      post.mockResolvedValueOnce({ response: new Response(null, { status: error }) });
    }
    post.mockResolvedValueOnce({ response: new Response(null, { status: 204 }) });
    renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not end the Admin session',
    );
    expect(replace).not.toHaveBeenCalled();
    const retry = await screen.findByRole<HTMLButtonElement>('button', { name: 'Sign out' });
    await waitFor(() => expect(retry.disabled).toBe(false));

    fireEvent.click(retry);
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in'));
    expect(post).toHaveBeenCalledTimes(2);
  });
});
