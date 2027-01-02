# Admin account suspension — gated rollout plan (#293)

**Status: internal policy, persisted state, auth gates, atomic credential revocation and transactional account-status audit implemented.** No suspend/reactivate HTTP endpoint or write UI is enabled. Internal cross-account browser step-up composition is implemented; operational audit hardening, production command authorization and staging security gates remain outstanding.

## Current system and threat model

- `User.status` is now `AccountStatus` (`ACTIVE` by default or `SUSPENDED`);
  historical users migrate safely to `ACTIVE`. Soft deletion remains separate.
- Cookie sessions are stored in `sessions`; native credentials use JWT
  bearer access tokens, refresh-token families and refresh tokens.
- Session/JWT authentication validates a user through `findUserById`;
  the repository and credential-token stores now independently require
  persisted `ACTIVE` and non-deleted state on every read. Login, JWT,
  cookie sessions, refresh reads/mark-used and credential creation gates
  are denied for suspended accounts. Read-only Admin list/detail shows
  persisted status, including `SUSPENDED`.
- A status-only database write would **not** revoke existing sessions,
  refresh tokens or issued JWTs. The internal transition now revokes all
  three credential types in one transaction, but it is **not** HTTP
  accessible. The [transactional audit foundation](../admin/admin-account-status-audit.md) is implemented, but operational audit hardening and browser security gates remain.
- `SUPERADMIN_USER_IDS` is an operator bootstrap allowlist, not a database
  role table. The dormant command requires both the current legacy
  `ADMIN` role/allowlist and ACTIVE persisted membership with
  `admin.accounts.manage`; neither grants on its own. Never take a role
  from a client-supplied claim.

## Policy and internal command contract

`decideLockedAccountStatusTransition` and
`adminAccountStatusCommandSchema` are reusable prerequisites for a future
server-side mutation service. **Neither executes or exposes a mutation.**

- Explicit `admin.accounts.manage` authorization is checked before any
  transition _or no-op_; an ordinary `ADMIN` cannot use it.
- `SUSPEND` refuses the caller's own account, **every allowlisted operator
  UUID** and **every ACTIVE persisted SUPER_ADMIN**, not merely the last
  one. Both participant User rows are locked before membership reads.
  Pending/revoked rows are locked as well; contested membership fails closed.
  The conservative policy protects the status command without a racy count;
  the broader invariant for future membership grant/revoke and other account
  lifecycle operations remains #294 work.
- A same-target-status retry is an idempotent no-op. A different transition
  with a stale `expectedStatus` receives a conflict. This assumes the input
  is a freshly locked database snapshot, not stale browser state.
- The dormant internal command intent is strict: validated `targetId` UUID,
  `action: SUSPEND` paired with `expectedStatus: ACTIVE`, or
  `action: REACTIVATE` paired with `expectedStatus: SUSPENDED`. Both require
  `reasonCode` from the existing audit reason schema (`SECURITY`, `POLICY`,
  `USER_REQUEST`, `ERROR_CORRECTION`). Free text and unexpected fields are
  rejected. This replaces the unused free-text DTO, not an existing HTTP
  contract. Password/TOTP proof remains separate; actor identity must come
  from the trusted server session. A valid command is not authorization.
  The existing locked policy still governs actual state and idempotent retries.
  Never log raw request data.
- Account status is distinct from role, trainer approval, email verification
  and soft deletion. No new `SUPERADMIN` role is introduced here.

## Required implementation slices before suspend/reactivate can be enabled

1. **Completed in this slice: persisted state and authentication reads.**
   `AccountStatus` enum, default-`ACTIVE` migration, real operator read
   projections, cookie/JWT/credential/refresh gates, and direct PostgreSQL
   E2E verifying old cookie/JWT/refresh and fresh logins are denied. These
   checks prevent ordinary use while suspended, but are **not** a substitute
   for atomic revocation before enabling the future mutation command.
2. **Internal atomic command/revocation boundary implemented.** The
   PostgreSQL transaction locks both actor and target records, rechecks
   privileges and target state, and applies the policy. On suspension,
   it changes status and advances the JWT revocation fence; on both SUSPEND
   and REACTIVATE it deletes sessions, revokes refresh families and marks
   refresh tokens revoked atomically. Reactivation cannot resurrect old
   access tokens or leftover credentials from legacy suspended accounts. All session/refresh writes lock the same user row before
   inserting. Real PostgreSQL E2E exercises successful revocation, old JWT
   invalidation after reactivation, idempotency, conflicts, operator lockout,
   and credential-insert races. See the separate
   [atomic revocation guide](admin-atomic-account-revocation.md). No HTTP command exists yet.
3. **Audit foundation implemented; operational recovery pending.** The internal status transaction inserts one immutable account-status audit row with a coded reason, actor, target and before/after state. See [account-status audit](../admin/admin-account-status-audit.md). The existing `AdminAuditLogger` alone is not durable evidence. Database privileges, retention, backup/integrity checks and recovery from operator lockout still need review.
4. **Expose and test endpoints, then UI.** Only after the above gates,
   add tightly scoped suspend/reactivate HTTP handlers and Admin confirmation
   flows. Verify frontend authorization, invalidation of cached user data,
   no-store responses, real host-only cookies, HTTPS, CSRF and staging
   device/browser behavior. No state-changing links or GET mutations.

## Rollout acceptance and outstanding gates

- Pure policy denies unauthorized / self / any operator suspension, and
  distinguishes successful changes, idempotent no-ops and stale conflicts.
- Strict command schema rejects unknown keys, invalid IDs, mismatched action
  and expected status, free-text or unclassified reasons, actor overrides
  and embedded credentials.
- CI verifies unit/type/lint/architecture gates and real PostgreSQL tests.
  The internal transaction now revokes credentials permanently and advances
  the JWT fence, **but no state-changing route or enabled Admin UI action exists yet**.
  Internal browser cross-account password/TOTP admission and atomic command composition have PostgreSQL regression coverage. The status command now requires persisted manage authority and conservatively protects all active persisted Super Admins under row locks. Required next: operational audit hardening, global last-Super-Admin protection for future membership mutations, production command authorization, authorized HTTP contracts and staging browser security validation before enabling public administrative writes.

This PR **does not close #293**. Each remaining gate is a separate, small,
reviewed PR. The repository owner merges manually after CI is green.
