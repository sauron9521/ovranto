import { Module } from '@nestjs/common';

import { AdminAuthenticationApiModule } from './authentication/admin-authentication-api.module.js';
import { AdminTrainerOnboardingApiModule } from './trainer-onboarding/admin-trainer-onboarding-api.module.js';
import { AdminAccountsApiModule } from './accounts/admin-accounts-api.module.js';

import { AdminExercisesApiModule } from './exercises/admin-exercises-api.module.js';
import { AdminNotificationsApiModule } from './notifications/admin-notifications-api.module.js';

@Module({
  imports: [
    AdminAccountsApiModule,
    AdminAuthenticationApiModule,
    AdminTrainerOnboardingApiModule,
    AdminNotificationsApiModule,
    AdminExercisesApiModule,
  ],
})
export class AdminApiModule {}
