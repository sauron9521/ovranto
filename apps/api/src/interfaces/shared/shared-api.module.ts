import { Module } from '@nestjs/common';

import { SharedAccountDeletionRequestsApiModule } from './account-deletion-requests/shared-account-deletion-requests-api.module.js';
import { SharedExercisesApiModule } from './exercises/shared-exercises-api.module.js';
import { SharedAuthenticationApiModule } from './authentication/shared-authentication-api.module.js';
import { SharedNotificationsApiModule } from './notifications/shared-notifications-api.module.js';
import { SharedTrainerAthleteRelationshipsApiModule } from './trainer-athlete-relationships/shared-trainer-athlete-relationships-api.module.js';
import { SharedTrainerOnboardingApiModule } from './trainer-onboarding/shared-trainer-onboarding-api.module.js';
import { SharedTrainingProgramsApiModule } from './training-programs/shared-training-programs-api.module.js';
import { SharedWorkoutTemplatesApiModule } from './workout-templates/shared-workout-templates-api.module.js';
import { SharedAccountsApiModule } from './accounts/shared-accounts-api.module.js';

@Module({
  imports: [
    SharedAccountsApiModule,
    SharedAuthenticationApiModule,
    SharedTrainerOnboardingApiModule,
    SharedNotificationsApiModule,
    SharedAccountDeletionRequestsApiModule,
    SharedTrainerAthleteRelationshipsApiModule,
    SharedExercisesApiModule,
    SharedTrainingProgramsApiModule,
    SharedWorkoutTemplatesApiModule,
  ],
})
export class SharedApiModule {}
