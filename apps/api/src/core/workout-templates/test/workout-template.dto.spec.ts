import {
  createWorkoutTemplateSchema,
  updateWorkoutTemplateSchema,
  archiveWorkoutTemplateSchema,
  moveWorkoutTemplateSchema,
  reorderWorkoutTemplatesSchema,
  workoutTemplateListSchema,
} from '../dto/workout-template.dto.js';
describe('workout template input', () => {
  const id = '123e4567-e89b-42d3-a456-000000000001';
  const content = {
    title: 'Strength',
    exercises: [
      {
        exerciseId: id,
        sets: [{ plannedReps: 8, plannedWeightKg: 62.5, restSeconds: 0, targetRir: 0 }],
      },
    ],
  };
  it('normalizes title and defaults without losing explicit zero', () => {
    const result = createWorkoutTemplateSchema.parse({ ...content, title: ' Strength ' });
    expect(result).toMatchObject({ ...content, folderId: null });
    expect(result.exercises[0]!.sets[0]).toMatchObject({
      setType: 'WORKING',
      restSeconds: 0,
      targetRir: 0,
    });
  });
  it('rejects client ownership, snapshots, row identity and actual performance', () => {
    for (const body of [
      { ...content, ownerId: id },
      { ...content, exercises: [{ ...content.exercises[0], exerciseNameSnapshot: 'Forged' }] },
      { ...content, exercises: [{ ...content.exercises[0], id }] },
      { ...content, exercises: [{ exerciseId: id, sets: [{ actualReps: 10 }] }] },
    ])
      expect(createWorkoutTemplateSchema.safeParse(body).success).toBe(false);
  });
  it('bounds prescription precision and nested lists', () => {
    for (const set of [
      { plannedReps: 0 },
      { plannedWeightKg: 1.234 },
      { targetRpe: 8.55 },
      { targetRir: 11 },
      { restSeconds: -1 },
      { notes: 'x'.repeat(5001) },
    ])
      expect(
        createWorkoutTemplateSchema.safeParse({
          ...content,
          exercises: [{ exerciseId: id, sets: [set] }],
        }).success,
      ).toBe(false);
    expect(
      createWorkoutTemplateSchema.safeParse({
        ...content,
        exercises: Array(41).fill(content.exercises[0]),
      }).success,
    ).toBe(false);
    expect(
      createWorkoutTemplateSchema.safeParse({
        ...content,
        exercises: [{ exerciseId: id, sets: Array(51).fill({}) }],
      }).success,
    ).toBe(false);
  });
  it('requires exact revision and bounded list inputs', () => {
    const expectedRevision = 'a'.repeat(64);
    expect(updateWorkoutTemplateSchema.safeParse({ ...content, expectedRevision }).success).toBe(
      true,
    );
    expect(updateWorkoutTemplateSchema.safeParse(content).success).toBe(false);
    expect(
      archiveWorkoutTemplateSchema.safeParse({ expectedRevision: 'A'.repeat(64) }).success,
    ).toBe(false);
    expect(moveWorkoutTemplateSchema.safeParse({ expectedRevision, folderId: null }).success).toBe(
      true,
    );
    expect(
      reorderWorkoutTemplatesSchema.safeParse({
        folderId: null,
        expectedIds: [],
        templateIds: Array(101).fill(id),
      }).success,
    ).toBe(false);
    expect(workoutTemplateListSchema.parse({})).toEqual({ page: 1, limit: 20, status: 'active' });
  });
});
