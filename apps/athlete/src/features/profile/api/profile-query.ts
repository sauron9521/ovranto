import { queryOptions } from '@tanstack/react-query';

import { readWebAccount } from '@shared/api/account-read';

import { getProfileErrorMessage } from '../lib/profile-form';
import { profileQueryKeys } from '../lib/profile-query-keys';

export class ProfileRequestError extends Error {
  constructor(readonly status?: number) {
    super(
      status === undefined
        ? 'Немає з’єднання з API. Спробуйте пізніше.'
        : getProfileErrorMessage(status),
    );
    this.name = 'ProfileRequestError';
  }
}

/** Verify the current browser account before falling back to a legacy write. */
export async function verifyProfileOwner(ownerId: string) {
  const { response, data } = await readWebAccount();
  if (response.status !== 200) throw new ProfileRequestError(response.status);
  if (data?.id !== ownerId) throw new ProfileRequestError();
}

export function profileQueryOptions() {
  return queryOptions({
    queryKey: profileQueryKeys.me(),
    queryFn: async ({ signal }) => {
      try {
        const { response, data } = await readWebAccount(signal);
        if (response.status !== 200 || !data) {
          throw new ProfileRequestError(response.status);
        }
        return data;
      } catch (error) {
        if (error instanceof ProfileRequestError || signal.aborted) throw error;
        throw new ProfileRequestError();
      }
    },
    retry: false,
  });
}
