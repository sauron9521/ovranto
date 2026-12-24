import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { IntlProvider } from 'react-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PrivacyCenter, PrivacyCenterLink } from '@/features/app-settings/ui/privacy-center';
import { getMobileMessages } from '@/shared/i18n/mobile-messages';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn(), signOut: vi.fn() }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: mocks.push }),
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
}));
const receipt = {
  id: '11111111-1111-4111-8111-111111111111',
  status: 'REQUESTED',
  requestedAt: '2026-12-24T10:00:00.000Z',
};
const ok = (data: unknown) => ({ response: { status: 200 }, data });
const owner = 'owner-a';
const getScopedApi = (current: () => boolean) =>
  current() ? ({ GET: mocks.get, POST: mocks.post } as never) : null;
let client: ReturnType<typeof createMobileQueryClient>;

function tree(locale: 'en' | 'uk' = 'en') {
  return (
    <QueryClientProvider client={client}>
      <IntlProvider locale={locale} messages={getMobileMessages(locale)} timeZone="UTC">
        <PrivacyCenterLink />
        <PrivacyCenter owner={owner} getScopedApi={getScopedApi} signOut={mocks.signOut} />
      </IntlProvider>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  client = createMobileQueryClient();
  client.setQueryData(accountQueryKeys.me(owner), { id: owner });
  onlineManager.setOnline(true);
  mocks.get.mockReset().mockResolvedValue(ok({ request: null }));
  mocks.post.mockReset().mockResolvedValue(ok({ request: receipt }));
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
});

describe('Privacy center native UI', () => {
  it('navigates from settings and submits only after explicit password and confirmation', async () => {
    const view = await render(tree());
    await fireEvent.press(view.getByTestId('settings-privacy-center'));
    expect(mocks.push).toHaveBeenCalledWith('/profile/privacy');
    await view.findByText('No deletion request has been registered.');
    await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
    await fireEvent.press(view.getByTestId('privacy-submit'));
    expect(mocks.post).not.toHaveBeenCalled();
    await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('privacy-submit'));
    await view.findByText('Deletion request received — awaiting review');
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('privacy-password')).toBeNull();
    expect(view.queryByTestId('privacy-submit')).toBeNull();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('never submits a stale form after same-owner session marker replacement', async () => {
    const view = await render(tree('uk'));
    await view.findByText('Запит на видалення не зареєстровано.');
    await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
    await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
    await act(async () => {
      client.clear();
      client.setQueryData(accountQueryKeys.me(owner), { id: owner });
    });
    await waitFor(() => expect(view.queryByTestId('privacy-submit')).toBeNull());
    expect(view.queryByTestId('privacy-password')).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('requires refresh after an uncertain POST, then clears the form', async () => {
    mocks.post.mockRejectedValueOnce(new Error('network'));
    const view = await render(tree());
    await view.findByText('No deletion request has been registered.');
    await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
    await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('privacy-submit'));
    await waitFor(() => expect(view.queryByTestId('privacy-submit')).toBeNull());
    expect(mocks.get).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByTestId('privacy-refresh'));
    await view.findByText('No deletion request has been registered.');
    expect(view.getByTestId('privacy-confirm').props.value).toBe(false);
    expect(view.getByTestId('privacy-submit').props.accessibilityState.disabled).toBe(true);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });
});
