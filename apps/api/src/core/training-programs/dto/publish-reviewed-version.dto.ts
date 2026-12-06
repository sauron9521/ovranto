import { z } from 'zod';

export const publishReviewedVersionSchema = z.strictObject({
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PublishReviewedVersionDto = z.infer<typeof publishReviewedVersionSchema>;
