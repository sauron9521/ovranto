import { z } from 'zod';

import { adminAccountStatusReasonSchema } from '../policies/admin-account-audit-reason.policy.js';

/**
 * Internal command intent only; no HTTP mutation endpoint is enabled.
 * Credentials belong to the separate step-up proof, not this command.
 * A valid command does not authorize or execute an account transition.
 */
export const adminAccountStatusTargetSchema = z.uuid();

const commandFields = {
  targetId: adminAccountStatusTargetSchema,
  reasonCode: adminAccountStatusReasonSchema,
};

export const adminAccountStatusCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    ...commandFields,
    action: z.literal('SUSPEND'),
    expectedStatus: z.literal('ACTIVE'),
  }),
  z.strictObject({
    ...commandFields,
    action: z.literal('REACTIVATE'),
    expectedStatus: z.literal('SUSPENDED'),
  }),
]);

export type AdminAccountStatusCommand = z.infer<typeof adminAccountStatusCommandSchema>;
