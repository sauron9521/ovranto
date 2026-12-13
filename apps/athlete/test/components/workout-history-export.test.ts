import { beforeEach, expect, it, vi } from 'vitest';
import { exportWorkoutHistory } from '@features/workouts/api/workout-history-export';

const { account, get } = vi.hoisted(() => ({ account: vi.fn(), get: vi.fn() }));
vi.mock('@shared/api/account-read', () => ({ readWebAccount: account }));
vi.mock('@shared/api/client', () => ({ webApi: { GET: get } }));

const owner = '00000000-0000-4000-8000-000000000001';
const ok = { response: { status: 200 }, data: { id: owner } };
const progress = vi.fn();
function start(signal = new AbortController().signal) {
  return exportWorkoutHistory(owner, 'json', signal, progress);
}
beforeEach(() => {
  vi.resetAllMocks();
  account.mockResolvedValue(ok);
  get.mockImplementation(
    async (
      _path,
      {
        params: {
          query: { page },
        },
      },
    ) => {
      const skip = (page - 1) * 20;
      return {
        response: { status: 200 },
        data: {
          data: Array.from({ length: Math.min(20, 21 - skip) }, (_, i) => ({
            id: '00000000-0000-4000-8000-' + String(100 - skip - i).padStart(12, '0'),
            athleteId: owner,
            status: 'COMPLETED',
            title: 'Workout',
            completedAt: null,
            exercises: [],
          })),
          meta: { skip, total: 21, totalPages: 2, take: 20 },
        },
      };
    },
  );
});

it('checks the cookie session after every page, including the final page', async () => {
  const file = await start();
  expect(JSON.parse(file.content).workouts).toHaveLength(21);
  expect(get).toHaveBeenCalledTimes(2);
  expect(account).toHaveBeenCalledTimes(2);
  expect(account.mock.invocationCallOrder[0]).toBeLessThan(get.mock.invocationCallOrder[1]);
  expect(account.mock.invocationCallOrder[1]).toBeLessThan(progress.mock.invocationCallOrder[1]);
});
it('discards all results if the account changes in another tab', async () => {
  account.mockResolvedValueOnce(ok).mockResolvedValueOnce({ ...ok, data: { id: 'other' } });
  await expect(start()).rejects.toMatchObject({ code: 'owner' });
  expect(progress.mock.calls).toEqual([[20, 21]]);
});
it.each([401, 403, 429, 500])('stops after a failed session check (%i)', async (status) => {
  account.mockResolvedValueOnce({ response: { status } });
  await expect(start()).rejects.toMatchObject({ code: status });
  expect(get).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
});
it('honors cancellation while the owner check is pending', async () => {
  const request = new AbortController();
  account.mockImplementationOnce(async (signal: AbortSignal) => {
    expect(signal).toBe(request.signal);
    request.abort();
    return ok;
  });
  await expect(start(request.signal)).rejects.toMatchObject({ code: 'changed' });
  expect(get).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
});
