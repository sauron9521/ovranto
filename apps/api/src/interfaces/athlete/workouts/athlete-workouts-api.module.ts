import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutReadAuthorizationPolicy } from './policies/workout-read-authorization.policy.js';

import { WorkoutsModule } from '#core/workouts/workouts.module';
import { WorkoutsController } from './controllers/workouts.controller.js';

@Module({
  imports: [WorkoutsModule, ApiAuthorizationModule],
  providers: [WorkoutReadAuthorizationPolicy],
  controllers: [WorkoutsController],
})
export class AthleteWorkoutsApiModule {}
