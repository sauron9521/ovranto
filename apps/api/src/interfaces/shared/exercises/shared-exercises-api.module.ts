import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ExerciseActorAuthorizationPolicy } from './policies/exercise-actor-authorization.policy.js';
import { Module } from '@nestjs/common';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { ExercisesController } from './controllers/exercises.controller.js';

@Module({
  imports: [ExercisesModule, ApiAuthorizationModule],
  providers: [ExerciseActorAuthorizationPolicy],
  controllers: [ExercisesController],
})
export class SharedExercisesApiModule {}
