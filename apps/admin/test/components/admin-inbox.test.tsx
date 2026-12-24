import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { onlineManager, focusManager } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from '@ovranto/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminInboxProvider } from '@/features/notifications/model/inbox-session';
import { InboxBell } from '@/features/notifications/ui/admin-inbox-bell';
import { AdminInboxScreen } from '@/features/notifications/ui/admin-inbox-screen';
import {
  InboxError,
  parseItem,
  parsePage,
  markRead,
  readInbox,
  unreadCount,
  type InboxItem,
} from '@/features/notifications/api/inbox';

vi.mock('@/features/notifications/api/inbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/notifications/api/inbox')>();
  return { ...actual, markRead: vi.fn(), readInbox: vi.fn(), unreadCount: vi.fn() };
});
const owner = '00000000-0000-4000-8000-000000000099';
const other = '00000000-0000-4000-8000-000000000098';
const notice: InboxItem = {
  id: '00000000-0000-4000-8000-000000000096',
  type: 'admin.trainer.review.required',
  category: 'ACCOUNT',
  templateKey: 'admin.trainer.review.required',
  createdAt: '2026-11-27T09:00:00.000Z',
  readAt: null,
};
let item: InboxItem;
let visibility: 'visible' | 'hidden';
let online: boolean;
function tree(id = owner, locale: 'en' | 'uk' = 'en') {
  return (
    <NextIntlClientProvider locale={locale} messages={getMessages(locale)} timeZone="UTC">
      <AdminInboxProvider owner={id}>
        <InboxBell />
        <AdminInboxScreen />
      </AdminInboxProvider>
    </NextIntlClientProvider>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  visibility = 'visible';
  online = true;
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  item = { ...notice };
  vi.mocked(unreadCount).mockImplementation(async (id) =>
    id === owner && item.readAt === null ? 1 : 0,
  );
  vi.mocked(readInbox).mockImplementation(async (id, _cursor, unread) => ({
    data: id === owner && (!unread || item.readAt === null) ? [item] : [],
    nextCursor: null,
  }));
  vi.mocked(markRead).mockImplementation(async () => {
    item = { ...item, readAt: '2026-11-27T10:00:00.000Z' };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});
describe('Admin Inbox', () => {
  it('strictly rejects unexpected/private data and unknown events', () => {
    expect(parseItem(notice)).toEqual(notice);
    expect(() => parseItem({ ...notice, applicantId: other })).toThrow(InboxError);
    expect(() => parseItem({ ...notice, type: 'billing.approval' })).toThrow(InboxError);
    expect(() => parsePage({ data: [notice, notice], nextCursor: null })).toThrow(InboxError);
  });
  it('shows unread count, read-only review notice, and canonical read mutation without pending action change', async () => {
    render(tree());
    expect(await screen.findByRole('link', { name: 'Unread notifications: 1' })).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Trainer application requires review' }),
    ).toBeTruthy();
    expect(screen.getByText(/not a pending-action count/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Unread notifications: 0' })).toBeTruthy(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Trainer application requires review' }),
      ).toBeTruthy(),
    );
    expect(markRead).toHaveBeenCalledExactlyOnceWith(owner, notice.id);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
    expect(await screen.findByText('No notifications to display.')).toBeTruthy();
  });
  it('keeps the status region mounted and recovers focus when a read action disappears', async () => {
    render(tree());
    const mark = await screen.findByRole('button', { name: 'Mark read' });
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Unread notifications: 1');
    act(() => mark.focus());
    expect(document.activeElement).toBe(mark);
    fireEvent.click(mark);
    await waitFor(() => expect(status.textContent).toContain('Unread notifications: 0'));
    expect(screen.getByRole('status')).toBe(status);
    expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('does not move focus into the inbox when an outside control owns it during revocation', async () => {
    render(
      <>
        <button type="button">Outside inbox</button>
        {tree()}
      </>,
    );
    const mark = await screen.findByRole('button', { name: 'Mark read' });
    const outside = screen.getByRole('button', { name: 'Outside inbox' });
    act(() => {
      mark.focus();
      outside.focus();
    });
    vi.mocked(unreadCount).mockRejectedValueOnce(new InboxError(403));
    fireEvent(window, new Event('focus'));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(outside);
    expect(markRead).not.toHaveBeenCalled();
  });

  it.each([401, 403, 409])(
    'hides all private content and stops reads when access is rejected (%i)',
    async (status) => {
      render(tree());
      await screen.findByRole('heading', { name: 'Trainer application requires review' });
      vi.mocked(unreadCount).mockRejectedValueOnce(new InboxError(status));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      const message = await screen.findByRole('alert');
      if (status === 401) {
        expect(message.textContent).toContain('A separate administrator session is required.');
        expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
        expect(screen.queryByRole('link', { name: 'Reopen notifications' })).toBeNull();
      } else {
        expect(message.textContent).toContain('Notification access changed.');
        expect(
          screen.getByRole('link', { name: 'Reopen notifications' }).getAttribute('href'),
        ).toBe('/notifications');
        expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
      }
      expect(
        screen.queryByRole('heading', { name: 'Trainer application requires review' }),
      ).toBeNull();
      expect(screen.queryByRole('link', { name: /Unread notifications/ })).toBeNull();
      const calls = vi.mocked(unreadCount).mock.calls.length;
      fireEvent(window, new Event('focus'));
      expect(unreadCount).toHaveBeenCalledTimes(calls);
    },
  );
  it.each(['allowed', 'denied'] as const)(
    'fences cached notifications and actions during permission revalidation (%s)',
    async (outcome) => {
      render(tree());
      await screen.findByRole('heading', { name: 'Trainer application requires review' });
      await screen.findByRole('link', { name: 'Unread notifications: 1' });
      expect(screen.getByRole('link', { name: 'Open trainer application queue' })).toBeTruthy();

      let resolveCount!: (value: number) => void;
      let rejectCount!: (reason: unknown) => void;
      vi.mocked(unreadCount).mockImplementationOnce(
        () =>
          new Promise<number>((resolve, reject) => {
            resolveCount = resolve;
            rejectCount = reject;
          }),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      await waitFor(() => expect(resolveCount).toBeTypeOf('function'));
      await waitFor(() => {
        expect(screen.queryByRole('link', { name: /Unread notifications/ })).toBeNull();
        expect(
          screen.queryByRole('heading', { name: 'Trainer application requires review' }),
        ).toBeNull();
        expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'Open trainer application queue' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Mark all read' }).hasAttribute('disabled')).toBe(
          true,
        );
      });
      expect(markRead).not.toHaveBeenCalled();

      await act(async () => {
        if (outcome === 'allowed') resolveCount(1);
        else rejectCount(new InboxError(403));
      });
      if (outcome === 'allowed') {
        await screen.findByRole('link', { name: 'Unread notifications: 1' });
        await screen.findByRole('button', { name: 'Mark read' });
      } else {
        expect((await screen.findByRole('alert')).textContent).toContain(
          'Notification access changed.',
        );
        expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull();
        expect(screen.queryByRole('link', { name: /Unread notifications/ })).toBeNull();
        const calls = vi.mocked(unreadCount).mock.calls.length;
        fireEvent(window, new Event('focus'));
        expect(unreadCount).toHaveBeenCalledTimes(calls);
      }
    },
  );
  it('hides on background/offline and fences account switch', async () => {
    const view = render(tree());
    await screen.findByRole('heading', { name: 'Trainer application requires review' });
    await act(async () => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(
      screen.queryByRole('heading', { name: 'Trainer application requires review' }),
    ).toBeNull();
    await act(async () => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByRole('heading', { name: 'Trainer application requires review' });
    view.rerender(tree(other, 'uk'));
    await screen.findByText('Немає сповіщень для перегляду.');
    expect(screen.queryByRole('heading', { name: 'Заявка тренера потребує розгляду' })).toBeNull();
    expect(await screen.findByRole('link', { name: 'Непрочитані сповіщення: 0' })).toBeTruthy();
    await act(async () => {
      online = false;
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.queryByRole('link', { name: /Непрочитані сповіщення/ })).toBeNull();
  });
  it('offers sign-in when the session ends during a mark-read request', async () => {
    render(tree());
    const markButton = await screen.findByRole('button', { name: 'Mark read' });
    vi.mocked(markRead).mockRejectedValueOnce(new InboxError(401));

    fireEvent.click(markButton);

    const signIn = await screen.findByRole('link', { name: 'Sign in' });
    expect(signIn.getAttribute('href')).toBe('/sign-in');
    expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull();
    expect(
      screen.queryByRole('heading', { name: 'Trainer application requires review' }),
    ).toBeNull();
    expect(markRead).toHaveBeenCalledExactlyOnceWith(owner, notice.id);
  });
  it('announces an unavailable list without exposing server errors', async () => {
    vi.mocked(readInbox).mockRejectedValue(new InboxError(503));
    render(tree());
    const feedback = await screen.findByText(
      'Notifications are unavailable. Refresh when connected.',
    );
    expect(feedback.closest('[role="alert"]')?.getAttribute('data-slot')).toBe('async-feedback');
    expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull();
  });
  it('never replays a failed read mutation; reconciles via GET', async () => {
    render(tree());
    await screen.findByRole('heading', { name: 'Trainer application requires review' });
    vi.mocked(markRead).mockRejectedValueOnce(new InboxError(503));
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    const feedback = await screen.findByText(/read status could not be confirmed/);
    expect(feedback.closest('[role="alert"]')?.getAttribute('data-slot')).toBe('async-feedback');
    expect(markRead).toHaveBeenCalledOnce();
    expect(await screen.findByRole('button', { name: 'Mark read' })).toBeTruthy();
  });
});
