import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { ExercisesModule } from '#core/exercises/exercises.module';
import { AdminExercisesController } from './controllers/admin-exercises.controller.js';
import { AdminExerciseAuthorizationPolicy } from './policies/admin-exercise-authorization.policy.js';

@Module({
  imports: [ExercisesModule, AuthenticationModule, ApiAuthorizationModule],
  controllers: [AdminExercisesController],
  providers: [AdminOriginGuard, AdminSessionPurposeGuard, AdminExerciseAuthorizationPolicy],
})
export class AdminExercisesApiModule {}
