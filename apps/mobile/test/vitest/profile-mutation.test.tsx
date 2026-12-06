import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditProfile } from '@/features/profile/edit';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';

const auth = vi.hoisted(() => ({ patch: vi.fn(), signOut: vi.fn() }));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: { id: 'owner' },
    getScopedApi: (isCurrent: () => boolean) => (isCurrent() ? { PATCH: auth.patch } : null),
    signOut: auth.signOut,
  }),
}));

const form = {
  displayName: 'New name',
  firstName: '',
  lastName: '',
  height: '193',
  weight: '81,5',
};
const options = {
  body: { displayName: 'New name', firstName: null, lastName: null, height: 193, weight: 81.5 },
};
const existing = { id: 'owner', profile: { displayName: 'Old name' } };
const updated = { id: 'owner', profile: options.body };
const missing = {
  response: { status: 404 },
  error: { message: 'Cannot PATCH /v1/users/me' },
};

async function mount() {
  const client = createMobileQueryClient();
  const key = accountQueryKeys.me('owner');
  client.setQueryData(key, existing);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = await renderHook(useEditProfile, { wrapper });
  return { ...hook, client, key };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('mobile profile mutation compatibility', () => {
  it.each([false, true])(
    'confirms a profile write before updating the cache (legacy API: %s)',
    async (legacy) => {
      const h = await mount();
      if (legacy) auth.patch.mockResolvedValueOnce(missing);
      auth.patch.mockResolvedValueOnce({ response: { status: 200 }, data: updated });

      await act(async () => {
        await expect(h.result.current.mutateAsync(form)).resolves.toEqual(updated);
      });
      expect(auth.patch.mock.calls).toEqual(
        legacy
          ? [
              ['/v1/users/me', options],
              ['/users/me', options],
            ]
          : [['/v1/users/me', options]],
      );
      expect(h.client.getQueryData(h.key)).toEqual(updated);
      await h.unmount();
      h.client.clear();
    },
  );

  it.each([missing, { response: { status: 200 }, data: updated }])(
    'ignores an obsolete response with HTTP $response.status after the cache epoch changes',
    async (result) => {
      const h = await mount();
      auth.patch.mockImplementationOnce(async () => {
        // Even signing back in with the same account creates a new verified cache entry.
        h.client.clear();
        h.client.setQueryData(h.key, existing);
        return result;
      });

      await act(async () => {
        await expect(h.result.current.mutateAsync(form)).rejects.toThrow('Сесію змінено.');
      });
      expect(auth.patch).toHaveBeenCalledExactlyOnceWith('/v1/users/me', options);
      expect(h.client.getQueryData(h.key)).toEqual(existing);
      expect(auth.signOut).not.toHaveBeenCalled();
      await h.unmount();
      h.client.clear();
    },
  );
});
