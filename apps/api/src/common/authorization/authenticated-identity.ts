import { z } from 'zod';

export type AuthenticatedOwnerIdentity = Readonly<{ id: string }>;
export type AuthenticatedActorIdentity = Readonly<{
  id: string;
  role: 'ATHLETE' | 'TRAINER' | 'ADMIN';
}>;

const ownerIdSchema = z.uuid();
const actorSchema = z.object({ id: ownerIdSchema, role: z.enum(['ATHLETE', 'TRAINER', 'ADMIN']) });

/** Projection only: callers must supply identity from an existing authenticated
 * provider. Neither helper authenticates a request or grants any permission. */
export function projectAuthenticatedOwner(id: unknown): AuthenticatedOwnerIdentity | null {
  const parsed = ownerIdSchema.safeParse(id);
  return parsed.success ? Object.freeze({ id: parsed.data }) : null;
}

export function projectAuthenticatedActor(value: unknown): AuthenticatedActorIdentity | null {
  const parsed = actorSchema.safeParse(value);
  return parsed.success ? Object.freeze(parsed.data) : null;
}
