# R4 — Administrative capability transition

- **Status:** Proposed implementation plan; owner decision required.
- **Review baseline:** 2026-12-03, merged main [`fd02f790`](https://github.com/sauron9521/ovranto/commit/fd02f7904ddd6b97c3125e773706903b5e856bdb) (#1292).
- **Scope:** #288 / #380, within the existing Accounts/Auth and Admin security work.

This is not a new identity system, role engine, or approval of schema
changes, production rollout, or any new permission. Preserve the accepted
direction of [ADR-005](../architecture/adr-005-product-ownership-trainer-migration.md),
the completed scopes of #289, #291, #309, #361 and #363, and the current
[Permission Matrix](permission-matrix.md). The original #291 acceptance
explicitly found no new RBAC table necessary for its bounded Athlete/Trainer
compatibility slice; it is not evidence of a persisted Admin membership.

## 1. Current evidence and target

| Dimension   | Current implementation                                                                                              | Accepted target / proposed implementation constraint                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Identity    | One User, Role ATHLETE/TRAINER/ADMIN, AccountStatus and auth fence                                                  | One User remains; no separate credentials, identity DB or service                                                                  |
| Athlete     | Current active non-deleted non-ADMIN User                                                                           | Independent Athlete access in ordinary session, only to own resources or explicitly authorized relationships                       |
| Trainer     | Active TrainerProfile, or legacy TRAINER without a profile; ADMIN excluded                                          | Active approval additive; revocation never removes ordinary Athlete ownership                                                      |
| Admin       | Current ADMIN role and independent admin-purpose cookie; console permission; elevated configured operator allowlist | Separate persisted administrative membership and explicit scoped permissions; ordinary sessions never authorize privileged actions |
| Super Admin | SUPERADMIN_USER_IDS, not persisted role                                                                             | Explicit privileged assignment with no implicit promotion, self-elevation or loss of last active Super Admin                       |
| Client      | Legacy role and /users/me/capabilities compatibility                                                                | Capability-aware app navigation; server remains authoritative                                                                      |

The target is that an identity with TrainerProfile and AdminMembership can
also use personal workouts as Athlete. Today deriveAccountCapabilities
returns athlete=false and trainer=false for ADMIN even with an active
TrainerProfile. Do not fix this by flipping the booleans or adding an
ADMIN exception to existing resource policies: this would not preserve
session isolation, legacy client compatibility or live SQL authorization.

### Current boundary inventory (not an exhaustive caller count)

| Boundary               | Source and migration concern                                                                                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts identity      | prisma/schemas/users.prisma and profiles.prisma; core/accounts/policies/account-capabilities.policy.ts; UsersRepository capability snapshots and locked directory reads                                                 |
| Admin RBAC             | common/rbac/admin-permissions.ts, operator-superadmin-allowlist; explicit console/read/manage permissions, no client authority                                                                                          |
| Admin authentication   | AdminSignInService, AdminSessionAuth, AdminSessionPurposeGuard, admin-mfa-session-reader, MFA challenge/enrollment/recovery/replacement services; preserve purpose, TOTP and expiry                                     |
| Privileged actions     | AdminUsersReadService and current operator row lock (#1292), AdminAccountStatusService, TrainerReviewService/Repository; carry persisted membership authorization through the same transaction                          |
| Ordinary domain        | Workouts, Exercises, Programs, Trainer–Athlete relationships; current User predicates, locked Accounts readers, relationship and ownership rules; review raw SQL and program snapshots, analytics and body measurements |
| Notifications          | Admin review recipients, admin inbox policy and mark-read lock; ordinary delivery excludes ADMIN today; must not leak Admin notifications to ordinary realm                                                             |
| Interfaces and clients | interfaces/admin, shared /users/me and /users/me/capabilities, API contract, Athlete Web/Mobile, Trainer Web, Admin Web; retain old session and role contract until migration gate                                      |

Do not assume a role search is complete authorization coverage: review
nested SQL/Prisma predicates, raw locks, session providers, caches, DTOs,
outbox and notifications independently. Preserve all R1–R3 denial regressions.

## 2. Proposed compatibility contract (requires owner approval)

Separate **identity eligibility**, **product capability**, **admin membership
and permission**, and **session audience/assurance**. A current active,
non-deleted account is required for any non-public operation. Admin
membership alone grants neither access to another person's athlete records
nor Trainer approval. Admin privileged operations require a live Admin
session, explicit permission and any required fresh step-up; possession
of an ordinary cookie or bearer token is insufficient. Admin session must
not become an ordinary Athlete credential. No UI flag, public registration
or profile update grants membership.

Proposed minimum persisted membership: a unique User reference, explicit
role assignment (Super Admin/Admin/Moderator per accepted staff roles,
permission mapping separately reviewed), active/revoked state, grant and
revocation actor/time, durable audit linkage. Exact Prisma names, cardinality
and permission catalogue must be reviewed before migration. Do not add a
generic policy engine, redundant User table or broad grant.

**Legacy account decision:** existing ADMIN accounts remain isolated and
retain their current effective permissions during the compatibility stage.
No automatic opening of their ordinary private Athlete/Trainer routes or
automatic Super Admin backfill merely from role=ADMIN. At cutover, proposed
ordinary Athlete eligibility follows the active User independently of
membership, with existing ownership and approved TrainerProfile rules;
a verified legacy mapping and owner-approved treatment of existing Admin
accounts are prerequisites. No change to default creation scope based on
legacy Role before contract compatibility review.

## 3. Sequential delivery plan

| Slice | Bounded scope                                                                                                       | Required evidence / dependency                                                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| R4a   | Approve membership lifecycle, explicit permission table, existing Admin account mapping, migration and cutover plan | Owner decision; #288/#380; align #294 role assignment                                                                                            |
| R4b   | Add schema/constraints and audited deterministic backfill; no runtime grants                                        | Expand-only migration, staging backup/restore, allowlist inventory verified by operator; unknown/missing mappings deny, no privilege widening    |
| R4c   | Central current membership reader and transaction-lock contract; shadow comparison to legacy                        | Role/status/profile/membership combinations, revocation and lock-order regressions; explicit revoked membership never falls back to legacy grant |
| R4d   | Migrate Admin auth, guards, MFA, directory, review and notifications to persisted permission authority              | #289 boundary retained, #290 step-up; ordinary cookie/bearer never grants Admin; old/invalid/revoked session negative tests                      |
| R4e   | Migrate resource predicates and ordinary client gates to independent eligibility; legacy DTO compatibility          | #288 resource ownership, R1–R3 concurrency tests, #361 regression suites across clients; no cross-realm data leakage                             |
| R4f   | Guarded assignment/revocation and last-Super-Admin protection with audit                                            | #294, #290, #295, #293; self-escalation denied, atomic role/revocation/audit, concurrent last-admin transitions safe                             |
| R4g   | Staging acceptance, explicit cutover and later contract cleanup                                                     | Exact CI, actual HTTPS staging realm checks, restore evidence, adjacent release compatibility; no automatic production or destructive rollback   |

Slices may be split further. R4b is not authorized by merging this plan.
No automatic legacy fallback after a membership is explicitly revoked.
Shadow reads collect mismatches without granting a union of old and new
permissions. A migration readiness fence must prevent old binaries from
restoring revoked privilege; no rollout of incompatible old writers.
Use existing release/DB migration policy: expand and contract, forward-only
database migrations, staged checks, stop failed rollout, controlled runtime
rollback only while both versions enforce equivalent security. After
privileged cutover, rollback must not restore the old allowlist authority;
restore only under the approved recovery procedure. No automatic DB down
migration.

## 4. Minimum acceptance matrix

| Principal / session                                        | Ordinary own Workout                                      | Trainer-owned program / active client                     | Privileged Admin directory / action                                       |
| ---------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Active Athlete, ordinary                                   | Allow own                                                 | Deny without T                                            | Deny                                                                      |
| Active approved Trainer, ordinary                          | Allow own                                                 | Allow within scope                                        | Deny                                                                      |
| Revoked Trainer, ordinary                                  | Allow own                                                 | Deny new Trainer actions; authorized cleanup/history only | Deny                                                                      |
| Active Athlete + Admin member, ordinary (target)           | Allow own                                                 | Deny without T                                            | Deny even with membership                                                 |
| Active Athlete + Trainer + Admin member, ordinary (target) | Allow own                                                 | Allow within scope                                        | Deny                                                                      |
| Same identity, valid Admin session                         | Not an ordinary product credential                        | Not a Trainer credential                                  | Allow only explicit scoped permissions, with fresh step-up where required |
| Revoked Admin membership                                   | Ordinary rights unaffected if otherwise eligible (target) | Current T only                                            | Deny, no fallback                                                         |
| Suspended/deleted identity or invalid/revoked session      | Deny private access                                       | Deny                                                      | Deny                                                                      |
| Any eligible actor with foreign private ID                 | Deny without explicit resource policy                     | Deny outside ownership/relationship                       | Deny absent an explicit audited Admin permission                          |

Test both positive and negative paths at actual API boundaries and real
PostgreSQL transaction boundaries. Cover grant/revoke under contention,
stale snapshots, missing/invalid membership, last Super Admin concurrency,
operator allowlist mismatch, no self-grant, cookie realm isolation, MFA
freshness, session revocation and unchanged historical workouts/cleanup.
Prove admin notification isolation and minimal directory projections. Use
Web/Trainer/Admin browser tests and Mobile ordinary bearer/refresh regression;
native device checks remain separately owned. Migration tests include
duplicate/conflicting legacy records, idempotent rerun and preservation of
existing audit data. CI is necessary but not sufficient for staging or Beta.

## 5. Review and disposition

Existing issue ownership: #288 permission matrix and resource-policy
acceptance; #380 architecture roadmap; #290 sensitive step-up; #294 role
assignment/revocation; #295 audit; #293 account status/revocation; #292
directory acceptance. No new epic or duplicate backlog; #289/#291/#361
completed scopes remain completed. #351/#352 are independent release gates.

At review, exact baseline [CI 47201981937](https://github.com/sauron9521/ovranto/actions/runs/47201981937)
and [Web / Integration E2E 47201982335](https://github.com/sauron9521/ovranto/actions/runs/47201982335)
were in progress, not certified successful. This proposal introduces no
runtime, schema, API, role, configuration or deployment change.

**Recommended disposition:** approve the staged R4a–R4g migration as the
next bounded identity work rather than grant Admin Athlete access directly
or declare #288 complete. The owner may explicitly defer the migration with
scope, risk and follow-up recorded in #288/#380/#294, preserving current
Admin isolation. A documentation merge alone is not that disposition.
R4 remains open; R5 must record the final approved scope and actual evidence.

## R4a–R4b.1 — owner-approved direction and storage expansion (2026-12-03)

The owner approved proceeding with the full staged R4 migration after
#1293. This first implementation slice introduces one AdminMembership per
User, roles SUPER_ADMIN/ADMIN/MODERATOR, lifecycle PENDING_REVIEW/ACTIVE/
REVOKED and origin LEGACY_ADMIN_INVENTORY/EXPLICIT_ASSIGNMENT. Explicit
grant/revoke evidence and non-self-grant are database constraints; referenced
identity rows are retained by restrictive FKs. The origin and timestamp of
inventory are not a historical grant or an invented human approval.
Durable mutation audit and authorization remain #294/#295 work; database
constraints alone are not permission enforcement.

The additive migration inventories non-deleted legacy ADMIN users
(including suspended accounts) as PENDING_REVIEW with role ADMIN and no
grant/revoke metadata. Deleted accounts are excluded. No legacy role or
session is rewritten, no Super Admin is inferred, no application code
consults membership for grants. Inventory is deterministic and conflict-safe;
Prisma tracks application once. Existing legacy privileges and ordinary
Admin exclusion remain exactly as before. A pending row must never be
interpreted as a grant by the future reader.

R4b.2 still requires an operator-reviewed environment-specific mapping of
SUPERADMIN_USER_IDS, reconciliation of legacy changes since the migration,
and the approved first-Super-Admin bootstrap procedure (including founder-only
case without fabricated or self-assigned grants). Do not read production
configuration or activate rows during this slice. Explicit role/permission
mapping, grant/revoke audit and last-Super-Admin concurrency precede any
cutover. Staging backup/restore and runtime compatibility evidence remain
release prerequisites; no production migration is authorized by this PR.

## R4b.2 — offline reconciliation and bootstrap review

Run the new read-only command only from an approved operator environment
with the correct host, TLS/connection policy and explicit database name:

```bash
pnpm --filter @ovranto/api admin:membership:reconcile
```

Supply DATABASE_URL, ADMIN_MEMBERSHIP_EXPECTED_DATABASE and the existing
SUPERADMIN_USER_IDS via the approved secret/config delivery mechanism.
The command does not load .env automatically, accept positional arguments,
start the API or write any data. It verifies current_database() inside a
read-only repeatable-read transaction, bounds the inventory to 1000
accounts and uses the existing strict allowlist parser. The report contains
account IDs, minimal lifecycle state, proposed role, blockers and SHA-256
snapshot fingerprint; do not send raw reports to shared logs, GitHub or
public channels. No email, credentials or raw configuration is printed.
Exit 0 means REVIEW_REQUIRED, not approved or ready for cutover; exit 2
means blocked/error. Both outcomes leave runtime privileges unchanged.

A proposed SUPER_ADMIN is only a current active non-deleted legacy ADMIN
explicitly configured as an operator. Pending inventory never grants rights.
Unknown, suspended, deleted or non-ADMIN configured operators, invalid or
missing configuration, missing inventory, noncanonical identity, revoked
membership, or mismatched active membership block review. Never recreate
or reactivate a revoked membership through reconciliation. The report
fingerprint changes when the relevant persisted state/config changes;
re-read under locks before any later application, and bind approval to
environment identity and exact reviewed fingerprint. The database-name
check does not replace verifying the host or environment.

### First Super Admin bootstrap gate (no apply implementation)

1. In the isolated target environment, verify backup/restore, configuration
   source and the existing operator's live legacy ADMIN identity. Resolve
   blockers through separately reviewed operations. Record the exact
   private report, environment identity and fingerprint in restricted
   change evidence. Do not expose account IDs or connection strings in PRs.
2. Owner explicitly approves which existing configured operators migrate,
   the exact mapping and a one-time bootstrap decision. No implicit
   promotion from User.role, automatic seed, startup write, or public API.
3. The existing lifecycle constraint forbids a self grant and requires a
   real grantor. For a founder-only installation this cannot be satisfied by
   fabricating another User or using the founder's ID as its own grantor.
   The next schema/command slice must represent the distinct one-time
   operator bootstrap origin and durable approval receipt (no fictitious
   user actor), narrowly constrained to the verified legacy authority.
   Normal grants retain the non-self-grant constraint. Define the exact
   evidence, audit and rollback policy before writing any activation.
4. The apply path must revalidate legacy eligibility/config, compare the
   reviewed fingerprint, lock the relevant User and membership rows in
   stable order, serialize first-bootstrap decisions, reject existing or
   revoked conflicting membership and write membership + immutable receipt
   atomically. An already-applied exact receipt is idempotent; a different
   receipt fails closed. No privilege union or legacy fallback after
   cutover. Live permissions remain unchanged until the later reader and
   audience migration gates.

This slice provides only the executable reconciliation report and bootstrap
procedure; no environment-specific review, first grant, receipt schema or
activation command has been executed or delivered. R4b.3 will implement
the bounded bootstrap evidence/transaction after reviewing the contract;
R4c–R4g and R5 remain open.

## R4b.3 — first-operator bootstrap primitive

The one-time receipt and atomic offline command are now implemented. Two
additive migrations expand the origin enum, then add a singleton immutable
receipt and constrain the exceptional OPERATOR_BOOTSTRAP origin to a
SUPER_ADMIN membership linked to its own receipt, with no fictitious
grantor. Existing ordinary grants still require a distinct real grantor.
The database owner can bypass triggers; restricted DB roles and backup
controls remain essential. No legacy runtime permission changes.

Use only during an approved maintenance window after the R4b.2 review,
verified backup/restore, trusted environment configuration and explicit
owner approval. The operator must verify the target host independently
of the database-name check. The approved external artifact must bind
environment, database, candidate ID, exact review fingerprint and decision.
Compute its SHA-256 digest and retain the artifact privately; the command
records the supplied digest, not a cryptographic signature or independent
proof of human approval. Do not fabricate approval or a second User.
Supply these variables via the restricted operator environment:

- DATABASE_URL, SUPERADMIN_USER_IDS, ADMIN_MEMBERSHIP_EXPECTED_DATABASE.
- ADMIN_MEMBERSHIP_ENVIRONMENT, ADMIN_MEMBERSHIP_BOOTSTRAP_USER_ID.
- ADMIN_MEMBERSHIP_REVIEW_FINGERPRINT, ADMIN_MEMBERSHIP_APPROVAL_DIGEST.
- ADMIN_MEMBERSHIP_CONFIRM=APPLY_FIRST_SUPER_ADMIN.

Run `pnpm --filter @ovranto/api admin:membership:bootstrap` deliberately.
No dotenv auto-load, arguments, startup hook or HTTP route. It locks the
User, membership and receipt tables in a fixed order using NOWAIT to
prevent concurrent writes and inventory phantoms; this is intentionally
maintenance-only, not a normal request lock strategy. It compares the
review fingerprint inside that transaction, requires a clean review and
a configured active legacy ADMIN with pending inventory, rejects any
existing active membership, and atomically writes only the first receipt
and membership. The same exact receipt may return already_applied only
while its candidate remains eligible and active; no repeat mutation or
reactivation. A different or consumed conflicting receipt is refused.
No automatic rollback or deletion of receipts; reconcile ambiguous
outcomes read-only. Other candidates remain pending for later audited
assignment. Before runtime cutover, review the remaining mapping and
existing role/session compatibility, step-up and last-admin safeguards.
This PR delivers code only; no actual approval artifact, live bootstrap,
staging acceptance or production execution is claimed.

## R4c — persisted staff membership reader and shadow comparison

Accounts owns a narrow ADMIN_MEMBERSHIP_READER contract. The normal read
uses a single current SQL snapshot of active, non-deleted User and ACTIVE
membership; it is independent of legacy User.role. Missing, pending,
revoked and suspended state returns null, never the old allowlist.
Transaction-scoped checks lock User first and membership second with FOR
SHARE, retaining both locks through the caller's transaction; resource-first
callers can use SKIP LOCKED and deny on contention. Future membership
writers must follow the same user-before-membership lock order. An absent
membership never authorizes anything, even if a concurrent insert occurs.

The diagnostic compareLegacyPermissions operation returns only the legacy-
only and membership-only registered permissions from a single snapshot.
For compatibility its provisional shadow map is ADMIN console-only,
SUPER_ADMIN the eight explicit existing registered permissions, and
MODERATOR none until scoped moderation permission review. A future
registry entry does not automatically widen the persisted shadow map.
The comparison is not a permission grant or fallback; it is not wired
to requests, startup, telemetry or application authorization. Auth
session audience and assurance, explicit permission gates, transactional
enforcement and approved cutover remain R4d–R4g work. No live role changes
or permission decisions in this slice. No new schema.

## R4d.1 — Admin authentication shadow wiring

Authentication owns a private AdminMembershipShadowService.
Its narrow Accounts reader dependency is allowed only from that service by
the architecture ratchet; other Auth callers retain UsersAuthFacade.
With ADMIN_MEMBERSHIP_SHADOW_MODE=off (default) no comparison query runs.
The explicit compare mode calls the existing diagnostic comparison only
after fresh credential verification at Admin sign-in (including a valid
non-Admin identity) and after a valid Admin-purpose session/fresh user
read; malformed, recovery, pending or ordinary-realm sessions never
reach that observation. The existing legacy role gates, cookie issuance,
purpose, assurance, revocation and MFA checks remain unchanged.

The observer awaits at most one comparison at a time per API process,
skips concurrent observations without a queue, and returns no permission
decision. Logs contain a fixed event, boundary and two numeric mismatch
counts; reader errors produce a fixed unavailable event without details.
No user IDs, tokens, email, permission names or raw configuration.
Compare mode is opt-in for controlled staging evidence, not a complete
audit or readiness certificate; sampling by concurrent admission is
incomplete and the admitted request incurs one database comparison.
An unavailable observer never changes the existing authority.
Do not enable by default or introduce an enforce flag in this slice.

R4d.2 must finish the explicit persisted permission policy, migrate
Admin session/guard/MFA boundaries and transaction checks coherently,
and verify that a revoked membership cannot fall back to legacy at
cutover. Directory, trainer review, notifications, role assignment,
ordinary resource compatibility and staged operational acceptance remain
separate gates. No runtime permission change or live environment
configuration in this PR.

## R4d.2a — canonical persisted permission policy

The provisional shadow matrix is now a single explicit persisted staff
permission policy in common/rbac/admin-permissions.ts. SUPER_ADMIN receives
the eight existing enumerated permissions, ADMIN console-read only,
MODERATOR none pending a separately approved moderation scope. New or
unknown permissions, unknown staff roles, absent membership, and empty or
malformed requirements deny. All requirements are cumulative. The shadow
comparison uses precisely this policy; the legacy function is unchanged.
The narrow Accounts reader exposes current permission checks and the
caller-owned locked variant, validates and copies requirements before IO,
and never falls back to legacy role or SUPERADMIN_USER_IDS. Storage failure
propagates (no successful permission decision); callers must not catch and
grant. A regular read observes a current committed snapshot; use the locked
variant through protected reads/writes when revocation must serialize.

These are staff-facet primitives, not authentication or permission to enter
the Admin realm. Never call them with a role supplied by an HTTP client,
JWT claim, cached session or ordinary product authorization. The reader
must derive the membership from storage and future Admin routes must still
verify purpose, principal/session identity, expiry, origin and assurance.
No existing guard or endpoint is switched, no membership activated, no
new configuration or schema, and no permission scope approved by merging
this PR. Next R4d.2b: define the dedicated Admin session authorization
boundary and migration fence; then migrate MFA, guards and resource
transactions behind the complete compatibility gate before cutover.

## R4d.2b — persisted Admin session authority and migration fence

Add a database-generated opaque sessionEpoch to each membership. A
PostgreSQL BEFORE INSERT/UPDATE trigger replaces the epoch on every
membership write, including raw SQL, no-op updates and replacement rows.
This deliberately invalidates persisted Admin sessions conservatively;
do not perform periodic membership touches. No legacy session or grant
is rewritten. The trigger is not protection from a privileged DB owner
who can disable it; restoring old snapshots requires the existing
credential invalidation/recovery runbook and new proof before service.

Reserve purpose=admin with adminMfaFlow=membership-v2, verified TOTP,
adminMfaMethod=totp and the exact adminMembershipEpoch from current
locked storage. Keep the same purpose so the adjacent ordinary provider
rejects a renamed Admin cookie. The distinct flow is not accepted by
the legacy challenge-v1 reader or legacy password-only cookie reader.
Password-only, pending, recovery, unknown flow, wrong owner, stale
epoch, expired and authInvalidatedAt-fenced records deny in the new
boundary. A membership alone, role claim or metadata alone is never
sufficient. Moderator has no effective permissions.

The private PersistedAdminSessionAuthorityService checks the current
owner and membership under shared locks, then the exact stored session
under a shared lock, with current confirmed MFA factor and cumulative
permissions. Caller-owned transaction keeps all three locks for the
protected operation; optional SKIP LOCKED denies contention. Future
issuers and MFA writers must maintain owner -> membership -> session
lock order. This is an authorization primitive for a server-derived
principal from the dedicated cookie provider, not a cookie parser,
origin guard, MFA keyring/step-up verifier or HTTP handler. It performs
no touch or rotation. No public export, existing request wiring, or
runtime issuance of the new format. Legacy authority unchanged.

Next: migrate Admin MFA challenge/enrollment/recovery/rotation and
cookie/guard integration coherently, preserving trusted origin, keyring,
auth invalidation and proof fences. The cutover must require fresh
proof and reject all legacy Admin sessions (including in-flight old
issuance), stop/drain incompatible binaries, and prohibit rollback
to legacy authorization after membership revocation. No per-instance
fallback or mixed authority rollout. Existing legacy sessions continue
to work only while legacy authority is deliberately active. Staging
and actual owner-approved cutover remain R4g; this PR is expand-only
and does not grant or activate any staff account.

## R4d.2c.1 — pending-session metadata and exact scope

Reserve the membership-v2 pending provenance: purpose=admin,
adminMfaFlow=membership-v2, current adminMembershipEpoch, mfa=pending
and no method or recovery fence. The verified TOTP metadata contract
extends the same base with adminMfaMethod=totp. The pure pending
classifier and exact Prisma scope require the current epoch; the latter
also requires the exact session and owner and does not select legacy or
verified sessions. The scope is only a data filter, not proof of current
membership, expiry, factor confirmation, password or TOTP. Callers must
still check all these properties under the established lock order.

This slice adds only the data contract, filters, documentation and
regression tests. It does not issue, rotate, accept or persist any new
session in runtime; no changes to current cookie, MFA, authorization or
database schema. Issuance/rotation and real proof/concurrency acceptance
are separate R4d.2c.2 and R4d.2c.3 work. Recovery remains isolated.

### R4d.2c.1 — PostgreSQL scope regression evidence

The exact pending selector is exercised against real PostgreSQL JSONB
records for matching and mismatched owner, session, purpose, flow,
epoch and MFA state. A membership update rotates the epoch; an old
pending row no longer matches the current epoch. The query is not
authorization: a selected record may still contain malformed method
or recovery metadata, which the separate classifier must reject.
These synthetic data fixtures do not establish real password/TOTP
proof or session issuance. No production code or configuration change.

## R4e.1 — ordinary product compatibility inventory

See [R4e ordinary product compatibility inventory](ordinary-product-compatibility.md)
for the reviewed baseline, direct legacy dependencies across domain and
client boundaries, pending DTO/mapping decision and proposed acceptance
sequence. This is independent of the incomplete R4d.2c.2 issuance work;
no current permission, route, schema or client behavior changes.

## R4d.2c.2a — pending challenge eligibility before proof

The membership-v2 pending proof policy now requires the exact cookie-derived
session and owner, current console-eligible membership and matching epoch,
pending-only provenance, a finite and ordered lifetime, and a creation time
strictly after the account credential fence. The five-minute pending deadline
is shared with the legacy challenge writer; touches cannot extend it. This
policy checks eligibility for attempting proof, never grants Admin access.
The caller must still verify the current confirmed factor and fresh TOTP
under owner -> membership -> session locks, and atomically rotate after proof.
No live issuance, rotation, recovery, HTTP integration or authority switch
is introduced. Unit regressions cover the deadline boundary, stale epochs,
wrong owners/sessions, revoked authority, malformed provenance and fences.
Real password/TOTP and transaction acceptance remain open.

## R4d.2c.2b — transaction-bound challenge persistence

The internal challenge persistence adapter writes canonical membership-v2
pending records with a capped five-minute lifetime. After successful TOTP
proof, a caller-owned transaction can lock and consume the exact pending
row and insert a distinct verified record with the same original creation
time and capped Admin absolute lifetime. Current membership authority must
be supplied under the established owner -> membership locks; the adapter
locks the exact pending session and checks the eligibility policy again.
Inherited metadata is discarded. Missing, expired, fenced, stale or
malformed pending rows cannot rotate. Failed consumption or insertion
must abort the whole transaction, including proof accounting.

This is a private persistence primitive only. It does not generate tokens,
verify passwords or TOTP, register a global SessionStore, change existing
issuance or expose an HTTP endpoint. The next proof orchestration slice
must bind the adapter to verified credentials, current factor/keyring,
throttling, fresh TOTP replay protection and transaction rollback. It must
return the canonical capped record for cookie lifetime. Unit tests cover
persistence boundaries; real PostgreSQL contention and proof/rotation
acceptance remain open. No membership activation or authority cutover.

## R4d.2c.3a — internal password and TOTP proof orchestration

The dormant membership-v2 challenge service reuses the password hasher,
confirmed factor store, encrypted keyring, existing account throttling
namespaces and TOTP verifier. Fresh password proof is followed by locked
membership and credential-snapshot checks before pending issuance. An
opaque random token is returned internally; only its SHA-256 base64url
digest is persisted, matching the existing session ID contract.

Completion resolves the exact pending token, locks owner, membership and
session in that order, checks current eligibility, and verifies TOTP using
the transaction-bound factor store. Failed proof accounting commits without
a session grant. Successful replay-step claim, pending consumption, new
session and existing MFA success audit must commit atomically; expiry or
rotation failure throws to roll back. No recovery-code completion.

The service is not registered with the module, exposed by a controller,
or used to issue cookies. Unit tests mock proof outcomes; they are not
evidence of actual TOTP replay protection or PostgreSQL transaction
rollback. The next slice must exercise real password/TOTP, replay and
concurrent transaction acceptance, then separately integrate dedicated
origin/cookie handling. Existing runtime and legacy authority are unchanged.

## R4d.2c.3b — PostgreSQL challenge acceptance suite

The new internal integration suite constructs the dormant challenge service
with the actual application providers and isolated test database. Fixtures
use real password hashing and existing encrypted MFA enrollment, then an
independent RFC 6238 reference generator for TOTP. Tests cover pending
issuance, verified rotation, exact persisted session authority, rejection by
both live cookie realms, concurrent replay across distinct pending tokens,
membership revocation/regrant, and transaction rollback after the real
replacement insert. The rollback fault is injected inside the real transaction after the
session replacement and success audit, before commit. Password and TOTP
verification are not mocked.

This PR adds test coverage only; results require the PostgreSQL CI run.
No live provider registration, production execution, cookie cutover or
environment-specific acceptance is claimed. Recovery/enrollment migration,
trusted-origin integration and full administrative cutover remain open.

## R4d.2c.4a — dormant browser cookie boundary

The internal membership-v2 browser adapter requires POST and explicit exact
Admin Origin for credential writes, in addition to the existing origin
policy. It reads only one canonical dedicated Admin cookie; duplicate,
malformed and ordinary cookies cannot supply a pending token. Successful
proof returns only the MFA-required flag to the future HTTP adapter.
The committed token is serialized with Secure, HttpOnly, Path=/,
SameSite=Strict, no Domain, and Max-Age bounded by the persisted deadline.
The server's idle expiry remains authoritative. No cookie is emitted on
failed proof, and completion requires a distinct rotated token.

This is deliberately not registered as a live provider or routed controller.
A future adapter must resolve the owner from server-side credentials, retain
HTTP quotas, preserve the browser Origin through the Admin Next.js proxy,
and prove HTTPS host isolation. Exact-cookie verified principal resolution,
transaction-bound guards, scoped sign-out, activity renewal, enrollment and
recovery migration remain separate prerequisites. No legacy fallback or
authority cutover is introduced.

## R4d.2c.4b — verified browser principal for protected reads

The dormant browser boundary resolves an operator on GET and HEAD from the
canonical dedicated Admin cookie. It applies the trusted Admin Origin policy,
including the existing allowance for server-side reads without browser
headers. It hashes the exact cookie and resolves the owner from the matching
verified membership-v2 session. The caller supplies the required permissions
and keeps the transaction open through the protected read. The existing
authority check re-reads the exact session under the owner, membership and
session locks, with the current confirmed factor and credential fence.

The resolver returns only the stored owner and session ID. Legacy, pending,
expired and revoked sessions deny through the persisted policy. This slice
adds no controller wiring, cookie renewal or mutation authorization. Current
Admin routes retain the existing authority until the approved cutover.

## R4d.2c.4c — scoped browser sign-out

The dormant browser boundary requires POST from the exact trusted Admin
Origin for sign-out. It hashes the canonical dedicated Admin cookie and
discards the matching pending or verified membership-v2 session in one
predicate-scoped database delete. The cookie is expired after the delete
returns, using the same host-only attributes as issuance. Missing or malformed
cookies produce the same browser response without a storage write. A storage
failure propagates before cookie expiry.

Sign-out relinquishes the presented session even after expiry or loss of
membership. Each delete targets the presented ID, so a replacement token
issued by a completed rotation remains a separate session. A future browser
caller must serialize sign-out with proof submission. This private operation
preserves ordinary cookies, other Admin sessions and legacy rows. Public
route wiring, activity renewal and bulk revocation remain separate slices.

## R4d.2c.4d — HTTP composition for browser sign-out

The existing `POST /auth/admin-sign-out` and `POST /v1/auth/admin-sign-out`
routes delegate through one Admin browser sign-out provider. The API module
binds it to the current Admin session facade, preserving the existing success
and 401 responses. The route retains its origin guard, cache policy, status
and version metadata. Broad session revocation remains a separate command.

The PostgreSQL HTTP acceptance test selects the membership-v2 command in a
dedicated Nest test composition and exercises both routes. That command
returns 204 for repeated or missing cookies, expires only the dedicated Admin
cookie and deletes only the matching membership-v2 session. This is the
response behavior to validate on staging before cutover. The API module
continues to select the existing provider. The live binding requires the
coordinated Admin migration and approved cutover.

## R4d.2c.4e — verified browser activity

The private membership-v2 browser command accepts a dedicated Admin cookie
on POST from the trusted Admin Origin. The caller opens a dedicated
transaction. The authority locks the current account and membership, then
takes the session write lock before checking the current TOTP factor,
membership epoch, credential fence and deadlines. Time is sampled after
locking. The command returns false for an invalid session and runs with the
existing `admin.console.read` permission.

A valid session can advance `lastActiveAt` at most once per minute. The
stored expiry and the original issuance time still bound the session at
eight hours. Concurrent renewals take the session write lock directly.
Regular session reads remain side-effect free. This browser command is an
internal prerequisite for route integration and staging acceptance.

## R4d.2c.4f — browser activity HTTP contract

The Nest test controller composes `POST /v1/auth/admin-session/activity`
with the membership-v2 command in its own transaction. The endpoint uses
the Admin origin guard, the existing authentication cache policy and the
default request quota. The selected command requires the exact browser
Origin and dedicated cookie. A current session receives an empty 204.
Rejected origins receive 403, and missing or ineligible sessions receive 401. Activity leaves the cookie and stored expiry intact.

The route implementation is ready for the migrated Admin controller. The
normal API composition produces 404 until the coordinated cutover.

## R4d.2c.4g — revoke all persisted Admin sessions

The private command requires a trusted POST with a current, verified Admin
cookie and `admin.console.read`. It derives the owner from that exact
session. In one transaction it takes the exclusive account lock used by
credential issuance, revalidates the session and membership, and deletes all
membership-v2 Admin sessions for that owner, including pending challenges.
Other accounts, ordinary sessions, legacy sessions and refresh tokens are
outside the command's scope.

The browser clears the dedicated Admin cookie once the database transaction
commits. A concurrent duplicate encounters the revoked session and is denied.
A subsequent sign-in can start a new session through normal proof. This
command prepares the coordinated Admin migration and staging tests.

## R4d.2c.4h — revoke all over HTTP

The test composition replaces the existing revoke-all binding for both
`POST /auth/admin-sessions/revoke-all` and its `/v1` alias. The replacement
retains the stable operation identifier, request quota and no-store policy.
The persisted command verifies the dedicated cookie under the same transaction
that revokes sessions. It returns an empty 204 and expires the Admin cookie on
success. Invalid or already-revoked sessions receive 401. Untrusted Origins
receive 403.

The standard API composition selects legacy session authority. The verified
membership-v2 route is prepared for the coordinated cutover and staging
acceptance.

## R4d.2c.4i — password challenge over HTTP

The Admin login controller delegates through a browser sign-in provider and
retains the existing request schema, operation ID and shared quota for both
`POST /auth/admin-login` and its `/v1` alias. The standard API still selects
the legacy provider. A dedicated Nest test composition selects the
membership-v2 provider.

The replacement requires the exact Admin Origin before account lookup.
It resolves the owner from the submitted email through the Accounts facade
and checks the password against the current credentials. Unknown and
unenrolled accounts receive generic credential rejection with dummy password
verification. An eligible account receives `{ "mfaRequired": true }` and a
host-only Admin cookie for the pending challenge. The cookie can identify
that challenge but cannot authorize a protected read. The new flow needs
the TOTP completion route and coordinated cutover before activation.

## R4d.2c.4j — TOTP challenge completion over HTTP

The Nest test composition exposes `POST /v1/auth/admin-mfa/totp` for the
membership-v2 challenge. It accepts a six-digit code from the exact Admin
Origin, uses the dedicated Admin cookie to find the pending challenge, and
enforces the authentication HTTP quota as well as the existing account-level
quota. The request body contains only the code. Failed proof returns a
generic 401 and sends no cookie. Rejected Origin requests receive 403.
If a pending challenge expires after successful TOTP verification but before
locked rotation, the successful claim rolls back and the response is the same
generic 401 with no new cookie. A still-eligible challenge's unexpected
rotation failure remains an internal error. The loopback HTTPS/PostgreSQL
regression exercises both the normal pending TTL and a shorter stored expiry.

On success, the pending session is consumed and the browser receives a
rotated host-only cookie and `{ "mfaRequired": false }` after the verified
session and its audit event commit. Responses use the authentication
no-store policy. The endpoint is registered only in the test composition.
The standard API returns 404 before the coordinated cutover.

## R4d.2c.4k — Admin session identity over HTTP

The Nest test composition replaces the session identity binding for
`GET /auth/admin-session` and its `/v1` alias, including HEAD. The selected
reader resolves the dedicated verified cookie in a transaction with the
`admin.console.read` permission. Success returns the existing
`{ "id": "<account id>", "role": "ADMIN" }` browser contract. The role
field is a compatibility value and administrative permissions come from
the current membership.

The endpoint retains the operation identifier, quota and no-store policy.
Trusted server-side reads can omit Origin. Foreign Origins receive 403,
and missing, pending, ordinary, ambiguous, expired or revoked cookies
receive 401.
Reads neither replace the cookie nor extend the idle or absolute deadline.
The standard API continues to use the existing session reader until the
coordinated cutover.

## R4d.2c.4l — Admin session lifecycle in one HTTP composition

The PostgreSQL suite replaces the Admin authentication module once per test
application. That composition selects the membership-v2 password, TOTP,
identity, activity, sign-out and revoke-all operations. A second application
uses the standard composition for legacy rejection checks.

One HTTP scenario traces the password-issued cookie through TOTP rotation,
identity and activity. Scoped sign-out clears a separate pending session
while the verified session remains usable. Revoke-all then removes that
verified session and the owner's remaining pending challenge, preserving their
ordinary session. The sign-out controller is shared by both compositions
with its existing route and legacy production provider.

## R4d.2c.4m — Admin session lifecycle over loopback HTTPS

The persisted Admin test composition listens on HTTPS on an ephemeral loopback
port and uses that address as its trusted Admin Origin. Requests verify a
temporary certificate explicitly. A client without that certificate fails
the TLS handshake.

Two isolated HTTP cookie jars exercise password login, TOTP rotation,
session identity, activity, scoped sign-out and bulk revocation. They carry
the Admin cookies between requests and assert the Secure, HttpOnly, host-only
and SameSite=Strict attributes. This covers HTTPS and cookie handoff
in the Nest test composition. Browser behavior through the Next.js proxy
and HTTPS staging acceptance remain separate.

## R4d.2c.4n — Admin MFA through the Next.js rewrite

The PostgreSQL integration suite also starts the actual Next.js Admin
server and exercises its `/backend/*` rewrite to the persisted Admin test
composition. Both listeners use loopback HTTPS and independently generated
test certificates. The proxy trusts the Nest certificate and the test
client trusts the Next.js certificate.

The scenario passes the exact Next.js Origin through the rewrite. It rejects
the upstream Origin on TOTP, forwards the pending and rotated host-only
cookies, and verifies session identity and sign-out through the proxy. The
scenario uses an HTTP cookie jar. Browser rendering and HTTPS staging are
outside this test.

## R4d.2c.4o — Chromium cookie behavior over HTTPS

The Admin browser CI job also runs the membership-v2 password, TOTP,
session identity and sign-out flow in real Chromium through the Next.js
rewrite. It uses `localhost` as the Admin host and the loopback IP as a
separate host on the same listener.
The browser's certificate exception is limited to the temporary proxy key.

Browser requests supply their own Origin and cookies. The scenario checks
that Chromium stores a Secure, HttpOnly, SameSite=Strict cookie on the
Admin host, replaces it after TOTP, keeps it off the second host and
removes it on sign-out. This first version drove the browser's fetch API.
R4d.2c.4q extends the same scenario to the sign-in form.

## R4d.2c.4p — Admin TOTP sign-in form

The Admin sign-in feature can render an explicit persisted-TOTP mode.
After password proof starts a pending challenge, it clears the password
and prompts for the six-digit authenticator code. Verification and session
identity use the versioned routes, and the form opens the Admin workspace
only after the API returns an authorized session.

Invalid proof and rate limits preserve the challenge for manual retry.
Restart and unusable verification send a scoped sign-out request and
return to the credentials form. The standard sign-in page continues
selecting the legacy mode. Enabling this flow requires the coordinated
API and Admin rollout.

## R4d.2c.4q — Admin TOTP form in Chromium

The HTTPS Chromium scenario renders the real Admin sign-in form in
persisted-TOTP mode. A route in the disposable Next.js app selects the
mode and uses the real rewrite to the PostgreSQL-backed Nest test
composition. The standard Admin route continues to select legacy mode.

The browser submits credentials and sees the TOTP prompt. A wrong code
leaves the challenge pending and the workspace inaccessible. A fresh code
rotates the host-only cookie, triggers the form's versioned identity
check, and opens the actual Admin workspace. The test also verifies
cookie isolation from the loopback peer host and removal on sign-out.
HTTPS staging acceptance and rollout remain separate.

## R4d.2c.4r — Sign out from the Admin overview

The Admin overview offers a browser sign-out action using the existing
versioned endpoint. It replaces the protected page with the sign-in
document once the API ends the session or reports it unauthorized.
Transport and other HTTP failures leave the action available to retry.

The real legacy browser suite verifies that ordinary sessions and the
Admin session in a second browser survive scoped sign-out. The HTTPS
membership-v2 browser scenario verifies the cookie is removed and the
server denies a fresh request to the protected overview.

## R4d.2c.4s — Sign out from protected Admin pages

The users directory, account detail, notifications and trainer application
queue share the overview's sign-out action. Each page exposes it after its
existing server-side Admin session check, including when the signed-in
operator cannot read the requested resource.

The real browser suite signs out from the trainer application queue and
verifies that the ordinary product session and the other browser's Admin
session remain authorized. The queue hides the action when the Admin
session check fails.

## R4d.2c.4t — Return to Admin sign-in

Protected server-rendered Admin pages link to the dedicated sign-in form
when the session is missing or unauthorized. The directory, account detail
and trainer application queue also show the link if their protected API read
returns 401 after the session check. Permission and availability errors keep
their existing messages.

Chromium covers the link from all protected routes with an ordinary product
session and follows it from the trainer queue after real Admin revocation.

## R4d.2c.4u — Session recovery in an open Admin inbox

If a count, list or mark-read request reports HTTP 401, the open inbox
hides private data, clears the owner's notification queries and offers
the same sign-in link as the protected server-rendered pages. The
existing access-change message and reopen action still apply to 403
and 409. The inbox never replays a failed mutation.

The real browser test revokes the session from another context, refreshes
the open inbox and follows its sign-in link after the notification content
disappears.

## R4d.2c.4v — Restart a pending Admin MFA sign-in

The HTTPS Chromium scenario now presses **Start over** in the real Admin
TOTP form. Scoped sign-out removes the pending row from PostgreSQL and
clears the browser cookie. The form returns to the credentials step with
a blank password, and the canceled attempt produces no verification event.

Resubmitting credentials creates a fresh pending cookie and a blank
code field. The scenario then checks rejection of an invalid code,
successful TOTP confirmation and sign-out from the protected workspace.

## R4d.2d — Verified principal for protected browser POST commands

The internal browser adapter resolves the operator for POST commands only
after the exact trusted Admin Origin and dedicated cookie checks. The
existing persisted authority requires a current verified TOTP session and
every permission requested by the caller. A missing session, an empty
permission list or a revoked membership denies authorization.

The caller keeps the transaction open through its protected work. Commands
that modify the operator session need the existing write-lock path.
This adds an internal boundary for future commands. Controller wiring and
fresh step-up for sensitive actions remain separate.

## R4d.2e — Fresh TOTP for a protected Admin command

The internal step-up service accepts a principal resolved by the trusted
Admin request boundary. It applies a separate account quota and checks
the current persisted TOTP session and all required permissions under
locks before verifying a fresh authenticator code. A previously claimed
code cannot authorize another command.

The command receives the transaction used to claim the code. A command
error rolls both changes back. Failed proof accounting commits while the
command remains uncalled. The service rechecks the session after proof,
and creates no reusable step-up grant. Existing HTTP routes retain their
current behavior. R4d.2f adds password re-authentication.

## R4d.2f — Confirm the current password before step-up

A protected command now requires the account's current password and a
fresh TOTP code under the existing step-up quota. Password verification
runs outside the transaction. After acquiring the owner lock, the service
checks current session authority and re-reads the stored password hash.
A wrong or superseded password denies the command before the TOTP step
is claimed.

PostgreSQL coverage exercises a bad password and a credential change
between verification and locking. The existing tests still cover proof
replay, permission and session loss, and rollback with the command.
The HTTP wiring and command-specific policies remain separate.

## R4d.2g — Resolve the operator for browser step-up

The internal browser step-up entry point accepts a trusted Admin POST
and derives the operator from the dedicated verified Admin cookie. It
checks all command permissions in a short lookup transaction, then
releases those locks before verifying the password. The command transaction
rechecks the same session and permissions and claims the fresh TOTP code
atomically with the command.

The PostgreSQL test exercises a pending cookie, a missing cookie or
Origin, rejected password and TOTP proofs, and rollback through this entry
point. Live Admin HTTP routes retain their current behavior.

## R4d.2h — Roll back TOTP if Admin authority expires during step-up

The post-proof authority check still runs under the command's locks. If
the session expires before that check, the transaction rolls back the
successful TOTP claim and returns a denied result. Invalid proof attempts
still commit their failure accounting.

The PostgreSQL regression test moves the clock to the session's idle
deadline after successful TOTP verification. It checks that the command
stays uncalled and the authenticator retains its previous claimed step.

## R4d.2i — Validate the Admin step-up proof before database lookup

The browser step-up entry point validates the proof before opening the
principal lookup transaction. The shared strict schema requires the
existing sign-in password format and exactly six ASCII digits, preserves
both submitted values, and marks both fields as write-only. A malformed
body or an unexpected field is denied before credential verification.
The transaction-bound service uses the same schema for its internal callers.

### R4f — internal active-membership transition precondition

The Accounts transition guard is internal and read-only: it validates a strict
revoke/change-role intent with the expected active role and membership epoch.
It requires the compatibility-stage intersection of a configured legacy Admin
operator and an eligible persisted Super Admin with `admin.roles.assign`.
It forbids all self-targeted commands, checks authority before target
disclosure, and locks both User rows in sorted order before the actor
membership (shared) and target membership (exclusive), using NOWAIT.
Stale epochs, missing/revoked/pending memberships and contested locks deny.
Revocation may target a suspended account; a role change requires an active
target. A distinct eligible Super Admin actor stays locked throughout the
transaction, so mutually opposing transitions cannot both leave no active
Super Admin through this guard. This assumes all lifecycle writers honor the
same fence; it does not establish a database-wide invariant against arbitrary
direct writes or account deletion.

This is not a grant/revoke implementation, step-up proof, or route activation.
A future writer must bind the exact actor and target to current Admin
session/step-up in the same transaction, condition its write on the expected
epoch, revoke scoped Admin sessions and append durable role-change audit
atomically. Audit taxonomy/schema, bootstrap-origin lifecycle, grant/regrant,
retention and deployment require separate review. No role or session data is
changed by this slice, and #294/#295 remain open.

### R4f — additive membership audit and dormant transaction writer (BR46)

Owner approved a forward-only additive role-audit schema and internal writer;
no release, production/staging mutation, public contract or permission cutover
is authorized. The migration creates only `admin_membership_audit`, two audit
enums, two scoped indexes and immutable-row/no-truncate triggers; it neither
rewrites applied migrations nor alters existing membership/session rows.
There is no fabricated backfill of legacy grants. The old binary can ignore the
new table; writer activation remains prohibited until old privilege paths are
fenced and mixed-revision rollback is reviewed.

| Intent      | Locked target precondition                            | Committed transition                                        |
| ----------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| GRANT       | Active User; expected absence                         | New ACTIVE explicit grant with current grantor/time         |
| GRANT       | Active User; exact PENDING_REVIEW or REVOKED snapshot | ACTIVE explicit grant; reset revoked fields                 |
| CHANGE_ROLE | Active User; exact ACTIVE role/epoch; different role  | ACTIVE explicit grant of new role with current grantor/time |
| REVOKE      | Non-deleted User; exact ACTIVE role/epoch             | REVOKED with same role and current revoker/time             |

All require a distinct eligible persisted Super Admin who is also a configured
legacy operator, stable User-first locks and an exact trusted step-up target.
A conditional update binds target, role, status, epoch and origin; the absent
row case uses the locked User/FK fence and unique membership key. Bootstrap
memberships (active or revoked) are excluded from every target mutation:
the original receipt and lifecycle constraint are unchanged. No User legacy
role, allowlist, TrainerProfile or ordinary capability is changed. Revoking
the membership is not proof that a legacy Admin cannot sign in again before
the authority cutover.

Within the caller's same interactive transaction, update/insert rotates the
membership session epoch through the existing trigger, deletes **all
Admin-purpose** sessions of the target (legacy, persisted and pending MFA),
then appends the mandatory audit event. Ordinary sessions and mobile refresh
tokens are untouched. A failed audit aborts membership and session changes;
errors must escape the transaction. The internal writer is not a proof
verifier, is not wired to a live provider or controller and must not be called
outside exact actor/target-bound Admin browser step-up.

The fixed audit record has event UUID, actor/target UUIDs (no User FKs),
action, previous/new membership role and status, classified reason and
database occurrence time. Nullable prior values are allowed only for initial
grant; PostgreSQL checks direction and distinct actors. Row updates, deletes
and TRUNCATE are rejected by triggers, not by a claim of privileged-owner
tamper resistance. No free text, credential, session ID, membership epoch,
IP, payload or personal profile data is persisted. The UUIDs are restricted
security data: the ordinary subject-export rehearsal marks this model as
pending protected inventory, not a disclosure exemption. Request correlation,
authorized read/filter/pagination, retention/legal decisions, least-privilege
DB grants, protected archives/integrity and restore evidence remain #295.

Acceptance before enabling this writer: exact real PostgreSQL evidence for
grant/regrant, epoch/replay, concurrent absent-row grants and last-Super-Admin
transitions, scoped credential revocation, bootstrap denial, rollback on
audit failure and database constraints; separately test exact browser
step-up binding, failure/replay/CSRF, old binary compatibility, all legacy
authorization paths, actual staged signed candidate, backups and restore.
The migration is safe to review independently as an expand-only change;
versioned deployment, role mapping, bootstrap demotion/regrant, read surface,
privacy retention and final Beta GO remain separate decisions. No #294/#295
or #352 closure is implied.

### R4f — dormant browser step-up membership composition (BR47)

The internal Admin accounts interface composition now validates a strict
`{ command, proof }` envelope before any asynchronous admission, snapshots
the whole membership command and canonical target, and supplies only the
fixed `admin.roles.assign` permission to the existing persisted Admin
browser cross-account step-up. Identity and exact session come from the
dedicated verified Admin cookie and trusted POST Origin, not request data.
Password verification, current membership/session checks, TOTP claim and
the same actor/target User locks follow the existing step-up path.
The callback checks the locked target against the parsed command; the
Accounts-owned narrow adapter reads operator configuration server-side and
invokes the internal writer in the very same interactive transaction.
No actor, permission, alternate target, config or transaction is accepted
from the envelope. The interface composes the narrow Accounts and Authentication
public-api contracts without adding an Authentication-to-Accounts dependency. There is no catch or retry of writer failures.

The composed success commits the TOTP claim, conditional membership change,
epoch rotation, target Admin-session deletion and immutable audit together.
A denied legacy operator or audit INSERT failure rolls back a valid fresh
TOTP claim as well as the membership and sessions. Invalid proof and missing
persisted permission deny before mutation. An already-claimed TOTP cannot
authorize another valid role command, even for the same target. Browser
admission is not sufficient on its own: actor/session authority is re-read
under the existing lock order before executing the writer.

This adapter is constructed only in internal tests; it is not registered
in a production module, HTTP interface or public route and does not change
OpenAPI, cookies, quotas or persisted schema. PostgreSQL tests exercise the
existing real browser-cookie/Origin service, password/TOTP, exact command,
revocation and audit; no HTTP mutation endpoint is exercised or enabled.
Legacy privilege-path cutover, bootstrap lifecycle, authorized audit reads,
correlation, retention, actual HTTPS staging acceptance and #352 remain
separate gates. No issue closure or release approval follows from this slice.

### R4g.1 — negative-only legacy Admin revocation fence (BR48)

The compatibility policy now rejects explicitly REVOKED persisted Admin
membership at legacy Admin password-session creation (under the existing
User-first credential lock), exact Admin-purpose session admission, scoped
MFA-cookie admission/touch and internal challenge issuance/rotation.
Enrollment and recovery/replacement proof paths use the same predicate.
Missing membership, PENDING_REVIEW and ACTIVE retain legacy behavior;
membership alone does not grant any legacy privilege. Ordinary session and
token eligibility are unchanged by this predicate. The password-only
Admin read rechecks the exact session row with the membership predicate,
rather than admitting an old row after a separate membership read.

This slice is not a permission cutover or an additive privilege grant.
Existing lifecycle writer cleanup remains necessary, older binaries do
not enforce this rule, and already-admitted requests are not universally
transactionally fenced. ACTIVE-role permission intersections, bootstrap
lifecycle, mixed-version rollout acceptance and real staging evidence
remain separate. No schema, HTTP contract or deployment change is included.

### R4g.2 — negative-only ACTIVE membership permission intersection (BR49)

The owner approved a compatibility-stage intersection, not persisted-only
authority. Legacy role, operator allowlist, cookie realm and assurance remain
mandatory. Missing inventory and PENDING_REVIEW preserve the current legacy
decision. REVOKED denies, and ACTIVE authorizes only the intersection of legacy
permissions and the explicit persisted permission registry. No role can gain
a permission solely from membership; ACTIVE MODERATOR has no console access,
ACTIVE ADMIN retains console-only, and ACTIVE SUPER_ADMIN still requires the
legacy operator allowlist for privileged business operations.

The password/MFA Admin session read/issue/challenge and proof paths use the
same console predicate. Directory list/details, registration and workout
metrics, trainer review queue/decisions and Admin Inbox reads/mark-read
enforce the required permission again inside their existing transactions,
after the current eligible User lock and before domain data access. The
membership query locks the exact row regardless of status; a revoked row
cannot look like missing inventory. Ordinary credential paths remain unchanged.

The first audited grant also writes an unchanged User value under its already
held owner lock, solely to advance PostgreSQL's row version. This prevents a
waiting Serializable/RepeatableRead transaction with an older snapshot from
treating a newly granted restrictive role as absent. The transaction retains
the original User values, session invalidation scope and mandatory audit;
no schema or ordinary credential update is added. Existing-row transitions
serialize on the membership row. This guarantee assumes membership lifecycle
writes use the approved writer/lock protocol; offline inventory/bootstrap or
old binaries are not an authorized concurrent cutover.

HTTP validation, 401/403 meanings, caller/target bindings and existing origin,
throttle and MFA policies are unchanged except for the additional denials.
The legacy Admin notification delivery worker is not migrated in this slice
(no new read or write access is granted by queued inbox rows). Persisted
session provider activation, release compatibility, bootstrap lifecycle,
audit reads/retention and real staging acceptance remain separate. No #352
closure or beta approval follows.

### R4g.3 — residual Admin privilege paths (BR50)

Owner-approved negative-only compatibility follows the remaining live paths
outside the dedicated Admin realm: GLOBAL exercise creation, update and
archive through the existing ordinary authenticated API, and Admin review
notification fanout inside the outbox worker. For GLOBAL writes the existing
legacy current ADMIN capability remains mandatory. The locked owner check now
also requires the membership permission `admin.exercises.manage`:
missing/PENDING_REVIEW retains the legacy decision, ACTIVE intersects it
with persisted permission, REVOKED denies. ACTIVE SUPER_ADMIN may retain
this existing legacy exercise authority without a new allowlist grant;
the dedicated Admin operator routes still require their existing allowlist.
No user may gain GLOBAL management solely from persisted membership.

The exercise management lookup, policy and conditional write are GLOBAL-only
for ADMIN, even if an account previously owned a personal/trainer custom
exercise. Such former CUSTOM identifiers now return the same 404 as an
unknown ID. Public GLOBAL/taxonomy reads, ordinary session/bearer admission,
Athlete/Trainer ownership and creation-scope behavior remain unchanged. The
new permission is checked after the Accounts current User lock and before
the actual INSERT/UPDATE/ARCHIVE in the existing transaction.

The outbox recipient selection adds the same negative-only
`admin.accounts.manage` membership relation predicate AFTER the existing
sorted User locks; eligible active legacy role and configured operator list
remain required. Only UUIDs actually returned by the locking statement are
eligible; an allowlisted account inserted after that snapshot cannot bypass
the lock. No recipient is granted solely by persisted membership.
Denied recipients receive no new rows; an empty eligible set preserves
RECIPIENT_INELIGIBLE. Existing rows and read state are not rewritten/deleted,
and replay preserves existing uniqueness/retention semantics. These fences
assume the approved User-first membership writer; mixed old binaries,
out-of-protocol changes and already-completed operations still require
rollout review. No worker enablement, email policy, route, schema, ordinary
credential policy, deployment or infrastructure changes occur.

The legacy ordinary credential transport for GLOBAL writes is not a
persisted Admin-cookie/MFA cutover. That migration and final resource/realm
acceptance, bootstrap lifecycle, authorized audit privacy/retention and
real HTTPS staging proof remain separate #352 gates.

### R4g.4 — dedicated Admin catalog mutation boundary (BR51)

Owner-approved HTTP compatibility change: the old ordinary POST/PATCH/DELETE
exercise routes no longer authorize GLOBAL writes. They retain existing
CUSTOM ownership, legacy Admin concealment of former CUSTOM identifiers,
public/taxonomy reads and ordinary cookie/bearer admission. No new product
capability or persisted role grant is introduced.

New POST /admin/exercises and PATCH/DELETE /admin/exercises/:id, including
their /v1 aliases, select only the existing Admin cookie provider. They
require a trusted explicit Origin, existing cookie CSRF rejection, purpose,
exact server-bound TOTP evidence and narrowly validated GLOBAL-only input
(no creationScope/visibility selector). The response is no-store. The
ordinary session/bearer and password-only/pending/recovery or wrong-origin
Admin credentials cannot authorize this mutation. The existing BR50 role
and membership intersection remains mandatory (no additional allowlist
requirement). After the current eligible User and membership locks and
before each actual write, the exact session is re-read under a shared row
lock in the same transaction, checking confirmed factor, verified legacy
challenge provenance, actor binding, expiry/idle deadline and invalidation
epoch. This is not fresh per-command step-up or persisted-only cutover.

**Operational HOLD:** the current production AdminAuthenticationApiModule
still registers the legacy password sign-in/session/logout controllers;
the TOTP challenge/enrollment and persisted provider activation are not
wired for live browser issuance. Tests issue a real legacy TOTP session
through existing internal enrollment/challenge services in disposable
PostgreSQL, then exercise the new HTTP routes. They do not establish a
normal operator login/enrollment journey. Do not deploy this change for
catalog operations or claim Beta readiness until an owner-approved
issuance/enrollment slice and real HTTPS staging journey pass, or the
owner separately accepts a temporary catalog-write outage. No mixed-binary
rollback that reopens ordinary GLOBAL writes, no infrastructure changes,
no automatic gate closure. Old Admin API clients must use the new routes
after the approved cutover; the Admin Web has no catalog-edit UI today.
