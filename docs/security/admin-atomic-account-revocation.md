# Internal atomic account-status revocation — Issue #293

This slice adds an injectable **server-side transactional primitive**, not
HTTP routes, UI actions, or externally usable mutation permissions. The subsequent transactional audit foundation is implemented; operational hardening and security approval remain mandatory before exposing these operations.

## Transactional rules

The AdminAccountStatusService locks the persisted operator and target account
rows in stable UUID order, rechecks the current ADMIN role and trusted
allowlist, and invokes the existing transition policy with the locked target
snapshot. A missing/deleted target is 404; an unauthorized operator is
rejected before target lookup; stale transitions conflict; idempotent retries
require the same authorization. No application role or client status is
trusted without a fresh database read.

Both SUSPEND and REACTIVATE update the persisted status and authentication
revocation fence, delete all cookie sessions, mark refresh families revoked,
and mark refresh tokens revoked in **one PostgreSQL interactive transaction**.
A failure rolls back every write. In particular, a legacy/manual
SUSPENDED row cannot resurrect lingering credentials when reactivated.

Both session insertion and refresh-token insertion acquire a PostgreSQL
FOR UPDATE lock on the same users row **inside their insert transactions**.
Refresh-token inserts always acquire the user lock before a family row lock,
matching the status transition's ordering. Either credential issuance wins
first and is removed/revoked by SUSPEND, or SUSPEND wins and issuance fails.
This is tested on real PostgreSQL using concurrent requests.

## Cross-account step-up transaction prerequisite

The internal `PrismaMfaStore.withLockedOwnerAndTarget` acquires both user
row locks in the same stable ID order as the status service before invoking
a transaction-bound MFA callback. It requires a distinct target and an
active, non-deleted factor owner. The target lock has no status filter, so
a suspended account can be reactivated. The callback's MFA store remains
bound to the operator alone; target state and permission are not inferred
from lock acquisition. Missing target rows are handled by the subsequent
authorized command, not by this primitive.

The dormant persisted browser and step-up services now expose an internal
`executeForTarget` variant. The adapter must validate the entire command
and supply its fixed required permissions. The entry point rejects invalid
UUIDs, canonicalizes the target, resolves a verified Admin POST principal
with the existing trusted-origin and cookie boundary, and rejects self-targets.
Admission locks are released before password verification. The command
transaction then locks both participants in stable order, rechecks persisted
membership, the exact verified session and password hash, verifies fresh
TOTP, and rechecks authority before invoking the callback with the same
transaction and canonical target. A failed TOTP commits failure accounting;
a command failure or authority loss after a successful claim rolls back
that claim. Do not start a nested transaction or use another target ID.

This is internal composition only: no production provider or HTTP command
calls the new entry point. Commands that modify the operator session still
require a separately reviewed write-lock path.

### Transaction-bound status execution

The private Accounts provider now offers an internal
`transitionWithinTransaction(tx, actorId, command)` method. It validates the
strict command, refuses self-targeting and preserves the legacy allowlist,
locked operator role and transition policy. It shares the same status,
revocation and audit implementation as the standalone transaction. It
re-reads both users in stable order using `FOR UPDATE NOWAIT` so an unexpected
conflicting lock cannot cause a reverse-order wait. NOWAIT is not proof
of previously held locks: callers must already have acquired both user
locks before membership/session/factor locks. The caller must propagate
failures out of the enclosing transaction to roll back all writes.

No HTTP route uses this method. It does not verify MFA or persisted membership
authority itself. The PostgreSQL integration now composes the internal
browser cross-account step-up with this method: real password/TOTP proof,
both participant locks, suspension and reactivation, atomic credential
revocation/audit/claim rollback, replay denial and membership/session
revocation between admission and execution. The test callback is not a
production provider. The legacy operator allowlist is still enforced;
target persisted staff-membership/last-superadmin policy, command adapter
validation, security review, and HTTPS staging acceptance remain required
before any mutation is exposed.

## Stateless JWT fence

The nullable authInvalidatedAt column defaults to NULL, preserving current
tokens for existing users. After any transition, signed JWT iat must be
strictly later than the persisted fence. JWT iat is seconds-granular while
the fence has millisecond precision: an issued JWT in the same second is
deliberately denied. Newly authenticated users may need to issue a token
a second after reactivation. The field never leaves public API projections.

## Deliberate limitations

No account-status mutation HTTP controller is enabled. The primitive now writes a [durable audit record](../admin/admin-account-status-audit.md) in the same transaction, using a coded reason rather than free text. Audit retention, least-privilege database access and integrity/recovery checks remain required. Additional rollout gates: explicit rate limiting, CSRF,
security review, confirmation UX, staged device/browser auth checks, and
incident recovery for lost operator allowlists. The existing logger alone
is not sufficient durable audit evidence.

The exact test commands, acceptance criteria and risk notes remain in
[account status lifecycle](admin-account-status-lifecycle.md). Keep #293 open for remaining audit hardening, authorization HTTP endpoints and UI.
