import type { Prisma } from '#prisma/client';

// Match the ordinary cookie ceilings in http-composition. Intake never slides them.
const idleMs = 24 * 60 * 60_000;
const absoluteMs = 7 * idleMs;

// Candidate provenance only. No live issuer creates this marker. JSONB equality
// deliberately excludes additional keys, including mixed recovery/Admin state.
const verifiedOrdinaryTotp = JSON.stringify({
  purpose: 'ordinary',
  ordinaryMfaFlow: 'challenge-v1',
  ordinaryMfaMethod: 'totp',
});

type SessionTimes = { issuedAt: Date; lastActiveAt: Date; expiresAt: Date };

/**
 * Only after locking the active, enrolled owner. The credential ID is the
 * server-derived session key. Hold the row against revocation through receipt
 * commit without touching activity or returning any session metadata.
 */
export async function lockDeletionSession(
  tx: Prisma.TransactionClient,
  userId: string,
  credentialId: string,
) {
  if (typeof credentialId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(credentialId)) return null;

  const [session] = await tx.$queryRaw<SessionTimes[]>`
    SELECT "created_at" AS "issuedAt", "last_active_at" AS "lastActiveAt",
           "expires_at" AS "expiresAt"
    FROM "sessions"
    WHERE "id" = ${credentialId} AND "user_id" = ${userId}
      AND "mfa" = 'verified' AND "metadata" = ${verifiedOrdinaryTotp}::jsonb
    FOR UPDATE
  `;
  if (!session) return null;

  const now = Date.now();
  const issued = session.issuedAt.getTime();
  const active = session.lastActiveAt.getTime();
  const deadline = Math.min(session.expiresAt.getTime(), issued + absoluteMs, active + idleMs);
  if (!(issued <= active && active <= now && now < deadline)) return null;
  return { issuedAt: session.issuedAt, expiresAt: new Date(deadline) };
}
