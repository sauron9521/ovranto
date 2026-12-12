import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ApplicantOwnerAuthorizationPolicy } from './policies/applicant-owner-authorization.policy.js';
import { TrainerOnboardingModule } from '#core/trainer-onboarding/trainer-onboarding.module';
import { TrainerApplicationsController } from './controllers/trainer-applications.controller.js';

@Module({
  imports: [TrainerOnboardingModule, ApiAuthorizationModule],
  providers: [ApplicantOwnerAuthorizationPolicy],
  controllers: [TrainerApplicationsController],
})
export class SharedTrainerOnboardingApiModule {}
