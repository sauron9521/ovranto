# Account deletion requests module (#297)

**Source:** [`apps/api/src/core/account-deletion-requests/`](../../../apps/api/src/core/account-deletion-requests/)

**Implemented:** authenticated request intake and receipt retrieval. This module does not delete an account, revoke its sessions, erase data, or authorize production rollout. Review, execution, retention/legal decisions and verification remain separate S03 data-lifecycle work.

## HTTP contract

| Method | Path                                 | Purpose                                                       |
| ------ | ------------------------------------ | ------------------------------------------------------------- |
| GET    | `/users/me/account-deletion-request` | Read own request receipt or `{ "request": null }`             |
| POST   | `/users/me/account-deletion-request` | Submit a confirmed request; returns HTTP 200 with the receipt |

Both routes require existing cookie session or access-token authentication, use the authenticated account ID and are covered by private API no-store policy. GET uses the `read` limit (60/minute); POST uses `auth` (3/minute) and an additional account-scoped confirmation limit. Strict Zod validation requires `confirm: true`, a non-blank current `password`, and an optional six-digit `totpCode` (reserved for a future enrolled-account confirmation flow). Unknown fields are rejected.

The response is `{ request: { id, requestedAt, status: "REQUESTED" } }` after successful intake. The original receipt is preserved on a confirmed retry. Credentials and authenticator codes are not receipt fields or persisted in the request record. Consult the generated OpenAPI contract for exact shapes.

Both methods are also available at `/v1/users/me/account-deletion-request`. The
two URI forms share the same account quota and receipt.

## Ownership and transaction boundary

