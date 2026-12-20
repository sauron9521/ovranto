import { ThrottlerException } from '@nestjs/throttler';
import type { DistributedThrottlerStorage } from './distributed-throttler.storage.js';
import { RATE_LIMIT_POLICIES } from './rate-limit.policies.js';

// Both confirmation paths must charge the same account, across API versions and instances.
export async function assertDeletionAttempt(
  storage: Pick<DistributedThrottlerStorage, 'increment'>,
  userId: string,
) {
  const policy = RATE_LIMIT_POLICIES.auth;
  const attempt = await storage.increment(
    `account-deletion:${userId}`,
    policy.ttl,
    policy.limit,
    0,
    'account-deletion',
  );
  if (attempt.isBlocked) throw new ThrottlerException();
}
