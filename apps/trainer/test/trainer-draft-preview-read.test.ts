import { expect, it, vi } from 'vitest';
import { loadTrainerDraftPreview } from '../src/shared/api/trainer-draft-schedule';

const programId = '123e4567-e89b-42d3-a456-426614174001';
const id = '123e4567-e89b-42d3-a456-426614174002';
const raw = {
  id,
  programId,
  version: 1,
  status: 'DRAFT',
  title: 'Strength plan',
  description: null,
  durationWeeks: null,
  workouts: [],
};

it('reads once via owner-scoped API and does not retry denied reads', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(raw))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const origin = 'https://trainer-api.internal.test';
  const cookie = '__Host-session=opaque';
  expect((await loadTrainerDraftPreview(cookie, programId, id, origin, send)).kind).toBe('ready');
  const request = new Request(send.mock.calls[0]![0]);
  expect(request.url).toBe(origin + '/v1/training-programs/' + programId + '/versions/' + id);
  expect(request.method).toBe('GET');
  expect(request.headers.get('cookie')).toBe(cookie);
  expect(await loadTrainerDraftPreview(cookie, programId, id, origin, send)).toEqual({
    kind: 'forbidden',
  });
  expect(send).toHaveBeenCalledTimes(2);
});
