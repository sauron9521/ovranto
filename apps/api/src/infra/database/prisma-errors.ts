import { Prisma } from '#prisma/client';

/**
 * Recognize only errors from the canonical generated client, never structural
 * lookalikes or message text. Keep the code opaque to this infrastructure
 * boundary; operation-specific translations and retries belong to callers.
 */
export function getPrismaKnownRequestErrorCode(error: unknown): string | undefined {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
}

export function hasPrismaErrorCode(error: unknown, ...codes: readonly string[]): boolean {
  const code = getPrismaKnownRequestErrorCode(error);
  return code !== undefined && codes.includes(code);
}
