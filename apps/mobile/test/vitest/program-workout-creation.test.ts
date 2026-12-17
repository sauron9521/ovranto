import { renderHook } from '@testing-library/react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';

import { useCreateWorkoutFromProgram } from '@/features/programs/model/program-assignments-query';
import { accountQueryKeys } from '@/shared/api/query-client';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  signOut: vi.fn(),
  getScopedApi: vi.fn(),
  capture: vi.fn(),
  queryClient: vi.fn(),
  account: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useMutation: mocks.capture,
  useQueryClient: mocks.queryClient,
}));
vi.mock('@/features/auth', () => ({
  useAuth: () => ({
    account: mocks.account(),
    capabilities: { athlete: true },
    getScopedApi: mocks.getScopedApi,
    signOut: mocks.signOut,
  }),
}));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async () => 'a'.repeat(64),
  randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
}));
vi.mock('@/features/programs/model/program-workout-attempt-storage', () => ({
  programWorkoutAttemptStorage: { read: mocks.read, write: mocks.write, remove: mocks.remove },
}));

const ownerId = '00000000-0000-4000-8000-000000000001';
const assignmentId = '00000000-0000-4000-8000-000000000002';
const programWorkoutId = '00000000-0000-4000-8000-000000000003';
const row = {
  id: '00000000-0000-4000-8000-000000000004',
  athleteId: ownerId,
  createdById: ownerId,
  programAssignmentId: assignmentId,
  programWorkoutId,
  status: 'PLANNED',
};
const records = new Map<string, string>();
let client: QueryClient;

function useCreate() {
  return useCreateWorkoutFromProgram(assignmentId);
}
async function mutation() {
  const hook = await renderHook(useCreate);
  const config = mocks.capture.mock.lastCall?.[0] as {
    mutationFn: (id: string) => Promise<unknown>;
    retry: boolean;
    networkMode: string;
  };
  return { ...config, hook };
}

beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://api.example.test');
  records.clear();
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
  client = new QueryClient();
  client.setQueryData(accountQueryKeys.me(ownerId), { id: ownerId });
  mocks.queryClient.mockReturnValue(client);
  mocks.account.mockReturnValue({ id: ownerId });
  mocks.capture.mockImplementation((options) => options);
  mocks.getScopedApi.mockImplementation((isCurrent: () => boolean) =>
    isCurrent() ? { POST: mocks.post } : null,
  );
  mocks.read.mockImplementation(async (key: string) => records.get(key) ?? null);
  mocks.write.mockImplementation(async (address: string, key: string) => {
    records.set(address, key);
  });
  mocks.remove.mockImplementation(async (address: string) => {
    records.delete(address);
  });
  mocks.post.mockResolvedValue({ response: { status: 201 }, data: row });
});
afterEach(() => {
  client.clear();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

it('recovers an ambiguous response across unmount and a new hook with exactly the same POST key', async () => {
  const first = await mutation();
  mocks.post.mockRejectedValueOnce(new Error('connection lost'));
  await expect(first.mutationFn(programWorkoutId)).rejects.toThrow('Повторіть цю саму дію');
  const [key] = records.values();
  expect(key).toMatch(/^mobile-/);
  expect(mocks.remove).not.toHaveBeenCalled();
  await first.hook.unmount();
  const retry = await mutation();
  await expect(retry.mutationFn(programWorkoutId)).resolves.toEqual(row);
  expect(mocks.post.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      '/v1/workouts/from-program',
      { body: { assignmentId, programWorkoutId }, headers: { 'Idempotency-Key': key } },
    ]),
  );
  expect(records.size).toBe(0);
  expect(retry.retry).toBe(false);
  expect(retry.networkMode).toBe('always');
  await retry.hook.unmount();
});

it.each([
  { ...row, athleteId: 'another-owner' },
  { ...row, createdById: 'another-owner' },
  { ...row, programAssignmentId: 'another-assignment' },
  { ...row, programWorkoutId: 'another-day' },
  { ...row, id: 'malformed' },
])('retains the key for a mismatched or malformed 201 response', async (data) => {
  mocks.post.mockResolvedValueOnce({ response: { status: 201 }, data });
  const attempt = await mutation();
  await expect(attempt.mutationFn(programWorkoutId)).rejects.toThrow();
  expect(records.size).toBe(1);
  expect(mocks.remove).not.toHaveBeenCalled();
  await attempt.hook.unmount();
});

it('does not POST if the verified account cache is cleared during storage reservation', async () => {
  mocks.write.mockImplementationOnce(async (address: string, key: string) => {
    records.set(address, key);
    client.clear();
  });
  const attempt = await mutation();
  await expect(attempt.mutationFn(programWorkoutId)).rejects.toThrow();
  expect(mocks.post).not.toHaveBeenCalled();
  expect(records.size).toBe(1);
  await attempt.hook.unmount();
});

it('does not acknowledge or invalidate another session on a late 201 or 401', async () => {
  const attempt = await mutation();
  mocks.post.mockImplementationOnce(async () => {
    client.clear();
    client.setQueryData(accountQueryKeys.me(ownerId), { id: ownerId });
    return { response: { status: 401 } };
  });
  await expect(attempt.mutationFn(programWorkoutId)).rejects.toThrow();
  expect(mocks.signOut).not.toHaveBeenCalled();
  expect(records.size).toBe(1);
  await attempt.hook.unmount();

  const next = await mutation();
  mocks.post.mockImplementationOnce(async () => {
    client.clear();
    return { response: { status: 201 }, data: row };
  });
  await expect(next.mutationFn(programWorkoutId)).rejects.toThrow();
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(records.size).toBe(1);
  await next.hook.unmount();
});

it('retains the attempt on an ordinary 401 and signs out the current session', async () => {
  mocks.post.mockResolvedValueOnce({ response: { status: 401 } });
  const attempt = await mutation();
  await expect(attempt.mutationFn(programWorkoutId)).rejects.toThrow('Сесію завершено');
  expect(mocks.signOut).toHaveBeenCalledOnce();
  expect(records.size).toBe(1);
  await attempt.hook.unmount();
});

it('does not reserve or send when offline', async () => {
  onlineManager.setOnline(false);
  const attempt = await mutation();
  await expect(attempt.mutationFn(programWorkoutId)).rejects.toThrow('Немає мережі');
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.post).not.toHaveBeenCalled();
  await attempt.hook.unmount();
});
