import { PasswordHasher } from '@nestjs/authentication';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { DistributedThrottlerStorage } from '#common/rate-limit/distributed-throttler.storage';
import { assertDeletionAttempt } from '#common/rate-limit/deletion-confirmation-quota';
import type { AccountDeletionRequestInput } from '../dto/account-deletion-request.dto.js';
import { AccountDeletionRequestsRepository } from '../repositories/account-deletion-requests.repository.js';

@Injectable()
export class AccountDeletionRequestsService {
  constructor(
    private readonly repository: AccountDeletionRequestsRepository,
    private readonly passwords: PasswordHasher,
    private readonly throttle: DistributedThrottlerStorage,
  ) {}

  async findOwn(userId: string) {
    const receipt = await this.repository.findOwn(userId);
    return { request: receipt && { ...receipt, status: 'REQUESTED' as const } };
  }

  async submit(userId: string, { password }: AccountDeletionRequestInput) {
    await assertDeletionAttempt(this.throttle, userId);

    const credentials = await this.repository.findConfirmationCredentials(userId);
    const passwordMatches = await this.passwords.verify(password, credentials?.passwordHash);
    if (!credentials || !passwordMatches) {
      throw new ForbiddenException('Account confirmation failed');
    }

    const receipt = await this.repository.submit(userId, credentials);
    if (!receipt) throw new ForbiddenException('Account confirmation failed');

    return { request: { ...receipt, status: 'REQUESTED' as const } };
  }
}
