/**
 * Public, pure Workouts authorization contract for dependent feature modules.
 *
 * Consumers must supply CURRENT persisted capabilities, not a JWT role.
 * Re-export the canonical policy without copying or weakening its behavior.
 * Calling the assertion does not perform DB reads on its own.
 */
export { assertWorkoutAthlete } from './policies/workout-access.policy.js';

export { WorkoutsService } from './services/workouts.service.js';
export { createWorkoutFromProgramSchema } from './dto/create-workout-from-program.dto.js';
export { createWorkoutSchema, type CreateWorkoutDto } from './dto/create-workout.dto.js';
export { queryWorkoutsSchema, type QueryWorkoutsDto } from './dto/query-workouts.dto.js';
export { updateWorkoutSchema, type UpdateWorkoutDto } from './dto/update-workout.dto.js';
export { updateWorkoutSetSchema, type UpdateWorkoutSetDto } from './dto/update-workout-set.dto.js';
export {
  workoutExportQuerySchema,
  workoutIdSchema,
  workoutSetIdSchema,
  type WorkoutExportQuery,
} from './dto/workout.schemas.js';
export type { CreateWorkoutFromProgramInput, WorkoutActor } from './types/workout.types.js';

export {
  createWorkoutFromTemplateSchema,
  type CreateWorkoutFromTemplateInput,
} from './dto/create-workout-from-template.dto.js';

export {
  createWorkoutFromSharedTemplateSchema,
  type CreateWorkoutFromSharedTemplateInput,
} from './dto/create-workout-from-shared-template.dto.js';

// Privileged aggregate read only; persistence stays private to Workouts.
export { AdminWorkoutMetricsService } from './services/admin-workout-metrics.service.js';
