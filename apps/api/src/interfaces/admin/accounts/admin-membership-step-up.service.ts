import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

import {
  adminMembershipMutationCommandSchema,
  type AdminMembershipMutationResult,
  type AdminMembershipMutationService,
} from '#core/accounts/public-api';
import {
  adminStepUpProofSchema,
  type PersistedAdminBrowserStepUpService,
} from '#core/authentication/public-api';

const requestSchema = z.strictObject({
  command: adminMembershipMutationCommandSchema,
  proof: adminStepUpProofSchema,
});

/**
 * Internal-only role mutation composition. Not registered in any production
 * module, public controller or route. Actor/session come exclusively from
 * the trusted Admin browser boundary; the caller cannot supply permission,
 * actor, transaction, operator configuration or an alternate target.
 */
export class PersistedAdminMembershipStepUpService {
  constructor(
    private readonly browser: Pick<PersistedAdminBrowserStepUpService, 'executeForTarget'>,
    private readonly memberships: Pick<AdminMembershipMutationService, 'mutateWithinTransaction'>,
  ) {}

  async execute(
    request: Pick<Request, 'headers' | 'method'>,
    input: unknown,
  ): Promise<AdminMembershipMutationResult | null> {
    // Validate and snapshot the whole command before the async cookie/password
    // admission. Zod returns parsed objects, not caller-owned mutable input.
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) return null;
    const { command, proof } = parsed.data;
    const targetId = command.intent.targetId;

    return this.browser.executeForTarget(
      request,
      ['admin.roles.assign'],
      targetId,
      proof,
      (tx, actor, lockedTargetId) => {
        if (lockedTargetId !== targetId) {
          throw new ForbiddenException('Administrative target mismatch');
        }
        // Keep proof, membership, session revocation and durable audit under
        // the same transaction. Any writer failure must roll back the proof.
        return this.memberships.mutateWithinTransaction(tx, actor.userId, lockedTargetId, command);
      },
    );
  }
}
