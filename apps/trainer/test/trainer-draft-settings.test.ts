import { describe, expect, it, vi } from 'vitest';
import { parseDraftSettings, settingsFields } from '../src/shared/lib/program-draft-settings';
import { loadTrainerDraftSettings } from '../src/shared/api/trainer-draft-schedule';
import {
  validateDraftSettings,
  writeTrainerDraftSettings,
} from '../src/features/training-programs/lib/write-trainer-draft-settings';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-42661417400' + n;
const programId = uuid(1);
const versionId = uuid(2);
const version = {
  id: versionId,
  programId,
  status: 'DRAFT',
  title: 'Strength',
  description: 'Original',
  durationWeeks: 6,
  workouts: [
    {
      id: uuid(3),
      versionId,
      weekNumber: 3,
      dayNumber: 1,
      title: 'Day',
      notes: null,
      exercises: [],
    },
  ],
};
const initial = parseDraftSettings(version, programId, versionId)!;
const fields = settingsFields(initial);
const path = '/backend/v1/training-programs/' + programId + '/versions/' + versionId;

describe('Draft settings projection and validation', () => {
  it('projects the editable version and last scheduled week, rejecting invalid identity or metadata', () => {
    expect(initial).toEqual({
      id: versionId,
      programId,
      title: 'Strength',
      description: 'Original',
      durationWeeks: 6,
      lastWorkoutWeek: 3,
    });
    expect(parseDraftSettings({ ...version, id: uuid(4) }, programId, versionId)).toBeNull();
    expect(
      parseDraftSettings({ ...version, status: 'PUBLISHED' }, programId, versionId),
    ).toBeNull();
    expect(parseDraftSettings({ ...version, title: ' ' }, programId, versionId)).toBeNull();
    expect(
      parseDraftSettings({ ...version, description: undefined }, programId, versionId),
    ).toBeNull();
  });

  it('normalizes values, sends only changed fields and clears optional fields', () => {
    expect(validateDraftSettings({ ...fields, title: ' Strength ' }, initial).changes).toEqual({});
    expect(
      validateDraftSettings(
        { ...fields, title: ' New ', description: ' ', durationWeeks: '' },
        initial,
      ),
    ).toEqual({
      errors: {},
      durationConflict: false,
      changes: { title: 'New', description: null, durationWeeks: null },
    });
    expect(validateDraftSettings({ ...fields, title: 'New' }, initial).changes).toEqual({
      title: 'New',
    });
  });

  it.each(['0', '53', '1.5', '1e1', '-1'])('rejects invalid duration %s', (durationWeeks) => {
    expect(validateDraftSettings({ ...fields, durationWeeks }, initial).errors.durationWeeks).toBe(
      true,
    );
  });

  it('rejects a duration that would exclude an existing workout', () => {
    expect(validateDraftSettings({ ...fields, durationWeeks: '2' }, initial).durationConflict).toBe(
      true,
    );
    expect(validateDraftSettings({ ...fields, durationWeeks: '3' }, initial).durationConflict).toBe(
      false,
    );
  });

  it('loads the current draft with cookie-scoped v1 and rejects published versions', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(version))
      .mockResolvedValueOnce(Response.json({ ...version, status: 'PUBLISHED' }));
    const origin = 'https://trainer-api.internal.test';
    const cookie = '__Host-session=opaque';
    await expect(
      loadTrainerDraftSettings(cookie, programId, versionId, origin, send),
    ).resolves.toEqual({ kind: 'ready', value: initial });
    const request = new Request(send.mock.calls[0]![0]);
    expect(request.url).toBe(origin + path.replace('/backend', ''));
    expect(request.headers.get('cookie')).toBe(cookie);
    await expect(
      loadTrainerDraftSettings(cookie, programId, versionId, origin, send),
    ).resolves.toEqual({ kind: 'read_only' });
  });
});

describe('Draft settings writes', () => {
  it('sends one PATCH of changed fields and verifies canonical metadata', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ ...version, title: 'New', description: null, durationWeeks: null }),
      )
      .mockResolvedValueOnce(Response.json(version));
    const edited = { ...fields, title: 'New', description: '', durationWeeks: '' };
    await expect(writeTrainerDraftSettings(initial, edited, send)).resolves.toEqual({
      kind: 'saved',
    });
    expect(send).toHaveBeenNthCalledWith(
      1,
      path,
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'same-origin',
        body: JSON.stringify({ title: 'New', description: null, durationWeeks: null }),
      }),
    );
    await expect(writeTrainerDraftSettings(initial, edited, send)).resolves.toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not send no-op, malformed or too-short updates', async () => {
    const send = vi.fn<typeof fetch>();
    for (const edited of [fields, { ...fields, title: 'x' }, { ...fields, durationWeeks: '2' }])
      await expect(writeTrainerDraftSettings(initial, edited, send)).resolves.toEqual({
        kind: 'invalid',
      });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'unavailable'],
    [404, 'unavailable'],
    [409, 'conflict'],
    [422, 'invalid'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('classifies HTTP %s without retrying', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    await expect(
      writeTrainerDraftSettings(initial, { ...fields, title: 'New' }, send),
    ).resolves.toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('treats a lost response or mismatched draft as uncertain', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(Response.json({ ...version, id: uuid(4), title: 'New' }));
    for (let i = 0; i < 2; i++)
      await expect(
        writeTrainerDraftSettings(initial, { ...fields, title: 'New' }, send),
      ).resolves.toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
