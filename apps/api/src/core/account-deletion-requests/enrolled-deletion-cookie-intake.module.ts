import { Module } from '@nestjs/common';
import { DeletionCookieIntakeAuth } from '#core/authentication/public-api';
import { AuthenticationModule } from '#core/authentication/authentication.module';
import { EnrolledDeletionCookieIntake } from './services/enrolled-deletion-cookie-intake.js';
import { EnrolledDeletionIntake } from './services/enrolled-deletion-intake.js';

/** Opt-in composition for verification. No live API module imports this module. */
@Module({
  imports: [AuthenticationModule],
  providers: [
    EnrolledDeletionCookieIntake,
    {
      provide: EnrolledDeletionIntake,
      inject: [DeletionCookieIntakeAuth],
      useFactory: (auth: DeletionCookieIntakeAuth) => new EnrolledDeletionIntake(auth),
    },
  ],
  exports: [EnrolledDeletionCookieIntake],
})
export class EnrolledDeletionCookieIntakeModule {}
