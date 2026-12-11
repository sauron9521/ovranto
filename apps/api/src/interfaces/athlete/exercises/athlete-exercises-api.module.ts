import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ExerciseTrainerAccessAuthorizationPolicy } from './policies/exercise-trainer-access-authorization.policy.js';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { ExerciseTrainerAccessController } from './controllers/exercise-trainer-access.controller.js';

@Module({
  imports: [ExercisesModule, ApiAuthorizationModule],
  controllers: [ExerciseTrainerAccessController],
  providers: [ExerciseTrainerAccessAuthorizationPolicy],
})
export class AthleteExercisesApiModule {}
