import { describe, expect, it, vi } from 'vitest';
import {
  emptyTemplate,
  parseTemplateSnapshot,
  templateContent,
} from '../src/shared/lib/template-editor';
import { fieldsForSet } from '../src/shared/lib/program-draft-set';
import { loadTrainerTemplateEditor } from '../src/shared/api/trainer-template-editor';
import { writeTemplateContent } from '../src/features/workout-templates/lib/write-template-content';

const id = '123e4567-e89b-42d3-a456-426614174000',
  folderId = '123e4567-e89b-42d3-a456-426614174001',
  exerciseId = '123e4567-e89b-42d3-a456-426614174002',
  exerciseRow = '123e4567-e89b-42d3-a456-426614174003',
  setId = '123e4567-e89b-42d3-a456-426614174004';
const revision = 'a'.repeat(64),
  nextRevision = 'b'.repeat(64);
const dates = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const prescription = {
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: null,
};
const row = {
  id: exerciseRow,
  exerciseId,
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: 'Tempo',
  sets: [{ id: setId, setNumber: 1, ...prescription }],
};
const template = {
  id,
  folderId,
  title: 'Strength',
  notes: null,
  sortOrder: 0,
  ...dates,
  exercises: [row],
};
const snapshot = parseTemplateSnapshot({ revision, template })!;
const origin = 'https://trainer-api.internal.test',
  cookie = '__Host-sid=opaque';
