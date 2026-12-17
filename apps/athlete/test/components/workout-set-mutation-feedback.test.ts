import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';

const { useMutationMock, useQueryClientMock, patchMock, getMock, authFailureMock } = vi.hoisted(
  () => ({
    useMutationMock: vi.fn(),
    useQueryClientMock: vi.fn(),
    patchMock: vi.fn(),
    getMock: vi.fn(),
    authFailureMock: vi.fn(),
  }),
);

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useMutation: useMutationMock,
  useQueryClient: useQueryClientMock,
}));
vi.mock('@shared/api/client', () => ({ webApi: { PATCH: patchMock, GET: getMock } }));
vi.mock('@shared/api/use-auth-failure', () => ({ useAuthFailure: () => authFailureMock }));

import { QueryClient as Client } from '@tanstack/react-query';
import {
  useUpdateWorkoutSetMutation,
  WorkoutSetMutationError,
} from '@features/workouts/api/workout-set-mutation';
import type { WorkoutDetailsData } from '@features/workouts/lib/workout-details';
import type { WorkoutSetPayload } from '@features/workouts/lib/workout-set-form';

const key = ['workouts', 'detail', 'workout-1'];
const initial = {
  id: 'set-1',
  revision: 0,
  status: 'PENDING',
  actualReps: null,
  actualWeightKg: null,
  actualDurationSeconds: null,
  actualDistanceMeters: null,
  restSeconds: null,
  rpe: null,
  rir: null,
  notes: null,
};
const persisted = {
  ...initial,
  revision: 1,
  status: 'COMPLETED',
  actualReps: 8,
  actualWeightKg: '62.50',
};
const input = {
  setId: 'set-1',
  body: { status: 'COMPLETED' as const, expectedRevision: 0, actualReps: 8, actualWeightKg: 62.5 },
};
const existing = {
  id: 'workout-1',
  athleteId: 'owner',
  status: 'IN_PROGRESS',
  exercises: [{ id: 'exercise-1', sets: [initial, { id: 'set-2', revision: 0 }] }],
} as unknown as WorkoutDetailsData;

let client: QueryClient;
type MutationOptions = {
  mutationFn: (request: { setId: string; body: WorkoutSetPayload }) => Promise<unknown>;
  onError: (error: unknown) => void;
  retry: boolean;
  networkMode: string;
  refreshSet: (id: string) => Promise<unknown>;
};

function options() {
  return renderHook(() => useUpdateWorkoutSetMutation('workout-1')).result
    .current as unknown as MutationOptions;
}

function server(set: typeof persisted, overrides = {}) {
  return {
    response: { status: 200 },
    data: { ...existing, exercises: [{ sets: [set] }], ...overrides },
  };
}

function current() {
  return client.getQueryData<WorkoutDetailsData>(key)?.exercises[0]?.sets[0];
}

afterEach(() => {
  cleanup();
  client.clear();
});
beforeEach(() => {
  vi.resetAllMocks();
  client = new Client();
  client.setQueryData(key, existing);
  useMutationMock.mockImplementation((config) => config);
  useQueryClientMock.mockReturnValue(client);
});

test('sends the captured revision, accepts a persisted matching set response and preserves sibling sets', async () => {
  const config = options();
  patchMock.mockResolvedValue({ response: { status: 200 }, data: persisted });
  expect(await config.mutationFn(input)).toEqual(persisted);
  expect(patchMock).toHaveBeenCalledExactlyOnceWith('/v1/workouts/{id}/sets/{setId}', {
    params: { path: { id: 'workout-1', setId: 'set-1' } },
    body: input.body,
  });
  expect(current()).toEqual(persisted);
  expect(client.getQueryData<WorkoutDetailsData>(key)?.exercises[0]?.sets[1]).toEqual(
    existing.exercises[0]?.sets[1],
  );
  expect(getMock).not.toHaveBeenCalled();
  expect(config.retry).toBe(false);
  expect(config.networkMode).toBe('always');
  expect(config.onError).toBe(authFailureMock);
});

