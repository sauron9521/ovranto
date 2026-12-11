import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { BodyMeasurementOwnerAuthorizationPolicy } from './policies/body-measurement-owner-authorization.policy.js';
import { BodyMeasurementsModule } from '#core/body-measurements/body-measurements.module';
import { BodyMeasurementsController } from './controllers/body-measurements.controller.js';

@Module({
  imports: [BodyMeasurementsModule, ApiAuthorizationModule],
  providers: [BodyMeasurementOwnerAuthorizationPolicy],
  controllers: [BodyMeasurementsController],
})
export class AthleteBodyMeasurementsApiModule {}
