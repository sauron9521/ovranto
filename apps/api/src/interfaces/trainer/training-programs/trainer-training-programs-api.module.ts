import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerProgramAuthorizationPolicy } from './policies/trainer-program-authorization.policy.js';

import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { TrainerTrainingProgramAssignmentsController } from './controllers/training-program-assignments.controller.js';

import { TrainingProgramSetsController } from './controllers/training-program-sets.controller.js';
import { TrainingProgramExercisesController } from './controllers/training-program-exercises.controller.js';
import { TrainingProgramWorkoutsController } from './controllers/training-program-workouts.controller.js';
import { TrainingProgramVersionsController } from './controllers/training-program-versions.controller.js';
import { TrainingProgramsController } from './controllers/training-programs.controller.js';

@Module({
  imports: [TrainingProgramsModule, ApiAuthorizationModule],
  providers: [TrainerProgramAuthorizationPolicy],
  controllers: [
    TrainerTrainingProgramAssignmentsController,
    TrainingProgramsController,
    TrainingProgramVersionsController,
    TrainingProgramWorkoutsController,
    TrainingProgramExercisesController,
    TrainingProgramSetsController,
  ],
})
export class TrainerTrainingProgramsApiModule {}
