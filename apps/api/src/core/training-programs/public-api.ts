// Explicit adapter contract; do not export repositories or internal services.
export {
  addTrainingProgramExerciseSchema,
  type AddTrainingProgramExerciseDto,
} from './dto/add-training-program-exercise.dto.js';
export {
  cancelTrainingProgramAssignmentSchema,
  type CancelTrainingProgramAssignmentDto,
} from './dto/cancel-training-program-assignment.dto.js';
export {
  createTrainingProgramAssignmentSchema,
  type CreateTrainingProgramAssignmentDto,
} from './dto/create-training-program-assignment.dto.js';
export {
  createTrainingProgramSetSchema,
  type CreateTrainingProgramSetDto,
} from './dto/create-training-program-set.dto.js';
export {
  createTrainingProgramWorkoutSchema,
  type CreateTrainingProgramWorkoutDto,
} from './dto/create-training-program-workout.dto.js';
export {
  createTrainingProgramSchema,
  type CreateTrainingProgramDto,
} from './dto/create-training-program.dto.js';
export {
  duplicateTrainingProgramWorkoutSchema,
  type DuplicateTrainingProgramWorkoutDto,
} from './dto/duplicate-training-program-workout.dto.js';
export {
  queryPublishedTrainingProgramVersionsSchema,
  type QueryPublishedTrainingProgramVersionsDto,
} from './dto/query-published-training-program-versions.dto.js';
export {
  queryTrainingProgramAssignmentsSchema,
  type QueryTrainingProgramAssignmentsDto,
} from './dto/query-training-program-assignments.dto.js';
export {
  queryTrainingProgramsSchema,
  type QueryTrainingProgramsDto,
} from './dto/query-training-programs.dto.js';
export {
  reorderTrainingProgramExercisesSchema,
  type ReorderTrainingProgramExercisesDto,
} from './dto/reorder-training-program-exercises.dto.js';
export {
  reorderTrainingProgramSetsSchema,
  type ReorderTrainingProgramSetsDto,
} from './dto/reorder-training-program-sets.dto.js';
export {
  trainingProgramAssignmentIdSchema,
  trainingProgramExerciseIdSchema,
  trainingProgramIdSchema,
  trainingProgramSetIdSchema,
  trainingProgramVersionIdSchema,
  trainingProgramWorkoutIdSchema,
} from './dto/training-program.schemas.js';
export {
  type UpdateTrainingProgramDraftDto,
  updateTrainingProgramDraftSchema,
} from './dto/update-training-program-draft.dto.js';
export {
  type UpdateTrainingProgramExerciseDto,
  updateTrainingProgramExerciseSchema,
} from './dto/update-training-program-exercise.dto.js';
export {
  type UpdateTrainingProgramSetDto,
  updateTrainingProgramSetSchema,
} from './dto/update-training-program-set.dto.js';
export {
  type UpdateTrainingProgramWorkoutDto,
  updateTrainingProgramWorkoutSchema,
} from './dto/update-training-program-workout.dto.js';
export { TrainingProgramsService } from './services/training-programs.service.js';
export { type TrainingProgramActor } from './types/training-program.types.js';

export {
  saveTrainingProgramDraftSchema,
  type SaveTrainingProgramDraftDto,
} from './dto/save-training-program-draft.dto.js';

export {
  publishReviewedVersionSchema,
  type PublishReviewedVersionDto,
} from './dto/publish-reviewed-version.dto.js';
