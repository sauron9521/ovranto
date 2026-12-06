'use client';

import { writeCompatibleFetchRoute } from '@ovranto/api-client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuthFailure } from '@shared/api/use-auth-failure';

import { avatarErrorMessage } from '../lib/avatar';
import { profileQueryKeys } from '../lib/profile-query-keys';
import { ProfileRequestError, verifyProfileOwner } from './profile-query';

export type AvatarMutationInput = { action: 'upload'; file: File } | { action: 'delete' };

export class AvatarMutationError extends Error {
  constructor(readonly status?: number) {
    super(
      status === undefined
        ? 'Немає з’єднання з API. Спробуйте пізніше.'
        : avatarErrorMessage(status),
    );
    this.name = 'AvatarMutationError';
  }
}

export function useAvatarMutation(ownerId: string) {
  const queryClient = useQueryClient();
  const onError = useAuthFailure();

  return useMutation<void, AvatarMutationError, AvatarMutationInput>({
    mutationFn: async (input) => {
      try {
        const path = '/users/me/avatar';
        const method = input.action === 'upload' ? 'POST' : 'DELETE';
        const response = await writeCompatibleFetchRoute(method, path, async (uri) => {
          if (uri === path) await verifyProfileOwner(ownerId);
          // Build a fresh multipart body for each upload. The browser supplies the boundary.
          let form: FormData | undefined;
          if (input.action === 'upload') {
            form = new FormData();
            form.append('file', input.file);
          }
          return fetch('/backend' + uri, { method, credentials: 'include', body: form });
        });
        if (response.status !== 200) {
          throw new AvatarMutationError(response.status);
        }
      } catch (error) {
        if (error instanceof AvatarMutationError) throw error;
        throw new AvatarMutationError(
          error instanceof ProfileRequestError ? error.status : undefined,
        );
      }
    },
    onSuccess: async () => {
      const queryKey = profileQueryKeys.me();
      await queryClient.cancelQueries({ queryKey, exact: true });
      // The component explicitly re-reads canonical /users/me once after
      // upload/delete. Do not issue a second background request here.
      await queryClient.invalidateQueries({
        queryKey,
        exact: true,
        refetchType: 'none',
      });
    },
    onError,
    retry: false,
  });
}
