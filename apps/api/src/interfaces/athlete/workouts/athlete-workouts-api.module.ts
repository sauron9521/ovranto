import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutEditAuthorizationPolicy } from './policies/workout-edit-authorization.policy.js';
import { WorkoutCreationAuthorizationPolicy } from './policies/workout-creation-authorization.policy.js';
import { WorkoutLifecycleAuthorizationPolicy } from './policies/workout-lifecycle-authorization.policy.js';
import { WorkoutReadAuthorizationPolicy } from './policies/workout-read-authorization.policy.js';

import { WorkoutsModule } from '#core/workouts/workouts.module';
import { WorkoutsController } from './controllers/workouts.controller.js';

@Module({
  imports: [WorkoutsModule, ApiAuthorizationModule],
  providers: [
    WorkoutReadAuthorizationPolicy,
    WorkoutLifecycleAuthorizationPolicy,
    WorkoutCreationAuthorizationPolicy,
    WorkoutEditAuthorizationPolicy,
  ],
  controllers: [WorkoutsController],
})
export class AthleteWorkoutsApiModule {}
