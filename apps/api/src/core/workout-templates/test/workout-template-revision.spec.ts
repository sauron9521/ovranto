import { Prisma } from '#prisma/client';
import { workoutTemplateRevision } from '../policies/workout-template-revision.js';
import type { WorkoutTemplatePayload } from '../selects/workout-template.select.js';
describe('template revision', () => {
  const date = new Date('2026-12-06T10:00:00Z');
  const template = {
    id: 'template',
    folderId: null,
    title: 'Strength',
    notes: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: date,
    updatedAt: date,
    exercises: [
      {
        id: 'exercise',
        exerciseId: 'catalog',
        exerciseNameSnapshot: 'Bench',
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        notes: null,
        sets: [
          {
            id: 'set',
            setNumber: 1,
            setType: 'WORKING',
            plannedReps: 8,
            plannedWeightKg: new Prisma.Decimal('62.50'),
            plannedDurationSeconds: null,
            plannedDistanceMeters: null,
            restSeconds: 0,
            targetRpe: null,
            targetRir: 0,
            notes: null,
          },
        ],
      },
    ],
  } satisfies WorkoutTemplatePayload;
  it('is deterministic and includes same-millisecond nested edits', () => {
    const revision = workoutTemplateRevision(template);
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    expect(
      workoutTemplateRevision({
        ...template,
        exercises: template.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((set) => ({ ...set, plannedWeightKg: new Prisma.Decimal('62.5') })),
        })),
      }),
    ).toBe(revision);
    expect(
      workoutTemplateRevision({
        ...template,
        exercises: template.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets.map((set) => ({ ...set, plannedReps: 9 })),
        })),
      }),
    ).not.toBe(revision);
    expect(workoutTemplateRevision({ ...template, sortOrder: 1 })).not.toBe(revision);
  });
});
