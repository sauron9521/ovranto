import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerDashboardAuthorizationPolicy } from './policies/trainer-dashboard-authorization.policy.js';
import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';
import { TrainerDashboardController } from './controllers/trainer-dashboard.controller.js';

@Module({
  imports: [TrainerAthleteRelationshipsModule, ApiAuthorizationModule],
  controllers: [TrainerDashboardController],
  providers: [TrainerDashboardAuthorizationPolicy],
})
export class TrainerTrainerAthleteRelationshipsApiModule {}
