import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TrainerOnboardingModule } from '#core/trainer-onboarding/trainer-onboarding.module';
import { TrainerReviewController } from './controllers/trainer-review.controller.js';

import { TrainerReviewAuthorizationPolicy } from './policies/trainer-review-authorization.policy.js';

@Module({
  imports: [TrainerOnboardingModule, ApiAuthorizationModule],
  controllers: [TrainerReviewController],
  providers: [TrainerReviewAuthorizationPolicy],
})
export class AdminTrainerOnboardingApiModule {}
