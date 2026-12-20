import { ForbiddenException } from '@nestjs/common';
import type { DeletionIntakeProof, DeletionPrincipal } from '#core/authentication/public-api';
import { accountDeletionRequestSchema } from '../dto/account-deletion-request.dto.js';
import { recordDeletionReceipt } from '../repositories/account-deletion-requests.repository.js';

// Internal candidate only. Deliberately absent from the live module and controllers.
export class EnrolledDeletionIntake {
  constructor(
    private readonly proof: DeletionIntakeProof<Parameters<typeof recordDeletionReceipt>[0]>,
  ) {}

  async submit(actor: DeletionPrincipal, input: unknown) {
    const parsed = accountDeletionRequestSchema.safeParse(input);
    if (!parsed.success || !parsed.data.totpCode) {
      throw new ForbiddenException('Account confirmation failed');
    }

    const receipt = await this.proof.execute(
      actor,
      { password: parsed.data.password, totpCode: parsed.data.totpCode },
      recordDeletionReceipt,
    );
    if (!receipt) throw new ForbiddenException('Account confirmation failed');
    return { request: { ...receipt, status: 'REQUESTED' as const } };
  }
}