test('a committed write with a lost response is confirmed by one matching GET and no replay', async () => {
  patchMock.mockRejectedValue(new Error('response lost'));
  getMock.mockResolvedValue(server(persisted));
  expect(await options().mutationFn(input)).toEqual(persisted);
  expect(patchMock).toHaveBeenCalledTimes(1);
  expect(getMock).toHaveBeenCalledTimes(1);
  expect(current()).toEqual(persisted);
});

test('a 409 requires explicit review even when the canonical values match', async () => {
  patchMock.mockResolvedValue({ response: { status: 409 } });
  getMock.mockResolvedValue(server(persisted));
  await expect(options().mutationFn(input)).rejects.toMatchObject({
    status: 409,
    needsReview: true,
    latest: persisted,
  });
  expect(current()).toEqual(persisted);
  expect(patchMock).toHaveBeenCalledTimes(1);
});

test.each([
  { ...persisted, revision: 2 },
  { ...persisted, actualWeightKg: '70' },
  { ...persisted, id: 'other' },
])('an uncertain write with different canonical values cannot confirm: %j', async (latest) => {
  patchMock.mockRejectedValue(new Error('response lost'));
  getMock.mockResolvedValue(server(latest));
  await expect(options().mutationFn(input)).rejects.toMatchObject({ needsReview: true });
  expect(patchMock).toHaveBeenCalledTimes(1);
  expect(getMock).toHaveBeenCalledTimes(1);
});

test('failed GET blocks resubmission until a read succeeds; refresh does not PATCH', async () => {
  patchMock.mockRejectedValue(new Error('response lost'));
  getMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(server(persisted));
  const config = options();
  await expect(config.mutationFn(input)).rejects.toMatchObject({
    needsReview: true,
    latest: undefined,
  });
  expect(current()).toEqual(initial);
  expect(await config.refreshSet('set-1')).toEqual(persisted);
  expect(patchMock).toHaveBeenCalledTimes(1);
});

test('a 429 returns a normal error with no recovery write or GET', async () => {
  patchMock.mockResolvedValue({ response: { status: 429 } });
  await expect(options().mutationFn(input)).rejects.toMatchObject({
    status: 429,
    needsReview: false,
  });
  expect(getMock).not.toHaveBeenCalled();
});

test('a malformed acknowledgement must be reconciled before success', async () => {
  patchMock.mockResolvedValue({ response: { status: 200 }, data: { ...persisted, id: 'other' } });
  getMock.mockRejectedValue(new Error('offline'));
  await expect(options().mutationFn(input)).rejects.toBeInstanceOf(WorkoutSetMutationError);
  expect(current()).toEqual(initial);
});

test('logout during PATCH prevents late cache publication or recovery', async () => {
  patchMock.mockImplementation(async () => {
    client.clear();
    client.setQueryData(key, { ...existing, athleteId: 'other-owner' });
    return { response: { status: 200 }, data: persisted };
  });
  await expect(options().mutationFn(input)).rejects.toMatchObject({ needsReview: true });
  expect(current()).toEqual(initial);
  expect(getMock).not.toHaveBeenCalled();
});

test('recovery rejects foreign owner data', async () => {
  patchMock.mockRejectedValue(new Error('response lost'));
  getMock.mockResolvedValue(server(persisted, { athleteId: 'other-owner' }));
  await expect(options().mutationFn(input)).rejects.toMatchObject({
    needsReview: true,
    latest: undefined,
  });
  expect(current()).toEqual(initial);
});

test('lost SKIPPED response requires the cleared actual fields and immediate successor revision', async () => {
  patchMock.mockRejectedValue(new Error('lost'));
  const skipped = { ...initial, revision: 1, status: 'SKIPPED' };
  getMock.mockResolvedValue({
    response: { status: 200 },
    data: { ...existing, exercises: [{ sets: [skipped] }] },
  });
  const config = options();
  const skip = { setId: 'set-1', body: { status: 'SKIPPED' as const, expectedRevision: 0 } };
  await expect(config.mutationFn(skip)).resolves.toEqual(skipped);
  expect(patchMock).toHaveBeenCalledTimes(1);
  expect(getMock).toHaveBeenCalledTimes(1);
});
