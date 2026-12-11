import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { WorkoutAnalyticsAuthorizationPolicy } from './policies/workout-analytics-authorization.policy.js';
import { WorkoutAnalyticsModule } from '#core/workout-analytics/workout-analytics.module';
import { WorkoutAnalyticsController } from './controllers/workout-analytics.controller.js';

@Module({
  imports: [WorkoutAnalyticsModule, ApiAuthorizationModule],
  controllers: [WorkoutAnalyticsController],
  providers: [WorkoutAnalyticsAuthorizationPolicy],
})
export class AthleteWorkoutAnalyticsApiModule {}
