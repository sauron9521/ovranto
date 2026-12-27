import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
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
let originalState: typeof AppState.currentState;
let changeAppState: ((state: AppStateStatus) => void) | undefined;
const removeAppState = vi.fn();

async function appState(state: AppStateStatus) {
  await act(async () => {
    AppState.currentState = state;
    changeAppState?.(state);
  });
}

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
  originalState = AppState.currentState;
  AppState.currentState = 'active';
  changeAppState = undefined;
  removeAppState.mockClear();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    changeAppState = listener as (state: AppStateStatus) => void;
    return { remove: removeAppState } as ReturnType<typeof AppState.addEventListener>;
  });
  client = createMobileQueryClient();
  client.setQueryData(accountQueryKeys.me(owner), { id: owner });
  onlineManager.setOnline(true);
  mocks.get.mockReset().mockResolvedValue(ok({ request: null }));
  mocks.post.mockReset().mockResolvedValue(ok({ request: receipt }));
});
afterEach(() => {
  cleanup();
  AppState.currentState = originalState;
  vi.restoreAllMocks();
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

  it('does not read or open a confirmation while the app is already inactive', async () => {
    AppState.currentState = 'background';
    const view = await render(tree());
    expect(mocks.get).not.toHaveBeenCalled();
    expect(view.queryByTestId('privacy-password')).toBeNull();
    expect(view.queryByTestId('privacy-submit')).toBeNull();
  });

  it.each(['inactive', 'background'] as const)(
    'clears a prepared confirmation on %s even before the auth cache is invalidated',
    async (state) => {
      const view = await render(tree());
      await view.findByText('No deletion request has been registered.');
      await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
      await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
      expect(view.getByTestId('privacy-submit').props.accessibilityState.disabled).toBe(false);

      await appState(state);
      expect(client.getQueryData(accountQueryKeys.me(owner))).toEqual({ id: owner });
      expect(view.queryByTestId('privacy-password')).toBeNull();
      expect(view.queryByTestId('privacy-submit')).toBeNull();
      expect(
        view.getByText(
          'The private session changed or was interrupted. Open Privacy center again from settings.',
        ),
      ).toBeTruthy();
      await appState('active');
      expect(view.queryByTestId('privacy-submit')).toBeNull();
      expect(mocks.get).toHaveBeenCalledTimes(1);
      expect(mocks.post).not.toHaveBeenCalled();

      await view.unmount();
      expect(removeAppState).toHaveBeenCalled();
      const reopened = await render(tree());
      await reopened.findByText('No deletion request has been registered.');
      expect(reopened.getByTestId('privacy-confirm').props.value).toBe(false);
      expect(reopened.getByTestId('privacy-submit').props.accessibilityState.disabled).toBe(true);
      expect(mocks.get).toHaveBeenCalledTimes(2);
    },
  );

  it('blocks a stale submit before the background listener runs', async () => {
    const view = await render(tree());
    await view.findByText('No deletion request has been registered.');
    await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
    await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
    AppState.currentState = 'inactive';
    await fireEvent.press(view.getByTestId('privacy-submit'));
    expect(mocks.post).not.toHaveBeenCalled();
    await appState('inactive');
    expect(view.queryByTestId('privacy-password')).toBeNull();
  });

  it('aborts an initial GET and ignores a late receipt after the app stops being active', async () => {
    let finish!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = await render(tree());
    const signal = mocks.get.mock.calls[0]![1].signal as AbortSignal;
    await appState('inactive');
    expect(signal.aborted).toBe(true);
    await act(async () => finish(ok({ request: receipt })));
    expect(view.queryByText('Deletion request received — awaiting review')).toBeNull();
    expect(view.queryByTestId('privacy-submit')).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('aborts a pending POST on background, ignores a late receipt and reconciles by GET on reopening', async () => {
    let finish!: (value: unknown) => void;
    mocks.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = await render(tree());
    await view.findByText('No deletion request has been registered.');
    await fireEvent.changeText(view.getByTestId('privacy-password'), 'secret');
    await fireEvent(view.getByTestId('privacy-confirm'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('privacy-submit'));
    const signal = mocks.post.mock.calls[0]![1].signal as AbortSignal;
    await appState('background');
    expect(signal.aborted).toBe(true);
    await act(async () => finish(ok({ request: receipt })));
    expect(view.queryByText('Deletion request received — awaiting review')).toBeNull();
    await appState('active');
    expect(mocks.get).toHaveBeenCalledTimes(1);
    await view.unmount();

    mocks.get.mockResolvedValueOnce(ok({ request: receipt }));
    const reopened = await render(tree());
    await reopened.findByText('Deletion request received — awaiting review');
    expect(reopened.queryByTestId('privacy-submit')).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.post).toHaveBeenCalledTimes(1);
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
