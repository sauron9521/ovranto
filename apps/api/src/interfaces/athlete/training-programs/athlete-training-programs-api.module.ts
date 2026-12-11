import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AssignmentCompletionAuthorizationPolicy } from './policies/assignment-completion-authorization.policy.js';

import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { AthleteTrainingProgramAssignmentsController } from './controllers/athlete-training-program-assignments.controller.js';

@Module({
  imports: [TrainingProgramsModule, ApiAuthorizationModule],
  providers: [AssignmentCompletionAuthorizationPolicy],
  controllers: [AthleteTrainingProgramAssignmentsController],
})
export class AthleteTrainingProgramsApiModule {}
