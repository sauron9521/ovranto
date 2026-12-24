import type { operations } from '@ovranto/api-client';
import { z } from 'zod';

import type { createMobileApi } from '../../../shared/api/client';

type Api = ReturnType<typeof createMobileApi>;
type Receipt = NonNullable<
  operations['AccountDeletionRequestsController_findOwn_v1']['responses'][200]['content']['application/json']['request']
>;
type Submission =
  operations['AccountDeletionRequestsController_submit_v1']['requestBody']['content']['application/json'];

const responseSchema = z.strictObject({
  request: z
    .strictObject({
      id: z.uuid(),
      status: z.literal('REQUESTED'),
      requestedAt: z.iso.datetime(),
    })
    .nullable(),
});

export type DeletionStatus =
  | { kind: 'ready'; request: Receipt | null }
  | {
      kind:
        | 'loading'
        | 'unauthenticated'
        | 'scopeChanged'
        | 'forbidden'
        | 'rateLimited'
        | 'unavailable';
    };

export type DeletionScope = {
  getScopedApi: (isCurrent: () => boolean) => Api | null;
  isCurrent: () => boolean;
  isOnline: () => boolean;
  publish: (status: DeletionStatus) => void;
};

const path = '/v1/users/me/account-deletion-request';

/** One focused, verified account epoch. No cache, offline queue, or write replay. */
export function createDeletionIntake(scope: DeletionScope) {
  let active = true;
  let pending: AbortController | null = null;
  let status: DeletionStatus = { kind: 'loading' };
  const current = () => active && scope.isCurrent();
  const api = scope.getScopedApi(current);

  function publish(next: DeletionStatus) {
    if (!current()) return;
    status = next;
    scope.publish(next);
  }

  async function run(body?: Submission) {
    if (!current() || pending) return;
    if (body && (status.kind !== 'ready' || status.request)) return;
    if (!api || !scope.isOnline()) {
      publish({ kind: 'unavailable' });
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 15_000);
    publish({ kind: 'loading' });
    try {
      const result = body
        ? await api.POST(path, { body, signal: controller.signal, redirect: 'error' })
        : await api.GET(path, { signal: controller.signal, redirect: 'error' });
      if (!current()) return;
      if (controller.signal.aborted) {
        publish({ kind: 'unavailable' });
        return;
      }
      switch (result.response.status) {
        case 200: {
          const parsed = responseSchema.safeParse(result.data);
          publish(
            parsed.success && (!body || parsed.data.request)
              ? { kind: 'ready', request: parsed.data.request }
              : { kind: 'unavailable' },
          );
          break;
        }
        case 401:
          publish({ kind: 'unauthenticated' });
          break;
        case 403:
          publish({ kind: 'forbidden' });
          break;
        case 429:
          publish({ kind: 'rateLimited' });
          break;
        default:
          publish({ kind: 'unavailable' });
      }
    } catch {
      // A lost response may conceal a committed receipt. Require a fresh GET.
      publish({ kind: 'unavailable' });
    } finally {
      clearTimeout(timeout);
      pending = null;
    }
  }

  return {
    read: () => run(),
    submit: (password: string, confirmed: boolean) => {
      if (confirmed !== true || !password.trim()) return Promise.resolve();
      return run({ confirm: true, password });
    },
    close: () => {
      active = false;
      pending?.abort();
    },
    current,
  };
}
