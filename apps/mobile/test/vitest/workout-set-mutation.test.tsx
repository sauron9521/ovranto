import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClientProvider, QueryObserver, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MobileAccessDeniedError, MobileReadHttpError } from '@/shared/api/api-error-policy';
import { useAuth } from '@/features/auth';
import {
  useWorkoutSetMutation,
  WorkoutSetOutcomeUnknownError,
  WorkoutSetRateLimitError,
} from '@/features/workouts/model/workout-set-mutation';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';

vi.mock('@/features/auth', () => ({ useAuth: vi.fn() }));

const haptic = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('expo-haptics', () => ({
  notificationAsync: haptic,
  NotificationFeedbackType: { Success: 'success' },
}));
const patch = vi.fn();
const signOut = vi.fn();
const accountId = 'athlete-1';
const workoutId = 'workout-1';
const setId = 'set-1';
const payload = { setId, body: { status: 'SKIPPED' as const, expectedRevision: 2 } };
const original = { id: setId, workoutExerciseId: 'exercise', revision: 2, status: 'PENDING' };
const saved = {
  ...original,
  status: 'SKIPPED',
  revision: 3,
  actualReps: null,
  actualWeightKg: null,
  actualDurationSeconds: null,
  actualDistanceMeters: null,
  rpe: null,
  rir: null,
};
const detailKey = accountQueryKeys.workoutDetail(accountId, workoutId);
const workout = (set: typeof original) => ({
  id: workoutId,
  athleteId: accountId,
  status: 'IN_PROGRESS',
  exercises: [{ id: 'exercise', sets: [set, { ...original, id: 'sibling' }] }],
});

async function harness({
  read = async () => ({ status: 'COMPLETED' }),
  seedAccount = true,
}: {
  read?: () => Promise<{ status: string }>;
  seedAccount?: boolean;
} = {}) {
  const client = createMobileQueryClient();
  const key = accountQueryKeys.workoutDetail(accountId, workoutId);
  if (seedAccount) client.setQueryData(accountQueryKeys.me(accountId), { id: accountId });
  client.setQueryData(key, workout(original));
  const get = vi.fn(read);
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: async () => {
      const value = await get();
      client.setQueryData<number>(
        accountQueryKeys.workoutDetailRead(accountId, workoutId),
        (current) => (current ?? 0) + 1,
      );
      return value;
    },
    staleTime: Infinity,
    retry: false,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  vi.mocked(useAuth).mockReturnValue({
    account: { id: accountId },
    capabilities: { athlete: true, admin: false, trainer: false },
    getScopedApi: (current: () => boolean) => (current() ? { PATCH: patch } : null),
    signOut,
  } as unknown as ReturnType<typeof useAuth>);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = await renderHook(() => useWorkoutSetMutation(workoutId), { wrapper });
  return {
    ...rendered,
    get,
    client,
    dispose: async () => {
      await rendered.unmount();
      unsubscribe();
      client.clear();
    },
  };
}

async function submit(result: Awaited<ReturnType<typeof harness>>['result']) {
  let caught: unknown;
  await act(async () => {
    try {
      await result.current.mutateAsync(payload);
    } catch (error) {
      caught = error;
    }
  });
  return caught;
}

