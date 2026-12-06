import { writeCompatibleApiRoute } from '@ovranto/api-client';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/features/auth';
import { accountQueryKeys } from '@/shared/api/query-client';
import { profilePatch, type EditProfileValues } from '../lib/edit-profile-schema';

export function useEditProfile() {
  const { account, getScopedApi, signOut } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: EditProfileValues) => {
      if (!onlineManager.isOnline()) throw new Error('Немає мережі. Профіль не збережено.');
      if (!account) throw new Error('Немає доступу до API.');
      const key = accountQueryKeys.me(account.id);
      const cache = queryClient.getQueryCache();
      const lookup = () => cache.find({ queryKey: key, exact: true });
      const epoch = lookup();
      const isCurrent = () => Boolean(epoch && epoch === lookup() && queryClient.getQueryData(key));
      const api = getScopedApi(isCurrent);
      if (!api) throw new Error('Немає доступу до API.');
      const body = profilePatch(values);
      const response = await writeCompatibleApiRoute(
        'PATCH',
        '/users/me',
        (uri) => api.PATCH(uri, { body }),
        () => isCurrent() && onlineManager.isOnline(),
      );
      if (!isCurrent()) throw new Error('Сесію змінено.');
      if (response.response.status === 401) {
        await signOut();
        throw new Error('Сесію завершено.');
      }
      if (response.response.status !== 200 || response.data?.id !== account.id) {
        throw new Error('Не вдалося оновити профіль.');
      }
      // Keep the verified profile available even while its GET query is inactive.
      queryClient.setQueryData(key, response.data);
      void queryClient.invalidateQueries({ queryKey: key });
      return response.data;
    },
    networkMode: 'always',
    retry: false,
  });
}
