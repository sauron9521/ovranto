import {
  arraySchema,
  integerSchema,
  nullable,
  objectSchema,
  stringSchema,
  uuidSchema,
} from '#infra/openapi/response-contracts';
const decimal = nullable({
  type: 'string',
  description: 'Exact decimal serialized as a JSON string',
});
const set = objectSchema({
  id: uuidSchema,
  setNumber: integerSchema,
  setType: { type: 'string', enum: ['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP'] },
  plannedReps: nullable(integerSchema),
  plannedWeightKg: decimal,
  plannedDurationSeconds: nullable(integerSchema),
  plannedDistanceMeters: decimal,
  restSeconds: nullable(integerSchema),
  targetRpe: decimal,
  targetRir: nullable(integerSchema),
  notes: nullable(stringSchema),
});
export const templateExerciseResponseSchema = objectSchema({
  id: uuidSchema,
  exerciseId: uuidSchema,
  exerciseNameSnapshot: stringSchema,
  exerciseTypeSnapshot: {
    type: 'string',
    enum: ['STRENGTH', 'CARDIO', 'MOBILITY', 'PLYOMETRIC', 'OTHER'],
  },
  sortOrder: integerSchema,
  notes: nullable(stringSchema),
  sets: arraySchema(set),
});
