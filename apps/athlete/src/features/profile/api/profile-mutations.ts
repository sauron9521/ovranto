'use client';

import { writeCompatibleApiRoute } from '@ovranto/api-client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { webApi } from '@shared/api/client';
import { useAuthFailure } from '@shared/api/use-auth-failure';

import { getProfileErrorMessage, type ProfilePatch } from '../lib/profile-form';
import { profileQueryKeys } from '../lib/profile-query-keys';
import { ProfileRequestError, verifyProfileOwner } from './profile-query';

export class ProfileMutationError extends Error {
  constructor(readonly status?: number) {
    super(
      status === undefined
        ? 'Немає з’єднання з API. Спробуйте пізніше.'
        : getProfileErrorMessage(status),
    );
    this.name = 'ProfileMutationError';
  }
}

export function useUpdateProfileMutation(ownerId: string | undefined) {
  const queryClient = useQueryClient();
  const onError = useAuthFailure();

  return useMutation<void, ProfileMutationError, ProfilePatch>({
    mutationFn: async (body) => {
      try {
        if (!ownerId) throw new ProfileMutationError();
        const path = '/users/me';
        const { response, data } = await writeCompatibleApiRoute('PATCH', path, async (uri) => {
          if (uri === path) await verifyProfileOwner(ownerId);
          return webApi.PATCH(uri, { body });
        });
        if (response.status !== 200 || data?.id !== ownerId) {
          throw new ProfileMutationError(response.status);
        }
      } catch (error) {
        if (error instanceof ProfileMutationError) throw error;
        throw new ProfileMutationError(
          error instanceof ProfileRequestError ? error.status : undefined,
        );
      }
    },
    onSuccess: async () => {
      const queryKey = profileQueryKeys.me();
      await queryClient.cancelQueries({ queryKey, exact: true });
      await queryClient.invalidateQueries({
        queryKey,
        exact: true,
        // The editor explicitly refetches after PATCH and resets the form
        // from canonical GET data. Avoid a redundant automatic request.
        refetchType: 'none',
      });
    },
    onError,
    retry: false,
  });
}
