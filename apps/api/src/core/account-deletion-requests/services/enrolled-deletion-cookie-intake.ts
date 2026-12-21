import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { DeletionCookieIntakeAuth } from '#core/authentication/public-api';
import { EnrolledDeletionIntake } from './enrolled-deletion-intake.js';

/** Private cookie composition. The Auth adapter verifies the principal before intake. */
@Injectable()
export class EnrolledDeletionCookieIntake {
  constructor(
    private readonly auth: DeletionCookieIntakeAuth,
    private readonly intake: EnrolledDeletionIntake,
  ) {}

  async submit(request: Pick<Request, 'method' | 'headers'>, input: unknown) {
    const actor = await this.auth.bind(request);
    if (!actor) throw new UnauthorizedException();
    return this.intake.submit(actor, input);
  }
}
