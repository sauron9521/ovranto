import { z } from 'zod';

export const templateShareIdSchema = z.string().uuid();
export const grantTemplateShareSchema = z.strictObject({
  templateId: z.string().uuid(),
  relationshipId: z.string().uuid(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
});
export const templateShareListSchema = z.strictObject({
  direction: z.enum(['issued', 'received']),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type GrantTemplateShareDto = z.infer<typeof grantTemplateShareSchema>;
export type TemplateShareListDto = z.infer<typeof templateShareListSchema>;