describe('Template editor projection', () => {
  it('projects ordered snapshots into editable fields without server-owned IDs in the body', () => {
    expect(snapshot.draft.exercises[0]?.sets[0]?.fields.plannedWeightKg).toBe('62.5');
    expect(templateContent(snapshot.draft)).toEqual({
      title: 'Strength',
      notes: null,
      exercises: [
        {
          exerciseId,
          notes: 'Tempo',
          sets: [{ ...prescription, plannedWeightKg: 62.5, targetRpe: 8.5 }],
        },
      ],
    });
  });
  it.each([
    { ...template, exercises: [{ ...row, sortOrder: 1 }] },
    { ...template, exercises: [{ ...row, sets: [{ ...row.sets[0]!, setNumber: 2 }] }] },
    { ...template, exercises: [{ ...row, sets: [{ ...row.sets[0]!, plannedWeightKg: 62.5 }] }] },
    { ...template, exercises: [{ ...row, sets: [{ ...row.sets[0]!, targetRpe: '8.55' }] }] },
    { ...template, exercises: [{ ...row, sets: [{ ...row.sets[0]!, id: exerciseRow }] }] },
    { ...template, exercises: [{ ...row, exerciseTypeSnapshot: 'UNKNOWN' }] },
    { ...template, exercises: [{ ...row, sets: [{ ...row.sets[0]!, notes: undefined }] }] },
  ])('fails closed for malformed prescription %#', (candidate) => {
    expect(parseTemplateSnapshot({ revision, template: candidate }, id)).toBeNull();
  });
  it('enforces bounded revision and resource identity', () => {
    expect(parseTemplateSnapshot({ revision: 'bad', template })).toBeNull();
    expect(parseTemplateSnapshot({ revision, template }, folderId)).toBeNull();
  });
  it('validates decimal commas, zeros, empty templates and total bounds', () => {
    expect(templateContent({ ...emptyTemplate(), title: ' Empty ' })).toEqual({
      title: 'Empty',
      notes: null,
      exercises: [],
    });
    const draft = structuredClone(snapshot.draft);
    draft.exercises[0]!.sets[0]!.fields.plannedWeightKg = '62,50';
    expect(templateContent(draft)?.exercises[0]?.sets[0]?.plannedWeightKg).toBe(62.5);
    draft.exercises[0]!.sets[0]!.fields.plannedReps = '0';
    expect(templateContent(draft)).toBeNull();
    const ex = {
      ...snapshot.draft.exercises[0]!,
      sets: Array.from({ length: 50 }, (_, i) => ({ key: String(i), fields: fieldsForSet() })),
    };
    expect(templateContent({ ...snapshot.draft, exercises: Array(4).fill(ex) })).not.toBeNull();
    expect(templateContent({ ...snapshot.draft, exercises: Array(5).fill(ex) })).toBeNull();
    expect(
      templateContent({ ...snapshot.draft, exercises: Array(41).fill({ ...ex, sets: [] }) }),
    ).toBeNull();
    expect(
      templateContent({
        ...snapshot.draft,
        exercises: [{ ...ex, sets: [...ex.sets, ex.sets[0]!] }],
      }),
    ).toBeNull();
  });
});
describe('Template editor server loader', () => {
  it('reads exact template and current account through versioned cookie transport', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: exerciseId }))
      .mockImplementationOnce(async () => Response.json({ revision, template }));
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send)).toEqual({
      kind: 'ready',
      trainerId: exerciseId,
      snapshot,
      folder: null,
    });
    expect(send.mock.calls.map((call) => new Request(call[0]).url)).toEqual([
      origin + '/v1/users/me',
      origin + '/v1/workout-templates/' + id,
    ]);
    for (const call of send.mock.calls) {
      const req = new Request(call[0]);
      expect(req.cache).toBe('no-store');
      expect(req.redirect).toBe('error');
      expect(req.headers.get('cookie')).toBe(cookie);
    }
  });
  it('uses the live capability account with no identity GET for existing and new templates', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ revision, template }));
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send, exerciseId)).toEqual({
      kind: 'ready',
      trainerId: exerciseId,
      snapshot,
      folder: null,
    });
    expect(send.mock.calls.map(([input]) => new Request(input).url)).toEqual([
      origin + '/v1/workout-templates/' + id,
    ]);
    expect(
      await loadTrainerTemplateEditor(cookie, { folderId: null }, origin, send, exerciseId),
    ).toEqual({
      kind: 'ready',
      trainerId: exerciseId,
      snapshot: null,
      folder: null,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send, 'invalid')).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 404, 429, 503])(
    'blocks resource reads on legacy identity response %s',
    async (status) => {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ message: 'Account unavailable' }, { status }));
      expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send)).toEqual({
        kind: status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : 'unavailable',
      });
      expect(send.mock.calls.map(([input]) => new Request(input).url)).toEqual([
        origin + '/v1/users/me',
      ]);
    },
  );

  it('reads legacy identity only on the exact missing-route error, before the template', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ message: 'Cannot GET /v1/users/me' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ id: exerciseId }))
      .mockResolvedValueOnce(Response.json({ revision, template }));
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send)).toMatchObject({
      kind: 'ready',
      trainerId: exerciseId,
    });
    expect(send.mock.calls.map(([input]) => new Request(input).url)).toEqual([
      origin + '/v1/users/me',
      origin + '/users/me',
      origin + '/v1/workout-templates/' + id,
    ]);
  });

  it('denies missing, foreign or archived destination before opening a new editor', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(null, { status: 404 }));
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send, exerciseId)).toEqual({
      kind: 'not_found',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await loadTrainerTemplateEditor(
        cookie,
        { folderId },
        origin,
        async () =>
          Response.json({
            id: folderId,
            name: 'Archive',
            sortOrder: 0,
            ...dates,
            archivedAt: dates.updatedAt,
          }),
        exerciseId,
      ),
    ).toEqual({ kind: 'not_found' });
    expect(await loadTrainerTemplateEditor('', { id }, origin, send)).toEqual({
      kind: 'unauthenticated',
    });
  });
  it('does not request content after account failure', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => new Response(null, { status: 403 }));
    expect(await loadTrainerTemplateEditor(cookie, { id }, origin, send)).toEqual({
      kind: 'forbidden',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Template content writer', () => {
  const draft = { ...snapshot.draft, title: 'Updated' };
  const saved = { revision: nextRevision, template: { ...template, title: draft.title } };
  it('creates the entire content with one POST', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 }));
    expect(await writeTemplateContent(draft, folderId, null, send)).toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ ...templateContent(draft), folderId }),
      }),
    );
  });
  it('updates using reviewed revision and compares canonical content rather than replaced child IDs', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        ...saved,
        template: {
          ...saved.template,
          exercises: [{ ...row, id: '123e4567-e89b-42d3-a456-426614174099' }],
        },
      }),
    );
    expect(await writeTemplateContent(draft, folderId, snapshot, send)).toMatchObject({
      kind: 'saved',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/workout-templates/' + id,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ ...templateContent(draft), expectedRevision: revision }),
      }),
    );
    expect(await writeTemplateContent(snapshot.draft, folderId, snapshot, send)).toEqual({
      kind: 'invalid',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rejects mismatched canonical confirmation, wrong revision and folder', async () => {
    for (const value of [
      { revision, template: saved.template },
      { ...saved, template: { ...saved.template, title: 'Different' } },
      { ...saved, template: { ...saved.template, folderId: null } },
    ]) {
      expect(
        await writeTemplateContent(draft, folderId, snapshot, async () => Response.json(value)),
      ).toEqual({ kind: 'uncertain' });
    }
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('never retries %i', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    expect(await writeTemplateContent(draft, folderId, snapshot, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('never retries lost response', async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('lost'));
    expect(await writeTemplateContent(draft, folderId, snapshot, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
