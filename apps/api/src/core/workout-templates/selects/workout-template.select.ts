import type { Prisma } from '#prisma/client';
export const workoutTemplateSummarySelect = {
  id: true,
  folderId: true,
  title: true,
  notes: true,
  sortOrder: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WorkoutTemplateSelect;
export const workoutTemplateSelect = {
  ...workoutTemplateSummarySelect,
  exercises: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      exerciseId: true,
      exerciseNameSnapshot: true,
      exerciseTypeSnapshot: true,
      sortOrder: true,
      notes: true,
      sets: {
        orderBy: [{ setNumber: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          setNumber: true,
          setType: true,
          plannedReps: true,
          plannedWeightKg: true,
          plannedDurationSeconds: true,
          plannedDistanceMeters: true,
          restSeconds: true,
          targetRpe: true,
          targetRir: true,
          notes: true,
        },
      },
    },
  },
} satisfies Prisma.WorkoutTemplateSelect;
export type WorkoutTemplatePayload = Prisma.WorkoutTemplateGetPayload<{
  select: typeof workoutTemplateSelect;
}>;
