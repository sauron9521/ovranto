import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import {
  assignedDays,
  planWorkout,
  AssignmentAccessError,
} from '../src/features/training-programs/api/assigned-workout.ts';

const source = { id: randomUUID(), athleteId: randomUUID(), versionId: randomUUID() };
const day = {
  id: randomUUID(),
  title: 'Upper body',
  dayNumber: 1,
  weekNumber: 1,
  versionId: source.versionId,
};
const detail = {
  ...source,
  status: 'ACTIVE',
  trainerAthlete: { status: 'ACTIVE', athleteId: source.athleteId },
  version: { id: source.versionId, status: 'PUBLISHED', workouts: [day] },
};
const workout = {
  id: randomUUID(),
  athleteId: source.athleteId,
  createdById: source.athleteId,
  programAssignmentId: source.id,
  programWorkoutId: day.id,
};

afterEach(() => vi.unstubAllGlobals());
function tab() {
  const storage = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (k) => storage.get(k),
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  });
  return storage;
}

test('returns ordered days without any private fields from the detailed response', () => {
  const later = { ...day, id: randomUUID(), weekNumber: 2 };
  expect(
    assignedDays(source, {
      ...detail,
      version: { ...detail.version, workouts: [later, { ...day, notes: 'private' }] },
    }),
  ).toEqual([day, later]);
});
test.each([
  { id: randomUUID() },
  { status: 'TERMINATED' },
  { athleteId: randomUUID() },
  { trainerAthlete: { ...detail.trainerAthlete, status: 'TERMINATED' } },
  { version: { ...detail.version, status: 'DRAFT' } },
  { version: { ...detail.version, workouts: undefined } },
  { version: { ...detail.version, workouts: [{ ...day, versionId: randomUUID() }] } },
])('rejects unavailable or unrelated assignment %#', (patch) => {
  expect(() => assignedDays(source, { ...detail, ...patch })).toThrow(AssignmentAccessError);
});
test('ambiguous response keeps the original per-day key until the confirmed explicit retry', async () => {
  const storage = tab();
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(Response.json(workout, { status: 201 }));
  expect(await planWorkout(source, day.id, send)).toEqual({ kind: 'uncertain' });
  expect(send).toHaveBeenCalledTimes(1);
  const [key] = storage.values();
  expect(key).toBeTruthy();
  expect(await planWorkout(source, day.id, send)).toEqual({ kind: 'saved', id: workout.id });
  expect(storage.size).toBe(0);
  for (const [url, request] of send.mock.calls) {
    expect(url).toBe('/backend/v1/workouts/from-program');
    expect(request.headers['Idempotency-Key']).toBe(key);
    expect(JSON.parse(request.body)).toEqual({ assignmentId: source.id, programWorkoutId: day.id });
  }
});
test.each(['athleteId', 'programAssignmentId', 'programWorkoutId', 'createdById'])(
  'rejects a creation response with mismatched %s',
  async (field) => {
    const storage = tab();
    expect(
      await planWorkout(source, day.id, async () =>
        Response.json({ ...workout, [field]: randomUUID() }, { status: 201 }),
      ),
    ).toEqual({ kind: 'uncertain' });
    expect(storage.size).toBe(1);
  },
);
test.each([
  [401, 'expired'],
  [404, 'unavailable'],
  [409, 'unavailable'],
  [429, 'limited'],
  [503, 'uncertain'],
])('never auto-retries status %i', async (status, kind) => {
  tab();
  const send = vi.fn(async () => new Response(null, { status }));
  expect(await planWorkout(source, day.id, send)).toEqual({ kind });
  expect(send).toHaveBeenCalledTimes(1);
});
test('does not send when tab storage is unavailable', async () => {
  vi.stubGlobal('sessionStorage', undefined);
  const send = vi.fn();
  expect(await planWorkout(source, day.id, send)).toEqual({ kind: 'storage' });
  expect(send).not.toHaveBeenCalled();
});