describe('WorkoutSetMutation uncertain PATCH outcomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onlineManager.setOnline(true);
  });
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it.each([200, 401, 503])(
    'ignores late HTTP %i after unmount and same-account sign-in',
    async (status) => {
      const h = await harness();
      let release!: (value: unknown) => void;
      patch.mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      let request!: Promise<unknown>;
      await act(async () => {
        request = h.result.current.mutateAsync(payload).catch(() => null);
      });
      expect(patch).toHaveBeenCalledOnce();
      await h.unmount();
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(accountId), { id: accountId });
      const fresh = workout({ ...original, revision: 4, status: 'COMPLETED' });
      h.client.setQueryData(detailKey, fresh);
      release({ response: { status }, data: status === 200 ? saved : undefined });
      await request;
      expect(signOut).not.toHaveBeenCalled();
      expect(h.client.getQueryData(detailKey)).toEqual(fresh);
      expect(h.client.getQueryState(detailKey)?.isInvalidated).toBe(false);
      expect(h.get).not.toHaveBeenCalled();
      expect(haptic).not.toHaveBeenCalled();
      h.client.clear();
    },
  );

  it.each([
    { id: 'sibling' },
    { workoutExerciseId: 'other' },
    { revision: 2 },
    { revision: 4 },
    { status: 'COMPLETED' },
  ])('verifies a mismatched receipt via GET only %#', async (change) => {
    const h = await harness({ read: async () => workout(original) });
    try {
      patch.mockResolvedValueOnce({ response: { status: 200 }, data: { ...saved, ...change } });
      expect(await submit(h.result)).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(h.get).toHaveBeenCalledOnce();
      expect(patch).toHaveBeenCalledOnce();
      expect(h.client.getQueryData(detailKey)).toEqual(workout(original));
      expect(haptic).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it.each([
    { actualReps: 7 },
    { actualWeightKg: '62.49' },
    { actualWeightKg: '' },
    { actualDurationSeconds: null },
    { actualDistanceMeters: undefined },
    { restSeconds: 1 },
    { rpe: '8' },
    { rir: null },
    { notes: 'different' },
  ])('reconciles a receipt with incorrect submitted metrics %#', async (change) => {
    const h = await harness({ read: async () => workout(original) });
    const body = {
      status: 'COMPLETED' as const,
      expectedRevision: 2,
      actualReps: 8,
      actualWeightKg: 62.5,
      actualDurationSeconds: 40,
      actualDistanceMeters: 300.5,
      restSeconds: 0,
      rpe: 7.5,
      rir: 0,
      notes: 'strong',
    };
    const receipt = {
      ...saved,
      status: 'COMPLETED',
      actualReps: 8,
      actualWeightKg: '62.50',
      actualDurationSeconds: 40,
      actualDistanceMeters: '300.50',
      restSeconds: 0,
      rpe: '7.5',
      rir: 0,
      notes: 'strong',
      ...change,
    };
    patch.mockResolvedValueOnce({ response: { status: 200 }, data: receipt });
    try {
      await act(async () => {
        await expect(h.result.current.mutateAsync({ setId, body })).rejects.toBeInstanceOf(
          WorkoutSetOutcomeUnknownError,
        );
      });
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).toHaveBeenCalledOnce();
      expect(h.client.getQueryData(detailKey)).toEqual(workout(original));
      expect(haptic).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('accepts equivalent decimal receipt values and explicit null clears', async () => {
    const h = await harness();
    const body = {
      status: 'COMPLETED' as const,
      expectedRevision: 2,
      actualReps: null,
      actualWeightKg: 62.5,
      actualDistanceMeters: 0,
      notes: null,
    };
    const receipt = {
      ...saved,
      status: 'COMPLETED',
      actualReps: null,
      actualWeightKg: '62.50',
      actualDistanceMeters: '0.00',
      notes: null,
    };
    patch.mockResolvedValueOnce({ response: { status: 200 }, data: receipt });
    try {
      await act(async () => {
        await expect(h.result.current.mutateAsync({ setId, body })).resolves.toEqual(receipt);
      });
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).not.toHaveBeenCalled();
      expect(haptic).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  });

  it.each([{ actualReps: 1 }, { actualWeightKg: '0' }, { notes: '' }])(
    'does not confirm a failed explicit null clear %#',
    async (change) => {
      const h = await harness({ read: async () => workout(original) });
      const body = {
        status: 'COMPLETED' as const,
        expectedRevision: 2,
        actualReps: null,
        actualWeightKg: null,
        notes: null,
      };
      patch.mockResolvedValueOnce({
        response: { status: 200 },
        data: {
          ...saved,
          status: 'COMPLETED',
          actualReps: null,
          actualWeightKg: null,
          notes: null,
          ...change,
        },
      });
      try {
        await act(async () => {
          await expect(h.result.current.mutateAsync({ setId, body })).rejects.toBeInstanceOf(
            WorkoutSetOutcomeUnknownError,
          );
        });
        expect(patch).toHaveBeenCalledOnce();
        expect(h.get).toHaveBeenCalledOnce();
        expect(haptic).not.toHaveBeenCalled();
      } finally {
        await h.dispose();
      }
    },
  );

  it.each([
    { actualReps: 5 },
    { actualWeightKg: '0.00' },
    { actualDurationSeconds: 30 },
    { actualDistanceMeters: '1.00' },
    { rpe: '7.0' },
    { rir: 0 },
    { actualReps: undefined },
    { actualWeightKg: undefined },
    { rpe: undefined },
  ])('reconciles a skipped receipt without cleared performance values %#', async (change) => {
    const h = await harness({ read: async () => workout(original) });
    patch.mockResolvedValueOnce({ response: { status: 200 }, data: { ...saved, ...change } });
    try {
      expect(await submit(h.result)).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).toHaveBeenCalledOnce();
      expect(h.client.getQueryData(detailKey)).toEqual(workout(original));
      expect(haptic).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('does not accept a concurrent skipped GET that retains performance values', async () => {
    const h = await harness({ read: async () => workout(original) });
    try {
      patch.mockImplementationOnce(async () => {
        const stale = { ...saved, actualReps: 5 };
        h.client.setQueryData(detailKey, workout(stale));
        return { response: { status: 200 }, data: saved };
      });
      expect(await submit(h.result)).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).toHaveBeenCalledOnce();
      expect(haptic).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('honors an HTTP-date instead of the fallback', async () => {
    const h = await harness();
    try {
      const date = new Date(Date.now() + 123000).toUTCString();
      patch.mockResolvedValueOnce({
        response: { status: 429, headers: new Headers({ 'Retry-After': date }) },
      });
      const error = (await submit(h.result)) as WorkoutSetRateLimitError;
      expect(error.retryAfterSeconds).toBeGreaterThan(120);
      expect(error.retryAfterSeconds).toBeLessThanOrEqual(123);
    } finally {
      await h.dispose();
    }
  });
  it.each(['SKIPPED', 'COMPLETED'] as const)(
    'acknowledges exactly the requested %s result',
    async (status) => {
      const h = await harness();
      const receipt = { ...saved, status };
      patch.mockResolvedValueOnce({ response: { status: 200 }, data: receipt });
      try {
        await act(async () => {
          await expect(
            h.result.current.mutateAsync({ setId, body: { status, expectedRevision: 2 } }),
          ).resolves.toEqual(receipt);
        });
        expect(patch).toHaveBeenCalledOnce();
        expect(h.client.getQueryData(detailKey)).toEqual(workout(receipt));
        expect(h.get).not.toHaveBeenCalled();
        expect(haptic).toHaveBeenCalledOnce();
      } finally {
        await h.dispose();
      }
    },
  );

  it.each([401, 403, 404, 409] as const)(
    'handles current HTTP %i without an automatic GET',
    async (status) => {
      const h = await harness();
      try {
        h.client.setQueryData(accountQueryKeys.workoutDetailRead(accountId, workoutId), 7);
        patch.mockResolvedValueOnce({ response: { status } });
        const e = await submit(h.result);
        expect(e).toMatchObject(
          status === 401
            ? { code: 'expired' }
            : status === 403
              ? { code: 'forbidden' }
              : { code: 'conflict', readVersionAtFailure: 7 },
        );
        expect(signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
        expect(h.get).not.toHaveBeenCalled();
        expect(patch).toHaveBeenCalledOnce();
        expect(h.client.getQueryState(detailKey)?.isInvalidated).toBe(
          status === 404 || status === 409,
        );
        expect(haptic).not.toHaveBeenCalled();
      } finally {
        await h.dispose();
      }
    },
  );

  it.each([
    ['invalid', 60],
    ['9999999', 86400],
    ['15', 15],
  ] as const)('bounds Retry-After %s', async (header, seconds) => {
    const h = await harness();
    try {
      patch.mockResolvedValueOnce({
        response: { status: 429, headers: new Headers({ 'Retry-After': header }) },
      });
      expect(await submit(h.result)).toMatchObject({ retryAfterSeconds: seconds });
      expect(h.get).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  });

  it.each([{ athleteId: 'other' }, { id: 'other' }, { status: 'COMPLETED' }, workout(saved)])(
    'rejects a stale cached target before dispatch %#',
    async (change) => {
      const h = await harness();
      try {
        h.client.setQueryData(detailKey, { ...workout(original), ...change });
        expect(await submit(h.result)).toMatchObject({ code: 'conflict' });
        expect(patch).not.toHaveBeenCalled();
        expect(h.get).not.toHaveBeenCalled();
      } finally {
        await h.dispose();
      }
    },
  );

  it('does not downgrade a newer result that arrived during the PATCH', async () => {
    const latest = workout({ ...original, status: 'COMPLETED', revision: 4 });
    const h = await harness({ read: async () => latest });
    try {
      patch.mockImplementationOnce(async () => {
        h.client.setQueryData(detailKey, latest);
        return { response: { status: 200 }, data: saved };
      });
      expect(await submit(h.result)).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(h.client.getQueryData(detailKey)).toEqual(latest);
      expect(haptic).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  });

  it('stops reconciliation when the account marker is replaced while cancelling reads', async () => {
    const h = await harness();
    try {
      patch.mockRejectedValueOnce(new Error('lost'));
      const cancel = h.client.cancelQueries.bind(h.client);
      vi.spyOn(h.client, 'cancelQueries').mockImplementationOnce(async (options) => {
        await cancel(options);
        const marker = accountQueryKeys.me(accountId);
        h.client.removeQueries({ queryKey: marker, exact: true });
        h.client.setQueryData(marker, { id: accountId });
      });
      await submit(h.result);
      expect(h.client.getQueryState(detailKey)?.isInvalidated).toBe(false);
      expect(h.get).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  });

  it('never sends an offline press if the connection returns before mutation execution', async () => {
    const h = await harness();
    try {
      await act(async () => {
        onlineManager.setOnline(false);
        const request = h.result.current.mutateAsync(payload);
        onlineManager.setOnline(true);
        await expect(request).rejects.toMatchObject({ code: 'offline' });
      });
      expect(patch).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });
  it('accepts a matching read that settled ahead of the PATCH receipt', async () => {
    const h = await harness();
    try {
      patch.mockImplementationOnce(async () => {
        h.client.setQueryData(detailKey, workout(saved));
        return { response: { status: 200 }, data: saved };
      });
      expect(await submit(h.result)).toBeUndefined();
      expect(haptic).toHaveBeenCalledOnce();
      expect(h.get).not.toHaveBeenCalled();
      expect(h.client.getQueryData(detailKey)).toEqual(workout(saved));
    } finally {
      await h.dispose();
    }
  });

  it('does not confirm a concurrent same-revision GET with different submitted values', async () => {
    const h = await harness({ read: async () => workout(original) });
    const body = { status: 'COMPLETED' as const, expectedRevision: 2, actualReps: 8 };
    const receipt = { ...saved, status: 'COMPLETED', actualReps: 8 };
    try {
      patch.mockImplementationOnce(async () => {
        const latest = { ...receipt, actualReps: 7 };
        h.client.setQueryData(detailKey, workout(latest));
        return { response: { status: 200 }, data: receipt };
      });
      await act(async () => {
        await expect(h.result.current.mutateAsync({ setId, body })).rejects.toBeInstanceOf(
          WorkoutSetOutcomeUnknownError,
        );
      });
      expect(patch).toHaveBeenCalledOnce();
      expect(h.get).toHaveBeenCalledOnce();
      expect(haptic).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('does not dispatch a delayed submit after the same account signs in again', async () => {
    const h = await harness();
    try {
      const previous = h.result.current;
      const marker = accountQueryKeys.me(accountId);
      h.client.removeQueries({ queryKey: marker, exact: true });
      h.client.setQueryData(marker, { id: accountId });
      await h.rerender(undefined);
      await act(async () => {
        await expect(previous.mutateAsync(payload)).rejects.toMatchObject({ code: 'session' });
      });
      expect(patch).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('a lost response checks GET once and never automatically repeats PATCH', async () => {
    patch.mockRejectedValue(new TypeError('socket closed; do not show transport details'));
    const h = await harness();
    try {
      await new Promise((resolve) => setTimeout(resolve, 3));
      const error = await submit(h.result);
      expect(error).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect((error as WorkoutSetOutcomeUnknownError).canonicalStateVerified).toBe(true);
      expect((error as Error).message).not.toContain('socket');
      expect(patch).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}/sets/{setId}', {
        params: { path: { id: workoutId, setId } },
        body: payload.body,
      });
      expect(h.get).toHaveBeenCalledTimes(1);
      expect(h.client.getQueryData(accountQueryKeys.workoutDetail(accountId, workoutId))).toEqual({
        status: 'COMPLETED',
      });
    } finally {
      await h.dispose();
    }
  });

  it('HTTP 503 after a possible server write runs GET but not a second PATCH', async () => {
    patch.mockResolvedValue({ response: { status: 503, headers: new Headers() } });
    const h = await harness();
    try {
      const error = await submit(h.result);
      expect(error).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(h.get).toHaveBeenCalledTimes(1);
    } finally {
      await h.dispose();
    }
  });

  it.each([409, 429])('known rejected HTTP %s does not trigger reconciliation', async (status) => {
    patch.mockResolvedValue({
      response: { status, headers: new Headers({ 'retry-after': '15' }) },
    });
    const h = await harness();
    try {
      const error = await submit(h.result);
      expect(error).not.toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      if (status === 429) expect(error).toBeInstanceOf(WorkoutSetRateLimitError);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(h.get).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('a failed canonical GET cannot confirm the uncertain outcome', async () => {
    patch.mockRejectedValue(new TypeError('response lost'));
    const h = await harness({
      read: async () => {
        throw new Error('read failed');
      },
    });
    try {
      const error = await submit(h.result);
      expect(error).toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect((error as WorkoutSetOutcomeUnknownError).canonicalStateVerified).toBe(false);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(h.get).toHaveBeenCalledTimes(1);
    } finally {
      await h.dispose();
    }
  });

  it('refuses both PATCH and GET without a verified account', async () => {
    patch.mockRejectedValue(new TypeError('response lost'));
    const h = await harness({ seedAccount: false });
    try {
      const error = await submit(h.result);
      expect(error).toMatchObject({ code: 'session' });
      expect(h.get).not.toHaveBeenCalled();
      expect(patch).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('offline preflight never sends PATCH or reconciliation GET', async () => {
    onlineManager.setOnline(false);
    const h = await harness();
    try {
      const error = await submit(h.result);
      expect(error).not.toBeInstanceOf(WorkoutSetOutcomeUnknownError);
      expect(patch).not.toHaveBeenCalled();
      expect(h.get).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });
});

it.each([new MobileAccessDeniedError(), new MobileReadHttpError(404, 'hidden')])(
  'does not publish a successful set PATCH or haptic after %s',
  async (denied) => {
    vi.clearAllMocks();
    const h = await harness();
    try {
      patch.mockImplementationOnce(async () => {
        await expect(
          h.client.fetchQuery({
            queryKey: detailKey,
            queryFn: async () => {
              throw denied;
            },
            staleTime: 0,
            retry: false,
          }),
        ).rejects.toBe(denied);
        return { response: { status: 200 }, data: saved };
      });
      const failure = await submit(h.result);
      expect(failure).toMatchObject({ code: 'conflict' });
      expect(h.client.getQueryState(detailKey)?.error).toBe(denied);
      expect(h.client.getQueryData(detailKey)).toEqual(workout(original));
      expect(haptic).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledOnce();
    } finally {
      await h.dispose();
    }
  },
);

it('does not dispatch a set PATCH from a denied cache', async () => {
  vi.clearAllMocks();
  const h = await harness();
  const denied = new MobileAccessDeniedError();
  try {
    await expect(
      h.client.fetchQuery({
        queryKey: detailKey,
        queryFn: async () => {
          throw denied;
        },
        staleTime: 0,
        retry: false,
      }),
    ).rejects.toBe(denied);
    expect(await submit(h.result)).toMatchObject({ code: 'conflict' });
    expect(patch).not.toHaveBeenCalled();
    expect(h.client.getQueryState(detailKey)?.error).toBe(denied);
    expect(haptic).not.toHaveBeenCalled();
  } finally {
    await h.dispose();
  }
});
