import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { SharedAssignmentReadAuthorizationPolicy } from './policies/shared-assignment-read-authorization.policy.js';

import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { SharedTrainingProgramAssignmentsController } from './controllers/shared-training-program-assignments.controller.js';

@Module({
  imports: [TrainingProgramsModule, ApiAuthorizationModule],
  providers: [SharedAssignmentReadAuthorizationPolicy],
  controllers: [SharedTrainingProgramAssignmentsController],
})
export class SharedTrainingProgramsApiModule {}
