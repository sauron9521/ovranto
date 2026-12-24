import type { operations } from '@ovranto/api-client';
import { z } from 'zod';

type Status =
  operations['AccountDeletionRequestsController_findOwn_v1']['responses'][200]['content']['application/json'];
export type DeletionReceipt = NonNullable<Status['request']>;

const receipt = z.strictObject({
  id: z.uuid(),
  status: z.literal('REQUESTED'),
  requestedAt: z.iso.datetime(),
});

const status = z.strictObject({ request: receipt.nullable() });

export type DeletionStatus =
  | { kind: 'ready'; request: DeletionReceipt | null }
  | { kind: 'unauthenticated' | 'scopeChanged' | 'forbidden' | 'rateLimited' | 'unavailable' };

export function parseDeletionStatus(value: unknown, submitted: boolean): DeletionStatus {
  const parsed = status.safeParse(value);
  if (!parsed.success || (submitted && !parsed.data.request)) return { kind: 'unavailable' };
  return { kind: 'ready', request: parsed.data.request };
}