During the staged MFA rollout, intake is password-only and available only to active accounts without a confirmed factor (including unconfirmed enrollment). A confirmed factor blocks intake irrespective of the Admin keyring or the globally disabled MFA verifier. A supplied TOTP does not authorize an enrolled account. Admin cookies, including verified or recovery sessions, are not ordinary API credentials. Ordinary enrolled-account intake remains unavailable until an Auth-owned, realm-bound fresh-proof flow is implemented and reviewed under [#948](https://github.com/sauron9521/gym-platform/issues/948). The repository locks the account row and rechecks active status, password hash and the authentication invalidation timestamp inside the write transaction. After acquiring the same owner lock used by factor activation, it also rechecks the password-only eligibility filter in a separate read. Concurrent password changes or suspension fail closed when the verified account snapshot is no longer valid. An upsert keyed by the account ID preserves one receipt, including its original timestamp, across duplicate submissions. A successful receipt is evidence of intake only, not completion of deletion.

## Verification

- Module unit/controller tests: `apps/api/src/core/account-deletion-requests/test/`.
- Staged MFA regression: `apps/api/test/e2e/users/account-deletion-mfa.e2e-spec.ts` (real AppModule, no MFA override; HTTP IP guard disabled to isolate the account quota).
- Distributed confirmation quota: `apps/api/test/e2e/users/account-deletion-redis.e2e-spec.ts` (two real AppModule instances with PostgreSQL and shared Redis, enabled by `TEST_REDIS_URL`; the outer HTTP IP guard is disabled to isolate the account budget). Verifies three attempts across cookie/bearer authentication, cross-instance blocking, owner isolation and read availability.
- HTTP regressions: `apps/api/test/e2e/users/users.e2e-spec.ts`.
- Use the [API testing guide](../testing.md) and a disposable database for E2E.
- See [S03 privacy and data ownership](../../product-strategy/s03-privacy-data-ownership-v1.md) for the approved broader lifecycle, not an implementation claim.

## Proposed enrolled-account confirmation policy (#948)

**PROPOSED — owner and security review required.** The current password-only
intake restriction remains in force. This proposal does not enable ordinary
MFA issuance, change a route or authorize deletion execution.

### Decision requested

For ordinary accounts with a confirmed factor, require a fresh password
check and a fresh TOTP proof specifically for deletion-request intake.
An ordinary session alone is insufficient. A verified Admin session,
Admin challenge, recovery code or a client-provided assurance claim cannot
satisfy this requirement. Recovery and loss of the authenticator need a
separately reviewed account-recovery procedure. Do not silently fall back
to password-only confirmation.

| Account or proof state                                   | Proposed intake result                            |
| -------------------------------------------------------- | ------------------------------------------------- |
| Active, no confirmed factor                              | Preserve current password-only confirmation       |
| Active, confirmed factor, fresh ordinary proof           | Permit receipt creation after locked revalidation |
| Missing, invalid, expired, replayed or wrong-realm proof | Reject without creating or changing a receipt     |
| Recovery-only proof or unavailable verifier              | Reject; no password-only fallback                 |
| Suspended, deleted or credentials invalidated            | Reject even if proof was previously valid         |

### Ownership and transaction boundaries

Authentication owns verification, throttling, replay protection and proof
issuance. The intake module receives only a narrow server-verified result
bound to the current user, ordinary realm and deletion-intake purpose.
The proposed proof is short-lived (candidate maximum five minutes), single-use
and bound to the current credential invalidation fence. Its representation,
storage and transport require a separate security design review. Never
accept an unsigned client assertion or reuse an Admin cookie as proof.

Verify the password outside the database lock, then recheck the credential
snapshot, active status, deletion state and confirmed-factor state under the
existing owner lock. Coordinate factor verification and replay consumption
with the receipt transaction so concurrent submissions cannot reuse a proof.
If a transaction fails, no receipt may be created without a valid consumed
proof. Preserve durable failed-attempt accounting and generic public errors.
An ambiguous response must be reconciled through the existing receipt read.

Keep password, TOTP, recovery codes and proof material out of logs, URLs,
receipts and audit payloads. Retain existing per-account and HTTP limits,
private no-store responses and owner isolation. Intake remains idempotent
and never performs account deletion or session revocation.

### Acceptance before activation

- Verify the actual intended ordinary cookie and bearer compositions with
  PostgreSQL and shared rate-limit storage. A test-only enabled verifier
  alone cannot establish rollout readiness.
- Cover missing, invalid, expired, replayed and wrong-purpose/realm proofs,
  concurrent consumption, credential changes, suspension, factor activation
  and verifier or storage failure. Confirm no receipt on rejection.
- Verify Admin credentials cannot authorize ordinary intake, existing
  password-only accounts retain their behavior, and cross-owner receipt
  reads remain denied.
- Review client compatibility, recovery handling, audit minimization and
  rollout/rollback with the security owner. Keep enrolled intake disabled
  until the ordinary MFA lifecycle and this policy are separately approved.

This decision does not close #948 or approve Beta/production activation.

## Internal implementation candidate (#948)

`DeletionIntakeProofService` and `EnrolledDeletionIntake` are deliberately
unregistered. No controller, feature flag or production credential resolver
selects this code. Existing ordinary routes still deny enrolled intake.
The Auth public contract adds types only.

The private `bindDeletionCookie` adapter accepts a POST with one canonical
`__Host-sid` from the configured Athlete or Trainer origin. Missing or Admin
origins, an Authorization header, a simultaneous Admin cookie and duplicate
session cookies fail closed in this candidate. Review the impact on browsers
with both cookies before activation. Keep the existing CSRF and IP guards.

Auth derives the session key from the cookie and resolves the account from
PostgreSQL. It ignores caller-supplied identity headers. The resulting
principal is scoped to deletion intake and identifies the account for the
confirmation quota. This preliminary lookup grants no authority by itself.

For the Web candidate, Auth locks the exact session row by owner and
server-derived ID after locking the account. The row must still exist with
`mfa=verified` and exactly the following server-owned metadata.

```json
{ "purpose": "ordinary", "ordinaryMfaFlow": "challenge-v1", "ordinaryMfaMethod": "totp" }
```

Only the PostgreSQL test fixtures write this proposed marker. Missing,
legacy, mixed, Admin and recovery metadata are rejected. The reader never
touches activity. It caps the deadline at stored expiry, one day since last
activity and seven days since issuance. Revocation that wins the session
lock prevents intake. A later revocation waits for the receipt transaction.

Both paths share the existing account quota. Password verification precedes
the owner lock. The locked transaction checks the password hash, invalidation
timestamp and confirmed factor again. The Auth library claims the TOTP step
in the same transaction as the idempotent receipt upsert. A rejected code
commits failure accounting. Late expiry or a failed write rolls back the
claim and receipt together. The server checks the earlier of credential expiry
and five minutes from operation start, including after the write. TOTP time
windows remain enforced independently. No portable proof is issued or stored.

Run the candidate regression with the existing disposable PostgreSQL setup
in the [API testing guide](../testing.md).

```sh
pnpm --filter @ovranto/api test:e2e deletion-intake-proof.integration
```

The regression uses real password hashing, encrypted factors and PostgreSQL
with synthetic identities and persisted session rows. An isolated HTTP
test controller exercises the cookie adapter, fresh proof and receipt.
Separate real AppModule requests verify that both route versions still
reject marked sessions. Ordinary enrolled cookie issuance, bearer support,
full HTTP composition and security review remain open.

### HTTP composition rehearsal

The integration suite registers a test-only controller alongside `AppModule`
at a separate route. It uses the real global throttler and storage, the
bootstrap CSRF origin policy and the private no-store middleware. The test
checks an untrusted origin, validation failure, successful intake, replay,
the HTTP limit across URI versions, and private cache headers.

The rehearsal imports the opt-in `EnrolledDeletionCookieIntakeModule` and
resolves the Auth adapter and intake through Nest dependency injection.
The test controller uses synthetic marked sessions and a test keyring.
The module has no controller and is not imported by the live API. Ordinary
MFA issuance, bearer binding and security acceptance remain open under #948.

### Distributed cookie rehearsal

The Redis E2E suite also imports the opt-in cookie intake module into two
test applications. It verifies a shared account budget across URI versions,
owner isolation, replay rejection and rejection of Bearer or mixed credentials.
The outer IP guard is overridden to isolate the account budget. Synthetic
marked sessions are used; the live route and ordinary MFA issuance remain
unchanged. Run with `TEST_REDIS_URL` and a disposable test database.
