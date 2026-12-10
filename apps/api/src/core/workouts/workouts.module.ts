import { Module } from '@nestjs/common';

import { ExercisesModule } from '#core/exercises/exercises.module';
import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';
import { AccountsModule } from '#core/accounts/accounts.module';

import { WorkoutsRepository } from './repositories/workouts.repository.js';
import { WorkoutCreationRepository } from './repositories/workout-creation.repository.js';
import { WorkoutLifecycleRepository } from './repositories/workout-lifecycle.repository.js';
import { WorkoutSetsRepository } from './repositories/workout-sets.repository.js';
import { AdminWorkoutMetricsService } from './services/admin-workout-metrics.service.js';
import { WorkoutsService } from './services/workouts.service.js';

@Module({
  imports: [ExercisesModule, TrainerAthleteRelationshipsModule, AccountsModule],
  providers: [
    WorkoutCreationRepository,
    WorkoutLifecycleRepository,
    WorkoutSetsRepository,
    WorkoutsRepository,
    WorkoutsService,
    AdminWorkoutMetricsService,
  ],
  controllers: [],
  exports: [WorkoutsService, AdminWorkoutMetricsService],
})
export class WorkoutsModule {}
