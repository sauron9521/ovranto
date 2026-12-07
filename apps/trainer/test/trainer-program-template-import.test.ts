import { describe, expect, it, vi } from 'vitest';
import {
  freeTemplateSlots,
  importWorkoutTemplate,
} from '../src/features/training-programs/lib/import-workout-template';
import {
  readImportFolders,
  readImportTemplates,
  readImportTemplate,
} from '../src/features/training-programs/lib/read-import-templates';
import { planDraftStructure } from '../src/features/training-programs/lib/draft-structural-plan';
import { parseTemplateSnapshot } from '../src/shared/lib/template-editor';
import type { DraftSchedule } from '../src/shared/lib/program-draft-schedule';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const id = uuid(1),
  exerciseId = uuid(2),
  trainerId = uuid(3),
  folderId = uuid(4),
  revision = 'a'.repeat(64);
const times = {
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  archivedAt: null,
};
const summary = { id, folderId, title: 'Strength', notes: 'Tempo', sortOrder: 0, ...times };
const set = {
  id: uuid(5),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: 'Pause',
};
const ex = {
  id: uuid(6),
  exerciseId,
  exerciseNameSnapshot: 'Old bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: 'Slow',
  sets: [set],
};
const template = { ...summary, exercises: [ex] };
const source = parseTemplateSnapshot({ revision, template })!;
const names = new Map([[exerciseId, 'Current bench']]);
const base: DraftSchedule = {
  id: uuid(7),
  programId: uuid(8),
  durationWeeks: 2,
  days: [
    { id: uuid(9), weekNumber: 1, dayNumber: 1, title: 'Existing', notes: null, exercises: [] },
  ],
};
const signal = new AbortController().signal;
const catalog = {
  id: exerciseId,
  name: 'Current bench',
  source: 'GLOBAL',
  isArchived: false,
  createdById: null,
};
const page = (data: unknown[], take: number) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
describe('Program template import', () => {
  it('stages a full independent day using current names and validated targets', () => {
    const original = structuredClone(source);
    const result = importWorkoutTemplate(base, base, source, 8, names);
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.day).toMatchObject({
      weekNumber: 2,
      dayNumber: 1,
      title: 'Strength',
      notes: 'Tempo',
      exercises: [
        {
          exerciseId,
          exerciseNameSnapshot: 'Current bench',
          notes: 'Slow',
          sets: [
            {
              setNumber: 1,
              plannedReps: 8,
              plannedWeightKg: 62.5,
              targetRpe: 8.5,
              restSeconds: 0,
              targetRir: 0,
              notes: 'Pause',
            },
          ],
        },
      ],
    });
    const copied = [
      result.day.id,
      result.day.exercises[0]!.id,
      result.day.exercises[0]!.sets[0]!.id,
    ];
    expect(new Set(copied).size).toBe(3);
    expect(copied.every((value) => ![id, ex.id, set.id].includes(value))).toBe(true);
    expect(result.schedule.days[0]).toEqual(base.days[0]);
    expect(planDraftStructure(base, result.schedule)).toMatchObject({
      kind: 'ready',
      changes: [{ kind: 'create-workout' }, { kind: 'create-exercise' }, { kind: 'create-set' }],
    });
    expect(source).toEqual(original);
  });
  it('rejects occupied and invalid slots, missing names, archived and incomplete sources', () => {
    expect(freeTemplateSlots(base)).toEqual(Array.from({ length: 13 }, (_, i) => i + 2));
    expect(importWorkoutTemplate(base, base, source, 1, names)).toEqual({ kind: 'occupied' });
    expect(importWorkoutTemplate(base, base, source, 15, names)).toEqual({ kind: 'invalid' });
    expect(importWorkoutTemplate(base, base, source, 2, new Map())).toEqual({ kind: 'invalid' });
    expect(
      importWorkoutTemplate(
        base,
        base,
        { ...source, summary: { ...source.summary, archivedAt: times.updatedAt } },
        2,
        names,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(
      importWorkoutTemplate(
        base,
        base,
        { ...source, draft: { ...source.draft, exercises: [] } },
        2,
        names,
      ),
    ).toEqual({ kind: 'invalid' });
  });
  it('rejects imports exceeding the command budget, including existing local changes', () => {
    const many = {
      ...source,
      draft: {
        ...source.draft,
        exercises: [
          {
            ...source.draft.exercises[0]!,
            sets: Array.from({ length: 49 }, () => source.draft.exercises[0]!.sets[0]!),
          },
        ],
      },
    };
    expect(importWorkoutTemplate(base, base, many, 2, names)).toEqual({ kind: 'limit' });
    const almost = {
      ...source,
      draft: {
        ...source.draft,
        exercises: [
          {
            ...source.draft.exercises[0]!,
            sets: Array.from({ length: 48 }, () => source.draft.exercises[0]!.sets[0]!),
          },
        ],
      },
    };
    expect(importWorkoutTemplate(base, base, almost, 2, names).kind).toBe('ready');
    const working = { ...base, days: [{ ...base.days[0]!, title: 'Changed' }] };
    expect(importWorkoutTemplate(base, working, almost, 2, names)).toEqual({ kind: 'limit' });
  });
});
describe('Read-only import library', () => {
  it('reads active owned folders and scoped pages using bounded no-store GETs', async () => {
    const folder = { id: folderId, name: 'Folder', sortOrder: 0, ...times };
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(page([folder], 100)))
      .mockResolvedValueOnce(Response.json(page([summary], 20)));
    expect(await readImportFolders(signal, send)).toEqual([folder]);
    expect(await readImportTemplates(folderId, 1, signal, send)).toMatchObject({ data: [summary] });
    expect(send.mock.calls[1]?.[0]).toBe(
      '/backend/v1/workout-templates?page=1&limit=20&status=active&folderId=' + folderId,
    );
    for (const call of send.mock.calls)
      expect(call[1]).toMatchObject({
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      });
  });
  it('rejects wrong folder and archived list data', async () => {
    for (const row of [
      { ...summary, folderId: null },
      { ...summary, archivedAt: times.updatedAt },
    ]) {
      await expect(
        readImportTemplates(folderId, 1, signal, async () => Response.json(page([row], 20))),
      ).rejects.toMatchObject({ kind: 'unavailable' });
    }
  });
  it('refreshes catalog names and reads each distinct exercise once', async () => {
    const repeated = {
      ...template,
      exercises: [ex, { ...ex, id: uuid(11), sortOrder: 1, sets: [{ ...set, id: uuid(12) }] }],
    };
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template: repeated }))
      .mockResolvedValueOnce(Response.json(catalog));
    expect(await readImportTemplate(id, folderId, trainerId, signal, send)).toMatchObject({
      names,
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each([
    { ...catalog, isArchived: true },
    { ...catalog, source: 'ATHLETE_CUSTOM', createdById: trainerId },
    { ...catalog, source: 'TRAINER_CUSTOM', createdById: uuid(14) },
    { ...catalog, id: uuid(14) },
  ])('rejects unavailable or out-of-scope catalog row %#', async (row) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template }))
      .mockResolvedValueOnce(Response.json(row));
    await expect(readImportTemplate(id, folderId, trainerId, signal, send)).rejects.toMatchObject({
      kind: 'invalid',
    });
  });
  it('accepts own trainer custom exercise and rejects access denial without retry', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template }))
      .mockResolvedValueOnce(
        Response.json({ ...catalog, source: 'TRAINER_CUSTOM', createdById: trainerId }),
      );
    expect(await readImportTemplate(id, folderId, trainerId, signal, send)).toMatchObject({
      names,
    });
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 403 }));
    await expect(readImportTemplate(id, folderId, trainerId, signal, denied)).rejects.toMatchObject(
      { kind: 'access' },
    );
    expect(denied).toHaveBeenCalledTimes(1);
  });
  it('rejects stale scope before any exercise lookup', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ revision, template: { ...template, folderId: null } }));
    await expect(readImportTemplate(id, folderId, trainerId, signal, send)).rejects.toMatchObject({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
