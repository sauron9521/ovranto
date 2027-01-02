import type { SessionRecord } from '@nestjs/authentication';

export type AdminCookieAssurance = 'legacy-password' | 'totp';

type AdminCookieEvidence = Readonly<{
  user: { id: string; role: string };
  session: SessionRecord;
  userId: string;
  sessionId: string;
  assurance: AdminCookieAssurance;
  mfa: SessionRecord['mfa'];
  flow: unknown;
  method: unknown;
  recoveryFence: unknown;
}>;

// Request-local server provenance; never serialized, never read from headers.
// Exact references bind evidence to the authentication result that the
// AuthenticationGuard eventually publishes on the same request.
const evidence = new WeakMap<object, AdminCookieEvidence>();

export function clearAdminCookieEvidence(request: object): void {
  evidence.delete(request);
}

/** Only the concrete Admin cookie provider may call this after validation. */
export function recordAdminCookieEvidence(
  request: object,
  user: { id: string; role: string },
  session: SessionRecord,
  assurance: AdminCookieAssurance,
): void {
  evidence.set(request, {
    user,
    session,
    userId: user.id,
    sessionId: session.id,
    assurance,
    mfa: session.mfa,
    flow: session.metadata?.adminMfaFlow,
    method: session.metadata?.adminMfaMethod,
    recoveryFence: session.metadata?.adminRecoveryFence,
  });
}

export function readAdminCookieEvidence(
  request: object,
  user: unknown,
  session: unknown,
): AdminCookieAssurance | null {
  const proof = evidence.get(request);
  if (
    !proof ||
    proof.user !== user ||
    proof.session !== session ||
    proof.user.id !== proof.userId ||
    proof.user.role !== 'ADMIN' ||
    !proof.sessionId ||
    proof.session.id !== proof.sessionId ||
    proof.session.userId !== proof.userId ||
    proof.session.metadata?.purpose !== 'admin' ||
    proof.session.mfa !== proof.mfa ||
    proof.session.metadata.adminMfaFlow !== proof.flow ||
    proof.session.metadata.adminMfaMethod !== proof.method ||
    proof.session.metadata.adminRecoveryFence !== proof.recoveryFence
  ) {
    return null;
  }
  // The provider already verified the canonical cookie/assurance policy.
  // Do not independently interpret assurance metadata here.
  return proof.assurance;
}

/** Exact server-validated TOTP session ID, only for an already authenticated request. */
export function readAdminTotpSessionId(
  request: object,
  user: unknown,
  session: unknown,
): string | null {
  return readAdminCookieEvidence(request, user, session) === 'totp'
    ? (evidence.get(request)?.sessionId ?? null)
    : null;
}
