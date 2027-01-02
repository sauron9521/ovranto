# Authorization migration inventory and decision record

## Current implementation

As of [main 2a1f74e9](https://github.com/sauron9521/ovranto/commit/2a1f74e9bf0c5667a1fd2e3ba1f7a78e87997d60),
the API uses `@nestjs/authorization` 1.0.0. Its error interceptor runs
globally. The package guard runs locally on six handlers. Another 118
handlers declare execution after validation. Four handlers accept optional
authentication and 15 are classified as public or operational. These counts
describe declarations on 143 handlers, including internal metrics. They do
not measure runtime policy coverage.

The package option `globalGuard` remains false. The separate declaration
guard runs only in tests. The sections below record decisions at each stage.
See AUTHZ09.4b for the historical rehearsal scope and outstanding evidence. BR51 adds three deferred Admin declarations (146 handlers total; 288 OpenAPI operations); the [route evidence ledger](authorization-evidence-ledger.md) reconciles the current structure. This does not activate the global guard.

## AUTHZ01 — Original inventory and conditional adoption decision

- Status: **Proposed ADR / source inventory; no adoption or cutover GO**.
- Baseline: 2026-12-10, [main f48cda6c](https://github.com/sauron9521/ovranto/commit/f48cda6c094a26e54610c389e8d675b05b96cada).
- Tracking: [#1608](https://github.com/sauron9521/ovranto/issues/1608), E1 #281 / M01; reuse #288, #290, #294, #552, #948, #923 and #352.
- Existing authority: [permission matrix](permission-matrix.md), [Admin capability transition](admin-capability-transition.md), [ADR-010](../architecture/adr-010-segregated-api-interfaces.md).
- Baseline [CI](https://github.com/sauron9521/ovranto/actions/runs/48500844591) and [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/48500844596) completed successfully. These runs predate this documentation and do not establish package compatibility or complete security coverage.

## Decision and scope

Evaluate official `@nestjs/authorization` as a policy execution adapter, not as a new source of identity, membership or permissions. Keep the modular monolith, feature-owned application policy and pure domain boundaries. Prefer existing behavior if the pre-1.0 candidate cannot demonstrate parity. CASL is an alternative for evaluation, not a parallel runtime. No dependency, schema, contract, guard registration, feature flag, release or production change is approved by AUTHZ01.

The checked-in OpenAPI document is a contract baseline, not an exhaustive runtime route or policy registry. The following inventory is a static scan of literal HTTP decorators and metadata in tracked source; inherited endpoint mixins, dynamic module registration, composed decorators, Swagger exclusions and URI version aliases require runtime reconciliation. Absence of an authentication marker or a Swagger security declaration is not an authorization grant.

## Contract baseline

- Paths: 220; HTTP operations: 280; v1 operations: 139; other operations: 141.
- Operation-level security metadata: Admin cookie: 26; not declared: 42; ordinary cookie / bearer: 212. Neither metadata nor its absence proves runtime enforcement.

| OpenAPI tag                     | Operations |
| ------------------------------- | ---------: |
| Admin notifications             |         10 |
| Admin users                     |          4 |
| Authentication                  |          6 |
| AvatarPublic                    |          2 |
| Body Measurements               |         12 |
| EmailVerification               |          4 |
| Exercises                       |         20 |
| Health                          |          2 |
| Notifications                   |         14 |
| PasswordReset                   |          4 |
| Sessions                        |         14 |
| Tokens                          |          6 |
| Trainer & Athlete Relationships |         14 |
| Trainer Dashboard               |          4 |
| Trainer applications            |          6 |
| Trainer moderation              |          8 |
| Training Programs               |         60 |
| Users                           |         22 |
| Workout Analytics               |          8 |
| Workout Templates               |         36 |
| Workouts                        |         24 |

## Source route inventory

Literal HTTP decorator counts and authentication markers are file-level observations, not effective per-handler classifications. Source paths are relative to `apps/api/src`. Endpoint mixins with HTTP decorators are included even when the filename does not end in `controller.ts`.

| Source                                                                                                | HTTP decorators | Authentication markers                       | Other guard markers |
| ----------------------------------------------------------------------------------------------------- | --------------: | -------------------------------------------- | ------------------- |
| `common/http-metrics/http-metrics.controller.ts`                                                      |               1 | `Public` × 1                                 | None literal        |
| `infra/health/health.controller.ts`                                                                   |               2 | `Public` × 1                                 | None literal        |
| `interfaces/admin/accounts/controllers/admin-users.controller.ts`                                     |               2 | `Authenticate` × 1, Admin provider reference | `UseGuards`         |
| `interfaces/admin/authentication/admin-browser-activity.endpoint.ts`                                  |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/authentication/admin-browser-revoke-all.endpoint.ts`                                |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/authentication/admin-browser-session-read.endpoint.ts`                              |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/authentication/admin-browser-totp.endpoint.ts`                                      |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/authentication/controllers/admin-auth.controller.ts`                                |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/authentication/controllers/admin-sessions.controller.ts`                            |               2 | `Authenticate` × 2, Admin provider reference | `UseGuards`         |
| `interfaces/admin/authentication/controllers/admin-sign-out.controller.ts`                            |               1 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/admin/notifications/controllers/admin-notification-inbox.controller.ts`                   |               5 | `Authenticate` × 1, Admin provider reference | `UseGuards`         |
| `interfaces/admin/trainer-onboarding/controllers/trainer-review.controller.ts`                        |               4 | `Authenticate` × 1, Admin provider reference | `UseGuards`         |
| `interfaces/athlete/body-measurements/controllers/body-measurements.controller.ts`                    |               6 | `Authenticate` × 1                           | None literal        |
| `interfaces/athlete/exercises/controllers/exercise-trainer-access.controller.ts`                      |               3 | `Authenticate` × 1                           | None literal        |
| `interfaces/athlete/training-programs/controllers/athlete-training-program-assignments.controller.ts` |               1 | `Authenticate` × 1                           | None literal        |
| `interfaces/athlete/workout-analytics/controllers/workout-analytics.controller.ts`                    |               4 | `Authenticate` × 1                           | None literal        |
| `interfaces/athlete/workouts/controllers/workouts.controller.ts`                                      |              12 | `Authenticate` × 1                           | None literal        |
| `interfaces/public/accounts/controllers/avatar-public.controller.ts`                                  |               1 | `Public` × 1                                 | None literal        |
| `interfaces/public/authentication/controllers/auth.controller.ts`                                     |               2 | `Public` × 1                                 | None literal        |
| `interfaces/public/authentication/controllers/email-verification.controller.ts`                       |               1 | `Public` × 1                                 | None literal        |
| `interfaces/public/authentication/controllers/password-reset.controller.ts`                           |               2 | `Public` × 1                                 | `UseGuards`         |
| `interfaces/public/authentication/controllers/sign-out.controller.ts`                                 |               1 | `Public` × 1                                 | None literal        |
| `interfaces/public/authentication/controllers/tokens.controller.ts`                                   |               3 | `Public` × 1                                 | None literal        |
| `interfaces/public/exercises/controllers/public-exercises.controller.ts`                              |               4 | `Authenticate` × 4, optional auth            | None literal        |
| `interfaces/shared/account-deletion-requests/controllers/account-deletion-requests.controller.ts`     |               2 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/accounts/controllers/users.controller.ts`                                          |               9 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/authentication/controllers/email-verification-resend.controller.ts`                |               1 | None literal                                 | `UseGuards`         |
| `interfaces/shared/authentication/controllers/sessions.controller.ts`                                 |               3 | None literal                                 | None literal        |
| `interfaces/shared/exercises/controllers/exercises.controller.ts`                                     |               3 | None literal                                 | None literal        |
| `interfaces/shared/notifications/controllers/notification-inbox.controller.ts`                        |               5 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/notifications/controllers/notification-settings.controller.ts`                     |               2 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/trainer-athlete-relationships/controllers/trainer-athletes.controller.ts`          |               7 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/trainer-onboarding/controllers/trainer-applications.controller.ts`                 |               3 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/training-programs/controllers/shared-training-program-assignments.controller.ts`   |               2 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/workout-templates/controllers/template-folders.controller.ts`                      |               6 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/workout-templates/controllers/template-shares.controller.ts`                       |               4 | `Authenticate` × 1                           | None literal        |
| `interfaces/shared/workout-templates/controllers/workout-templates.controller.ts`                     |               8 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/trainer-athlete-relationships/controllers/trainer-dashboard.controller.ts`        |               2 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-program-assignments.controller.ts`         |               2 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-program-exercises.controller.ts`           |               4 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-program-sets.controller.ts`                |               4 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-program-versions.controller.ts`            |               9 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-program-workouts.controller.ts`            |               4 | `Authenticate` × 1                           | None literal        |
| `interfaces/trainer/training-programs/controllers/training-programs.controller.ts`                    |               4 | `Authenticate` × 1                           | None literal        |

Static scan: 44 files, 146 direct HTTP decorators. Reproduce from tracked source using `git grep` for HTTP decorators and cross-check generated OpenAPI; counts are not comparable one-to-one because of versioning, excluded routes and composition.

## Enforcement boundaries and migration hazards

| Boundary         | Current source-backed behavior                                                                                                                                                             | Required preservation                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP composition | AuthenticationModule plus global ThrottlerGuard, RolesGuard and PermissionsGuard in `http-composition.ts`                                                                                  | Prove actual authentication-before-authorization order for every transport/provider in the real module; no global package guard during PoC                              |
| RolesGuard       | `getAllAndOverride` checks method before class; missing roles pass this guard                                                                                                              | Explicit equivalent method/class behavior; do not make a route public based on an absent annotation                                                                     |
| PermissionsGuard | Cumulative class and method permissions; every permission required; malformed/empty metadata forbidden; missing metadata passes this guard                                                 | Do not translate AND into OR or accidentally let a method weaken class restrictions                                                                                     |
| Accounts         | `deriveAccountCapabilities` uses persisted snapshots; legacy Trainer without profile remains compatible; inactive profile revokes Trainer; ADMIN excluded from ordinary capabilities today | No JWT-only authority, no implicit role promotion, no premature R4/R5 cutover                                                                                           |
| Admin            | Admin origin/purpose/cookie provider, route-level AdminUsersReadGuard and live membership/session policy; persisted-session/TOTP endpoint mixins require separate coverage                 | Keep realm isolation, fresh step-up and transaction-time permission fencing, audit and anti-enumeration; never accept ordinary cookie/bearer for Admin                  |
| Athlete          | Workout policy scopes eligible athlete SQL to own ID, active/non-deleted account; body measurements, analytics and assignment reads have separate resource ownership                       | Maintain scoped lists, detail, exports, writes and lifecycle invariants; no broad Admin override                                                                        |
| Trainer          | TrainingProgramAccessService checks fresh Trainer capability and owner-scoped program/version reads; draft state and missing-resource errors distinct                                      | Keep 403/404/409 semantics, active relationship, version assignment and concurrent-revocation checks                                                                    |
| Exercises        | Optional authentication for public catalogue; authenticated caller uses explicit access context and visibility policy                                                                      | Guest global visibility, own/shared scope, revocation and private-resource 404; no public/optional equivalence                                                          |
| Shared           | Account deletion, sessions, inbox/settings, template ownership/shares, relationships and application flows                                                                                 | Keep per-resource and per-action checks, confirmation/MFA, recipient/initiator restrictions, ownership and notification audience                                        |
| Operational      | Health endpoints are distinct; metrics excluded from Swagger, authentication-public but separately token/config gated and returns 404 if unavailable                                       | Preserve edge isolation, enable flag, token comparison and denial semantics; do not classify all Public decorators as unrestricted                                      |
| Worker           | WorkerModule has isolated composition-check context without HTTP authentication; role composition fixture adds schedule                                                                    | Distinguish system authority from delegated user jobs; reauthorize user-sensitive actions at execution and retain existing leases/idempotency; no production activation |

Current guard and policy functions are not interchangeable. An authorization adapter must not fetch an unscoped private object merely to decide if it is accessible, relax SQL predicates, replace transaction locks with a pre-check, turn a 404 into a 403 that discloses existence, or log credentials/private resources on denial. Preserve the API exception filter and error envelope, request context and rate limits. Feature-owned policy helpers can remain pure functions; an adapter may delegate to existing public application contracts without importing another feature's private repositories or policies.

## Proposed ADR alternatives

| Alternative                   | Benefit                                                     | Cost / risk                                                                            | Decision                              |
| ----------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------- |
| Retain existing mechanisms    | Known behavior and regression evidence                      | Continued bespoke execution and review overhead                                        | Safe baseline and rollback            |
| Official NestJS authorization | DI-aware policy execution, common guard/service abstraction | Pre-1.0 stability, principal mapping, metadata composition and dependency verification | Preferred conditional PoC             |
| CASL                          | Mature ability abstraction                                  | Separate model and translation/query semantics; additional dependency                  | Compare only; no parallel integration |

The proposed principal adapter must preserve user ID, ordinary vs privileged realm, live eligibility and required assurance without exposing token/cookie secrets to policies or audit events. A route-level policy handles coarse eligibility only; resource checks remain in the feature's application/domain layer with scoped repository queries and transaction-time authority. Do not introduce a central registry of business permissions or Nest dependencies in the shared pure domain package. Keep current authority on unmigrated paths; a package failure must deny, not silently fall back to an allow.

## AUTHZ02 — isolated PoC acceptance plan

Evaluate the exact published release and integrity, license, advisories, peer dependencies and ESM/Node 24/Nest 12 compatibility against the approved lockfile in an isolated experiment. Review actual package source and official documentation; verify configuration and decorator syntax rather than treating example APIs as established. No production dependency until owner GO.

| Test group               | Required evidence                                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bootstrap and DI         | Actual Nest application fixture; explicit non-global configuration; authentication provider establishes the intended principal before policy evaluation; policy dependencies resolve                 |
| Metadata                 | Class/method cumulative vs override, malformed/missing declarations, public/optional/required authentication and explicit denials; a route not opted in behaves exactly as baseline                  |
| Ordinary pilot           | Read-only ordinary authenticated operation selected after source/runtime mapping, own vs foreign caller, guest, inactive/deleted account and current capability; preserve route aliases and envelope |
| Privileged isolation     | Ordinary bearer/cookie rejected for Admin, fresh membership, stale/revoked session, wrong origin and missing step-up; no real authority cutover in PoC                                               |
| Resource and time of use | Foreign IDs/list/export anti-enumeration, live Trainer approval, revoked relationship and race between check and write; keep scoped DB predicates and locks                                          |
| Service context          | Explicit service principal and failure handling; delegated/system Worker fixtures without HTTP request assumptions; no user-data or live job execution                                               |
| Error and audit parity   | Exact 401/403/404/409 and existing envelope, sanitized audit and no sensitive fields, no swallowed exceptions or fallback allow                                                                      |
| Performance and rollback | Baseline vs PoC comparable query counts and latency distribution on same isolated fixture; no redundant DB reads; revert adapter without DB migration or behavior drift                              |

PoC artifacts: exact package/version and dependency review; comparison test report; source/runtime route inventory reconciliation; proposed ADR acceptance or documented no-go. Use a separate owner-reviewed claim and PR, not this documentation slice. Global activation requires complete route classification and negative coverage before a distinct owner cutover approval.

## Remaining AUTHZ01 evidence and handoff

- Reconcile actual Nest registered routes and aliases with the contract and source list, including mixins, operational endpoints and excluded routes; derive effective guard composition per handler and current permission/resource predicate from owning services and repositories. The static inventory alone is not proof of endpoint coverage.
- Reuse #288 and the existing real PostgreSQL capability-revocation, persisted Admin session/MFA, session-store and cross-product tests. Extend only uncovered cases. Existing green CI is historical baseline, not new package evidence.
- Coordinate with Admin #290/#552 membership R4/R5 and Background Worker tasks before their respective stages. No requirement to finish optional library migration before Beta if current required security gates are met and the owner records no-go.
- Maintain the existing AUTHZ01–AUTHZ10 sequence in #1608. Mark AUTHZ01 accepted only after the remaining route-level evidence and ADR review, not merely after this document merges.

## AUTHZ03 foundation — approved preparation (2026-12-11)

The owner approved preparing the production foundation following the
[AUTHZ02 experiment](https://github.com/sauron9521/ovranto/pull/1628).
The isolated experiment at `90874ee90c36cffc4d5c2cb92cbc713286af5b07`
passed both required workflow families, including the three new
PostgreSQL comparison tests. The extended experiment at
`3954f5eccc85a2ff57e8b4facf3f008dab463fca` must also pass before
foundation acceptance. Do not merge the experimental branch wholesale.

This slice pins the vetted `@nestjs/authorization@1.0.0` as an API
runtime dependency and prepares a non-global, non-activated
ApiAuthorizationModule. It is not imported into the production HTTP or
Worker composition. The upstream module registers a global error
interceptor even with globalGuard false; activation remains a separate
reviewed step with real-app regression evidence.

The initial principal adapter projects only authenticated ordinary
Athlete/Trainer UUID identity and role from the server-side HTTP request
after AuthenticationGuard. It rejects privileged routes, Admin-purpose
sessions, mismatched or pending sessions and unsupported transports.
It is not a capability check or an Admin principal adapter. A subsequent
slice must establish actual Admin cookie provenance and required assurance
before any privileged policy consumes a principal. Do not infer Admin
authority from a role, a route marker or any client-provided value.

Policies belong to their owning features; reuse canonical decisions,
persisted capability reads, scoped SQL and transaction-time fences.
Do not send full user records, sessions or transaction objects to
authorization events. Existing guards, permissions, contracts and
deployment behavior remain unchanged. No global authorization, Admin
membership cutover, Beta or release approval follows from this slice.

Rollback before activation is a straightforward revert of the module,
adapter, tests and exact dependency/lockfile change. Use current
Single-Agent GitHub Flow, preserving historical Registry data.

### AUTHZ03.2 — Admin principal preparation

The final AUTHZ02 commit `3954f5eccc85a2ff57e8b4facf3f008dab463fca`
passed [CI](https://github.com/sauron9521/ovranto/actions/runs/48820155275)
and [Web Integration](https://github.com/sauron9521/ovranto/actions/runs/48820155276).
The [PostgreSQL job](https://github.com/sauron9521/ovranto/actions/runs/48820155275/job/150106632749)
explicitly records all five PoC integration cases passing.

The foundation now provides a discriminated HTTP principal union. Admin
projection requires a marked route and request-local evidence from the
concrete AdminSessionAuth provider, bound to the exact validated user
and session objects and their unchanged identity/assurance metadata.
The provider still uses the canonical cookie and assurance validation;
its existing return values and denial behavior are unchanged. Evidence
is cleared before a new validation, stored only in a request-keyed
WeakMap, and never exposed in the projected principal. The minimal
Admin identity exposes only UUID, realm, legacy role and assurance
(legacy-password or TOTP), not session IDs or credentials.

A principal is not authorization. Keep explicit Admin cookie provider
selection, AdminOriginGuard, AdminSessionPurposeGuard, fresh permission
and step-up checks, existing audit, and transaction fences. The new
module remains absent from production composition. No membership-v2
cutover, Worker principal or public-route migration is included.

Provider tests cover the legacy and TOTP projection using test records,
reference replacement, altered metadata, request isolation, failed
revalidation and demotion. The new disposable PostgreSQL HTTP fixture
imports the actual foundation with AppModule and exercises the legacy
cookie realm and cross-credential denials. Real TOTP issuance is not
established by these projection tests. A null projection maps to the
vendor's unauthenticated 401; an authenticated ordinary ADMIN identity
rejected by this adapter can therefore differ from an existing route's 403. Resolve route-specific error parity before activating any such
guard; do not weaken the existing ordinary realm restrictions.

### AUTHZ03.3 — Feature-owned policy execution and denial semantics

The module's HTTP principal resolver distinguishes a missing authenticated
identity from an authenticated identity that cannot enter the required
realm. The first remains null (vendor 401 on denial); the latter throws a
generic ForbiddenException (403) before policy evaluation. Neither an
invalid projection nor an unsupported transport can yield a policy grant.
Rejected identity data is not forwarded to vendor events. This boundary
is for authenticated opt-in HTTP routes, not public or optional route
migration. Route-specific business exceptions and their envelopes remain
part of each subsequent migration's parity requirements.

The first feature-owned candidate is AdminDashboardAuthorizationPolicy
under interfaces/admin/dashboard/policies. It delegates to the existing
hasAdminPermission and operator allowlist parser, reads current
configuration and denies guests and ordinary principals. It introduces
no permission vocabulary, database reads or independent authority.
It is not registered in a production feature module yet. Local tests
compare it against AdminDashboardMetricsGuard and cover malformed,
duplicate and changed allowlists. The real-app test-only fixture
also exercises the feature policy with the actual Admin cookie provider.
Its PostgreSQL execution remains a CI acceptance gate.

For subsequent slices, keep Nest policy classes at the owning interface
or application feature boundary, register them only in the consuming
module, and import ApiAuthorizationModule once through its explicit
module boundary. Keep shared domain predicates framework-independent.
Use the authenticated minimal principal; resource access stays in scoped
repositories and transaction checks. Do not put transaction clients,
credentials, raw records or arbitrary private resource arguments into
vendor policy events. Do not mechanically translate role overrides into
cumulative Can requirements. No simultaneous old/new enforcement on
the same permission after the reviewed migration.

The first bounded AUTHZ04 candidate remains GET /admin/dashboard/metrics
and its v1 alias, using the existing Admin cookie/origin/purpose guards,
rate limit, service, response schema and audit. Review outstanding Admin
gates before activation. Production HTTP/Worker composition and all real
route guards remain unchanged by this foundation revision.

#### AUTHZ03 JWT projection regression

[API E2E shard 1](https://github.com/sauron9521/ovranto/actions/runs/48822807658/job/150116326945)
at `61f9ddf4f8c7e603353d9659e4ed8fad888f523e` failed because the
ordinary principal adapter assumed every non-null authentication session
was a persisted cookie record. JwtBearerProvider instead exposes its
verified claim set as the session. A valid ordinary bearer was forbidden.

The adapter now distinguishes the cookie owner field from the verified
JWT subject and numeric timestamp fields, rejects ambiguous or malformed
shapes and preserves the server-resolved user role. It does not decode
or trust caller headers, nor does it change Admin cookie provenance.
A real signed JWT HTTP regression fixture exercises the actual vendor
provider without PostgreSQL, in addition to malformed-session unit
cases. The existing PostgreSQL assertion remains unchanged; full CI
must confirm the fix before merge.

### AUTHZ04.1 — Admin dashboard read-only pilot

Based on the merged foundation #1629 at
`98d6772cb0059d9f5b3c42879fb8ec207be3ad0d`, the first route-local
activation replaces AdminDashboardMetricsGuard on GET
/admin/dashboard/metrics and its v1 alias with AuthorizationGuard
and the feature-owned AdminDashboardAuthorizationPolicy ability.
ApiAuthorizationModule is imported by AdminAccountsApiModule;
the vendor global guard remains disabled. Its global error interceptor
is now present in HTTP composition, so the full existing API E2E suite
and unchanged OpenAPI contracts are required acceptance gates.

Preserve explicit Admin-cookie provider selection, origin and purpose
guards, rate limit, allowlist semantics, response schema, aggregate-only
service behavior and successful-read audit. Existing feature services
retain fresh authorization and transaction fences. The route ability
delegates once to the boolean readMetrics predicate and throws the
existing administrative ForbiddenException on denial to preserve its
message. This explicit exception does not emit a vendor boolean-denial
event; the prior route did not emit a denial audit either. No generic
vendor event logging or second permission guard is enabled. The old
guard remains solely as a regression comparison baseline until cleanup.

Existing real PostgreSQL endpoint tests cover both aliases; extend them
to assert the denial envelope, no-store/request ID and immediate
allowlist removal without reissuing a session. Local tests verify
guard metadata, candidate/legacy parity and exact exception behavior.
No new permission, schema, client contract, persisted membership
authority or other route migration. Revert the isolated activation
slice to restore the legacy route guard and remove the HTTP import
without a data migration.

### AUTHZ04.2 — Admin account directory read-only slice

Following #1630 (base `1c3bd1ade4ba2b7c954daba36d8fb2c54b57c9b9`),
replace AdminUsersReadGuard with the route-local AuthorizationGuard and
AdminAccountsAuthorizationPolicy on GET /admin/users and GET
/admin/users/:userId, including both v1 aliases. The policy delegates to
the existing admin.accounts.read permission registry and current operator
allowlist, and preserves the existing administrative ForbiddenException
message. The previous guard remains as a test-only comparison baseline.
No additional global guard or interceptor is registered.

Retain explicit Admin-cookie provider selection, origin and purpose
guards, rate limits, request validation, response schemas, successful-read
audit, and the service-level permission check and transactional current
operator row lock. Authorization must precede directory lookup, including
missing/deleted accounts. Do not change membership authority, grant
mutations, or relax TOTP/session requirements. There are no Prisma or
generated contract changes.

The policy tests compare the existing guard with the feature-owned
policy, covering missing/ordinary identities, changed and malformed
allowlists, and denial messages. Existing real PostgreSQL HTTP tests are
extended to assert the legacy/v1 denial envelope and no-store headers,
revocation without issuing a new cookie, and authorized directory access
with an actual issued TOTP session. Full CI and OpenAPI contract gates
remain required. Roll back the isolated slice to restore the old
route-local guard without changing stored data.

### AUTHZ04.3 — Trainer review queue read-only slice

Following #1631 (base `7186ccdc982b74163767e9af904370f23e8f5055`),
opt in only GET /admin/trainer-applications and its v1 alias through
TrainerReviewAuthorizationPolicy. Use the existing admin.accounts.manage
permission and current operator allowlist; do not introduce a new
review permission or substitute admin.accounts.read. Preserve the
original administrative 403 message. The shared ApiAuthorizationModule
is imported by the owning interface module with the global guard off.

Keep the existing Admin-cookie provider, origin and purpose checks,
rate limit, service permission check and current persisted reviewer
check. The latter remains authoritative even after the route policy
allows. No changes to queue projection or application lifecycle.
Approve, reject and revoke retain their exact previous guards,
validation, authorization, audit and transaction behavior. Step-up
and persisted membership authority remain separate gated work.

Compare the route ability against the actual service permission with
repository doubles, including denied and changed allowlists, ordinary
identities and a stale persisted reviewer. Assert guard metadata for
both read and mutation methods. Extend real PostgreSQL HTTP tests for
both URI forms, denial envelope and immediate allowlist removal with
an existing cookie. Existing realm, Origin and mutation regression
tests remain required. No schema or generated API contract changes.
Revert the isolated slice to restore service-only permission
enforcement on this read endpoint.

### AUTHZ04.4 — Admin inbox read-only slice

Following #1632 (base `eac0a79e09b05a1a9812ad05ec9ef91f4c5b9e66`),
opt in the three GET inbox handlers (list, unread-count, detail), including
their v1 aliases. Unlike previous route guards, these use an explicit
AuthorizationService call in the handler: query/parameter validation
and the existing expected-owner conflict must precede the permission
decision. A custom parameter decorator projects the existing verified
Admin principal after authentication, without exposing cookie evidence
or session records. No header or query value is passed to the vendor
policy as an authorization subject.

The feature-owned policy reuses the exact existing notification review
operator predicate through the core public API. Preserve the current
admin.accounts.manage permission and operator allowlist, error message,
400/409/403 precedence, and isolated Admin cookie/Origin/purpose checks.
The repository retains its current operator row lock and both allowlist
checks, recipient-scoped visibility, expiry and pending-application
filters. Mark-read and mark-all-read still use the original path; no
mutation, new permission, membership authority or global guard change.

Extend the real PostgreSQL HTTP suite for both URI forms, error
precedence, no-store/request ID, and existing-cookie revocation.
Controller tests verify the authorization call occurs only after the
owner check and before read service execution; policy tests cover the
canonical permission predicate and wrong realms. Full CI, PostgreSQL
and generated contract drift checks remain required. Reverting this
slice restores the prior handler and repository-only authorization.

### AUTHZ04.5 — Admin inbox mark-read mutation slice

Following #1633 (base `61486032e54bb7c31430873ced2dc291a727a761`),
opt in PATCH /admin/notifications/:id/read and POST
/admin/notifications/read-all, including their v1 aliases. The existing
AdminInboxAuthorizationPolicy now has an explicit mark-read ability
using the same review operator predicate as reads. Both operations use
the verified Admin principal and the explicit AuthorizationService
call only after request validation and the expected-owner check.

Keep the exact existing authorization predicate, isolated Admin
cookie/Origin/purpose checks, 400/409/403 precedence, no-store and
error envelope. The existing repository transaction, current operator
row lock, fresh allowlist, recipient and visibility filters, and
idempotent readAt updates remain authoritative and unchanged. No new
permission, change to step-up requirements, role assignment or global
guard activation.

Policy and controller tests verify equivalent read/mark-read grants,
denial before mutation, and owner mismatch before permission checks.
Real PostgreSQL HTTP regression tests cover both URI forms, denial
envelopes, validation/owner precedence, anonymous requests, unchanged
readAt after denied operations and revocation on existing cookies.
Trainer decisions and other sensitive Admin mutations remain separate
slices. No schema or generated API contract changes. Revert this slice
to restore the former mutation handler authorization path.

### AUTHZ04.6 — Trainer review decision mutations

Following #1634 (base `3fc534bf86797753d1394e459f0f8a456d77c31f`),
opt in approve, reject and revoke POST handlers and their v1 aliases.
Use the existing verified Admin principal and explicit AuthorizationService
after request validation, with a separate requireDecide ability backed
by the same admin.accounts.manage permission and configured operator
allowlist as the queue. This preserves validation before permission
denial and the existing administrative 403 message.

The service-level operator check, serializable repository transaction,
persisted reviewer check, self-review denial, lifecycle transitions,
idempotent retries, profile updates, audit and outbox publication remain
unchanged. Only the authenticated reviewer ID and role are passed to
the existing service. No new permission, global guard, membership
authority cutover or fresh step-up activation. In particular the
existing reviewer transaction check is not a new row-lock guarantee;
future sensitive-action hardening remains independently gated.

Compare the new ability with the actual service decision permission
and verify transaction-level denial is still authoritative. Controller
tests cover each decision and deny before service execution. Extend
the PostgreSQL HTTP tests for both URI forms, exact denial envelope,
validation precedence, changed allowlist and unchanged application,
profile and outbox state after denied mutations. Existing concurrency
and idempotency regressions remain required. No schema or generated
API contract changes. Revert this slice to restore the earlier
service-only mutation authorization.

### AUTHZ04.7 — Admin business-route acceptance and residual security gates

Source audit at main `19c72b50c0e52a89294cbb3d70ef0753196ba98a`
after #1635. The final mutation PR passed
[CI](https://github.com/sauron9521/ovranto/actions/runs/48861537481)
and [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/48861537464).
Main post-merge workflows were still running at audit start. The
checked-in OpenAPI contract and the registered Admin controller/module
source agree on 12 business handlers, each exposed in neutral and v1
forms (24 method/path operations).

| Business scope                | Handler count | Execution                                              | Existing authority                                         |
| ----------------------------- | ------------: | ------------------------------------------------------ | ---------------------------------------------------------- |
| Dashboard metrics             |             1 | Route guard                                            | admin.metrics.read, live operator checks                   |
| Account list/detail           |             2 | Route guard                                            | admin.accounts.read, current operator row lock             |
| Trainer pending queue         |             1 | Route guard                                            | admin.accounts.manage, current reviewer check              |
| Trainer approve/reject/revoke |             3 | Explicit service call after validation                 | admin.accounts.manage, serializable decision, audit/outbox |
| Inbox list/count/detail       |             3 | Explicit service call after validation and owner check | Review operator predicate, recipient-scoped transaction    |
| Inbox mark-read/mark-all      |             2 | Explicit service call after validation and owner check | Same predicate, recipient-scoped transaction               |

All four business controllers retain the dedicated Admin cookie provider
and Origin/purpose checks. The old dashboard and account-read guards
are unregistered comparison fixtures; do not delete before AUTHZ09.
The vendor global guard is disabled; the vendor exception interceptor
is still installed on HTTP composition. Existing untouched-route
regressions are evidence, not exhaustive with/without-interceptor
differential testing. Worker composition remains separate.

The four live authentication handlers (eight method/path operations)
are not business permission routes: admin-login, admin-session,
admin-sessions/revoke-all and admin-sign-out. Session reads and
revocation require the dedicated authenticated Admin cookie; login
and sign-out retain authentication-public declarations with origin
and credential/session lifecycle checks. Do not add an operator
allowlist to console eligibility or sign-out. The abstract persisted
browser session read, revoke-all, activity and TOTP endpoints have
test-only concrete composition; they are not extra live endpoints.
Track their authority transition separately under #288/#290.

Add a real AppModule/PostgreSQL acceptance regression over all 24
business operations: reject anonymous, ordinary Athlete cookie,
ordinary Admin cookie, and Admin bearer credentials even when the
operator is allowlisted; verify allowed read behavior including a
missing inbox resource; remove allowlist on the existing dedicated
cookie and verify 403/no-store/request ID for every operation, while
the console session still succeeds; revoke the dedicated session and
verify 401 across the matrix. The test uses synthetic legacy Admin
session issuance, not a fresh TOTP or persisted membership proof.
Allowed mutations, wrong Origin, ownership, malformed input,
concurrency and idempotency retain their dedicated E2E regressions.
The new matrix needs CI execution; source inspection or unit tests
alone are not proof of its PostgreSQL behavior.

**Business opt-in complete in source; full AUTHZ04 security acceptance
remains open.** The #1608 migration umbrella and #288/#290/#293/#294/#552
stay open:

- Persisted membership authority and browser cutover are not active;
  no permission fallback or role grant/revoke lifecycle is approved.
- Fresh transaction-bound step-up for sensitive actions is not
  established by the projected legacy/TOTP assurance. Trainer review
  checks configured operator permission in the service and current
  reviewer role/deletion in the serializable transaction, not a new
  transaction-bound allowlist, active-status or step-up fence.
- Account suspension/reactivation, cross-account session revocation
  and staff role mutation remain separately gated; do not touch the
  unfinished #293 work or activate new privileged routes.
- Full HTTP interceptor differential, multi-instance revocation,
  latency/query-count baselines, staging and operational evidence
  remain acceptance work. Beta and global deny-by-default are NO-GO.

After the matrix and exact-head CI are green, the next independent
AUTHZ05 slice may evaluate ordinary Athlete read-only routes, without
claiming the outstanding Admin security work is closed. Begin with
resource-scoped read parity, actual ordinary cookie/bearer coverage,
foreign owner denial and unchanged capability/ownership checks.

### AUTHZ05.1 — Athlete workout read slice

Following #1636 (base `60472bb1ae4dd19d8b84e50d4d5723f1a1b0fd6b`),
opt in GET /workouts, GET /workouts/:id and GET /workouts/:id/export
(including v1 aliases). A feature-local policy admits the verified
ordinary realm, not a cached Athlete capability. Use explicit
AuthorizationService after request parameter/query validation to
preserve the existing administrative denial message and validation
precedence. Ordinary TRAINER identities retain their own Athlete
features. The service still checks current persisted capabilities
and the existing owner/eligibility-scoped read predicates; the new
policy performs no additional DB read and never grants access to a
resource. Invalid or wrong-realm principals fail closed.

All mutation handlers and resource/service/repository logic remain
unchanged. No schema, dependency, permission model, global guard
or generated API contract change. The standalone mutation rate-limit
fixture provides the new constructor dependency without granting
read access.

Policy/controller tests verify both ordinary roles, denial before
service execution, unchanged mutation delegation and fresh
service-level capability denial. Extend the actual PostgreSQL HTTP
workout suite with both URI forms, cookie/bearer owner parity,
foreign owner 404 and list isolation, TRAINER personal access,
ordinary ADMIN 403 and dedicated Admin/anonymous 401, validation
precedence and error envelope. Real PostgreSQL CI is required for
these tests. Revert the isolated slice to restore the prior handler
authorization path. Admin security gates remain open.

### AUTHZ05.2 — Athlete workout analytics

Following #1638 (base `395a1eae116c14b86d85558e29faa95d6919c8d9`),
opt in summary, personal-records, exercise history and previous-sets
GET handlers (eight operations including v1 aliases). Use the same
verified ordinary-realm admission and post-validation explicit
AuthorizationService pattern as AUTHZ05.1, with a feature-local
WorkoutAnalyticsAuthorizationPolicy. Preserve ordinary TRAINER personal
analytics, current persisted capability checks, owner-filtered queries,
historical snapshot names, empty foreign history semantics, rate limits,
no-store and existing error envelopes. No additional database access,
new resource grants or changes to the analytics service/repository.

The existing service capability read and subsequent analytics SQL
remain separate; this slice is parity migration, not a new atomic
revocation fence. The exercise snapshot and aggregate transaction
continues to provide its existing consistency guarantees.

Policy/controller regressions exercise denial before service execution,
both ordinary roles and current capability rejection after realm
admission. Extend PostgreSQL HTTP coverage across both URI forms for
foreign history isolation, TRAINER and other-athlete cookie/bearer reads,
anonymous denial and invalid input. Existing Athlete cookie/bearer
result parity tests remain required. Admin realm rejection is covered
at policy/controller level; a dedicated analytics HTTP Admin matrix
remains follow-up acceptance evidence. CI must execute the real
PostgreSQL tests. No generated contract, dependency, schema or global
guard changes. Revert this slice to restore earlier handler admission.

### AUTHZ05.3 — Athlete workout lifecycle transitions

Following #1639 (base `72dffc0a039d62f676cf5bdd1e3ce947c2b42d73`),
opt in POST /workouts/:id/start, /complete and /cancel (six
operations including v1 aliases). Use a distinct feature-local
WorkoutLifecycleAuthorizationPolicy with explicit post-validation
authorization. Preserve ordinary ATHLETE and TRAINER admission and
the existing service capability, owner-scoped read, transition,
assignment and transaction-bound write checks. Admission alone
does not grant a transition, change lifecycle rules or establish a
new revocation fence. The core service and repositories are unchanged.

The read ability remains independent. Creation (manual and derived),
planned edits and set mutations are deferred to separate slices;
their idempotency, revision and rate-limit behavior is unchanged.
No new dependency, schema, permission grant or global guard.

Policy/controller tests verify both ordinary roles, invalid realm
and policy denial before any service call, and fresh persisted
capability rejection. Extend the existing real HTTP workout
credential fixture with both URI forms, anonymous and Admin realm
denial, foreign cookie/bearer ownership denial, validation
precedence, unchanged completed rows after rejected writes, and
ordinary ATHLETE/TRAINER bearer cancellation with invalid subsequent
transition rejection. Existing lifecycle and concurrency tests stay
required. PostgreSQL execution needs CI confirmation. Revert this
slice to restore the earlier admission path.

### AUTHZ05.4 — Athlete workout creation

Following #1640 (base `342ccd2712f23940ec869bf338fa137e23b73910`),
opt in manual, program-derived, owned-template and shared-template
workout creation (eight POST operations including v1 aliases).
WorkoutCreationAuthorizationPolicy admits the verified ordinary realm
after DTO validation and before service capability and idempotency checks.
ATHLETE and TRAINER retain personal creation. Source access, active
assignment, exercise visibility, revision, ownership, retry fingerprint
and transaction-bound capability checks remain in the existing core
service/repository paths. Idempotent replay retains existing semantics;
this does not create a new atomic revocation guarantee. No additional DB
queries, global guard, schema, dependency or generated contract change.

Policy/controller tests cover both ordinary roles, rejection before
service or replay lookup and fresh persisted capability rejection.
Extend the real HTTP workout credential fixture with anonymous and
Admin rejection, validation precedence for all four creation handlers
in both URI forms, no workouts created for rejected Admin, and manual
ATHLETE/TRAINER bearer creation with cookie replay and one stored row.
Existing program/template/shared-template access, revision, replay
and concurrency tests remain required. PostgreSQL CI execution is
required; local unit results alone are insufficient. Planned edits and
set updates remain separate. Revert this slice for rollback.

### AUTHZ05.5 — Athlete workout edits and set results

Following #1641 (base `296dbaac23a453ac99b6be0908b287c672a9d50e`),
opt in planned workout edits and set-result PATCH handlers (four
operations including v1 aliases). WorkoutEditAuthorizationPolicy admits
the verified ordinary realm after DTO validation. Existing owner-scoped
reads, planned/in-progress state checks, set membership, normalization,
expectedRevision handling and transaction-bound capability checks remain
authoritative. No additional DB reads, new atomic revocation guarantee,
core service/repository change, schema, dependency or contract changes.

All twelve WorkoutsController handlers now opt in; the global guard
remains disabled. The isolated HTTP throttler fixture uses a fixed
synthetic ordinary identity and asserts that only accepted requests
reach authorization and the mocked service; the real auth/DB integration
tests remain separate. Preserve the 120/min set limit and 10/min edit
fixture budget across URI aliases.

Extend existing real HTTP credential tests with both PATCH handlers,
anonymous/Admin denial, foreign-owner cookie/bearer rejection, invalid
DTO precedence, ordinary ATHLETE/TRAINER bearer edits and conditional
set writes, stale cookie revision rejection and persisted result parity.
Existing lifecycle, concurrency and ownership tests remain required.
Full PostgreSQL execution requires CI confirmation. Rollback: revert
this isolated slice. Remaining Athlete feature controllers are not
covered by this WorkoutsController completion.

### AUTHZ05.6 — Athlete exercise trainer access

Following #1642 (base `930b793255bbc1e5389a86f26720363f0fbf2982`),
opt in list, grant and revoke of an owner's personal exercise access
(six operations including v1 aliases). The feature-local
ExerciseTrainerAccessAuthorizationPolicy admits the verified ordinary
realm after DTO validation. Preserve both ordinary roles, the exact
denial message, fresh persisted Athlete capability and explicit Admin
exclusion. Existing owner-scoped queries, active relationship and
recipient capability checks, selected-trainer visibility, lock order,
idempotent revocation and transaction fences remain authoritative.
No new resource grant, extra DB reads or core service/repository changes.

Policy/controller tests exercise both ordinary roles, denial before
service access, and fresh persisted capability rejection. Extend the
existing HTTP/PostgreSQL grant fixture for both URI forms with Admin
and anonymous denial, foreign owner and recipient denial, invalid DTO
precedence, unchanged grant row, and bearer grant/list/revoke with
cookie parity. Existing relationship, visibility and concurrency tests
remain required. Actual PostgreSQL execution needs CI confirmation.
No schema, contract, dependency or global guard changes.

Body measurements is deferred pending a separate eligibility review:
its existing owner-only contract does not impose the workout/exercise
Athlete capability rule. Do not silently introduce an Admin-role or
other capability restriction through the ordinary principal adapter.
Revert the isolated trainer-access slice for rollback.

### AUTHZ05.7 — Athlete assignment completion

Following #1643 (base `46bafaa23738a2d36807edf4057bc0b925eee186`),
opt in POST /training-programs/assignments/:assignmentId/complete
(two operations including the v1 alias). AssignmentCompletionAuthorizationPolicy
admits the verified ordinary realm after ID validation, using the existing
participant denial message. Both ordinary roles remain eligible: the current
persisted participant capability and assigned athlete side, not the session
role, determine access. Core services and repositories remain unchanged.

Preserve scoped participant reads, foreign assignment 404, assigning trainer
403, active assignment and unfinished-workout conflicts, atomic assignment
and account locking, and transition outbox publication in the existing
transaction. No extra DB calls, new revocation guarantee, schema, contract,
dependency or global guard changes.

Policy/controller tests verify both ordinary roles and rejection before
service access. Existing core tests cover fresh participant checks and
TRAINER-role athlete-side completion. Extend the actual HTTP/PostgreSQL
fixture with both URI forms, anonymous/Admin/foreign/assigning-trainer
denials, invalid ID precedence, unchanged assignment row and versioned
bearer completion. Existing cookie success and concurrency regressions
remain required. Actual PostgreSQL execution requires CI confirmation.
Body measurements remains deferred to a separate eligibility review.
Rollback: revert this isolated slice.

### AUTHZ05.8 — Body measurements authenticated-owner policy

Following #1644 (base `ccd0ead6d0f6efbf68591cda39add1fa52bab9f9`),
review all six measurement handlers (12 operations including v1 aliases).
ADR-010 records an authenticated-owner contract, not an Athlete capability
gate. The controller previously obtained identity exclusively via
Authenticate/CurrentUser; services scope all records and statistics by the
authenticated ID. SessionAuth and JwtAuth resolve current active,
non-deleted accounts; the latter additionally enforces its existing
password-only factor and invalidation rules. AdminSessionAuth explicitly
rejects routes without the Admin marker. The ordinary providers do not
filter by ADMIN role alone. Thus applying the stricter ordinary
HttpAuthorizationPrincipal here would silently remove existing own-account
access for a legacy ADMIN-role account with valid ordinary credentials.

Opt in via a feature-local BodyMeasurementOwnerAuthorizationPolicy using
only the UUID from CurrentUser('id') after DTO validation. No role,
session data, credential or client-selected owner reaches the policy.
This is authenticated-owner admission, not proof of access to a particular
record. Preserve the existing owner-scoped repository and statistics
queries, strict DTOs, update row locks, last-metric constraint, repeatable
read snapshot and HTTP contracts. No cross-owner or administrative access
is granted; no extra DB calls or service/repository changes.

The existing common principal adapter, Admin authentication and all other
policies remain unchanged. This explicit owner-only projection is not a
fallback for a failed ordinary principal: it is the sole adapter for
these existing authenticated-owner handlers. Before AUTHZ09 global
activation, reconcile this owner-only identity category with the common
principal/guard design and obtain explicit review of any proposed
eligibility change. Do not enable the global guard in this slice.

Extend the real HTTP/PostgreSQL fixture with a synthetic legacy owner,
valid ordinary cookie/bearer access to its own records only, no access
using a dedicated Admin cookie, guest denial, foreign record isolation,
strict owner input validation and both URI forms. Existing ATHLETE and
TRAINER owner, concurrency and statistics regressions remain required.
Actual PostgreSQL execution requires CI confirmation. Rollback: revert
this isolated slice.

### AUTHZ05 cumulative source review / AUTHZ06.1 — Trainer dashboard

Base `04e597dd44ea2138ddf67213d458cd21de1dac65`, after #1645.
All five Athlete controllers (26 handlers, 52 URI-versioned operations)
now explicitly opt in via AuthorizationService. The Body Measurements
authenticated-owner identity is intentionally distinct; reconciliation
before AUTHZ09 remains required. This source review and merged slice CI
evidence are not full differential/performance/staging acceptance.

Begin Trainer with both read-only dashboard handlers, overview and
client progress (four operations including v1 aliases). The feature-local
TrainerDashboardAuthorizationPolicy admits the verified ordinary realm
after DTO validation, preserving the current approval denial message.
It does not grant trainer capability based on role. The existing service
rechecks persisted trainer approval and Admin exclusion; every aggregate
query retains active eligible relationship and program-owner predicates.
Preserve fixed bounded counts, the 30-day window, privacy projections,
foreign/ended relationship 404 and 60/min throttling. No extra DB calls,
core changes, new revocation guarantee, schema, dependency, contract or
global guard changes.

Policy/controller tests include both ordinary roles, Admin/invalid
realm denial and fresh persisted capability rejection before private
aggregate reads. Extend existing HTTP/PostgreSQL scoped dashboard fixture
with bearer/cookie parity, both URI forms, anonymous denial, unapproved
Athlete denial, invalid ID precedence, foreign trainer/client isolation,
approved ATHLETE-role trainer access, profile revocation and ended
relationship denial. Existing core Admin and concurrent eligibility
regressions remain required. Dedicated Admin HTTP matrix is not expanded
in this slice. Actual PostgreSQL execution requires CI confirmation.
Rollback: revert this isolated slice.

### AUTHZ06.2–06.4 — Trainer program and version authorization batch

Base `1fc19145833ec1722aea9a538dff6dec87c0c88a`, after #1646.
Owner requested larger coherent batches. Combine program list/detail,
creation/archive and all nine version handlers (reads, draft creation,
metadata/content edits, legacy and reviewed publication): 13 handlers,
26 operations including v1 aliases. One feature-local
TrainerProgramAuthorizationPolicy and explicit post-validation helper
preserve the ordinary realm, both ordinary roles and existing trainer
approval denial message. No role-based trainer grant.

All application and repository authorization remains authoritative:
current persisted trainer capability, owned program/version predicates,
draft/archive restrictions, immutable published versions, revision
conflict checks, publication validation and existing transactional
capability fences. No additional database queries, core changes,
schema/dependency/contract changes or global guard activation.

Policy/controller tests cover every handler and both ordinary roles,
invalid realm and policy denial before service execution. Extend existing
HTTP/PostgreSQL program fixture with both URI forms, anonymous and
unapproved Athlete denials, foreign trainer isolation, validation
precedence, unchanged persisted state and owner cookie/bearer parity.
Extend existing successful lifecycle scenario to cover draft content
revision, stale edit and reviewed publication. Admin denial remains
covered at policy/controller level; no expanded Admin HTTP matrix.
Existing core capability/concurrency and publication integrity tests
remain required. Actual PostgreSQL execution requires CI confirmation.
Nested workout/exercise/set and assignment mutations remain separate
follow-up batches. Rollback: revert this isolated batch.

### AUTHZ06.5–06.6 — Trainer nested drafts and assignments

Base `51a848e8db8f502eb9bab98ed44e4ca10a5e233b`, after #1647.
Reuse TrainerProgramAuthorizationPolicy and its post-validation helper
for the remaining four Trainer training-program controllers: workouts,
exercises, sets and assignment create/cancel. Fourteen handlers,
28 operations including v1 aliases. Both ordinary roles remain eligible
for admission; no additional trainer capability is granted.

Preserve existing application and repository ownership, draft and
nested-resource predicates, exercise eligibility, ordering, published
version and relationship checks, assignment lifecycle, and transaction
fences. No additional database queries, core, schema, dependency,
contract or global guard changes.

The cumulative policy/controller fixture now covers all 27 Trainer
training-program handlers. Existing HTTP lifecycle and PostgreSQL
capability/concurrency tests remain unchanged and must pass in CI.
The expanded per-handler HTTP credential/denial matrix is not included
in this batch; additional HTTP acceptance evidence remains outstanding
before AUTHZ10, including Admin realm coverage. Local unit evidence
is not a substitute for database-backed testing.

After merge, all seven Trainer controllers (29 handlers, 58 operations
including aliases) have explicit authorization opt-in. Shared assignment
reads and collaboration routes remain for AUTHZ07. Full differential,
performance, staging and Beta acceptance are not established.
Rollback: revert this isolated batch.

### AUTHZ07.1–07.2 — Shared assignment reads and collaboration transitions

Base `951bae7fbb2b32ad24a37122f7d4b066f3d9c01c`, after #1648.
Begin Shared with assignment list/detail and relationship list/detail,
accept, decline, cancel and terminate: eight handlers, 16 operations
including v1 aliases. Use two feature-local participant admission
policies after DTO validation. Both ordinary roles remain eligible;
no trainer capability is granted by the transport policy. The existing
services and repositories remain authoritative for current participant
eligibility, trainer-filtered SQL pagination, participant/resource scope,
full/restricted privacy projections, invitation side, lifecycle and
transaction-time checks. Revoked trainers retain eligible historical
read and relationship cleanup rights. Termination still atomically
handles assignments, exercise copies and revocation.

Relationship creation remains unchanged: its existing self-invitation
400 precedes capability denial, requiring a separate parity review.
Do not introduce a new precedence rule implicitly. No core changes,
extra queries, schema, dependency, contract or global guard activation.

Policy/controller tests cover both ordinary roles, invalid realm and
policy rejection before service execution for all eight handlers.
Existing HTTP/PostgreSQL fixtures and concurrency regressions remain
required in CI; no new per-handler HTTP matrix is included. Full
differential and staging acceptance remain outstanding.
Rollback: revert this isolated batch.

### AUTHZ07.3–07.4 — Shared template library and share receipts

Base `4d83bbdd7e93a5da2954446151f4a8a526edfad1`, after #1649.
Opt in all six folder and eight workout-template handlers and the share
receipt list/revoke handlers (16 handlers, 32 operations including v1).
Use a single feature-local TemplateLibraryAuthorizationPolicy with distinct
existing library/sharing denial messages after DTO validation. Both ordinary
roles remain eligible. Pass only the authenticated ID to the service.
Current capability, owner-scoped queries, archive and revision rules, exact
reordering, exercise eligibility, share receipt scope and transactional
locks/invalidation remain authoritative and unchanged. No extra queries,
core, schema, dependencies, contract or global guard changes.

Defer share grant (relationship lookup precedes capability check) and
received content (deliberately concealed not-found semantics) pending
error-precedence parity review. Shared exercise mutations retain their
legacy ADMIN/global exercise authority and management lookup semantics;
do not replace them with the ordinary-realm adapter without a separate
review coordinated with Admin identity and permissions. Relationship
creation from the previous batch remains deferred.

Unit coverage exercises all 16 opted-in handlers, both ordinary roles,
invalid realm, policy denial and authenticated ID delegation. Existing
PostgreSQL integration and composition tests remain required in CI; no
expanded HTTP matrix is included. Global activation and final acceptance
remain outstanding. Rollback: revert this isolated batch.

### AUTHZ07.5–07.6 — Shared notification inbox and settings

Base `57f8eacdd0a97d0916320a3006beb28ed973af66`, after #1650.
Opt in all five USER inbox and two account settings handlers (14
operations including v1 aliases) via NotificationOwnerAuthorizationPolicy.
These routes are authenticated-owner contracts, not ordinary-role
capability admission. Preserve existing ordinary credential access to
the owner's resources, including legacy ADMIN-role accounts, without
granting privileged Admin authority. Existing authentication providers
remain responsible for session realm and active identity verification.

The policy receives only a frozen, validated authenticated ID. DTO
validation and cache-owner mismatch handling remain first; existing
inbox audience validation and fresh trainer capability checks retain
their precedence and behavior. SQL recipient and USER-scope predicates,
visibility, expiry, read mutations, settings consent and account-lock
transactions are unchanged. No extra queries, core, schema, dependency,
contract, delivery or global guard changes.

Owner-only identity reconciliation with the common principal adapter
remains required before AUTHZ09, as for Body Measurements. Unit coverage
includes all seven handlers, identity validation, owner fence and
audience precedence, policy rejection and scoped delegation. Existing
HTTP/PostgreSQL fixtures remain required in CI; no expanded HTTP matrix
is included. Final differential and staging acceptance remain open.
Rollback: revert this isolated batch.

### AUTHZ07.7–07.8 — Shared account and trainer applicant ownership

Base `88ad6c78d5deb0298429803f155c927ed007de03`, after #1651.
Opt in nine self-account handlers (profile, capabilities, locale,
workout preferences, initialization and avatar upload/delete) and
three trainer applicant handlers (read, submit, edit): 12 handlers,
24 operations including v1. Two feature-local owner identity policies
receive only a frozen UUID derived from the existing authenticated
identity after request validation. Retain legacy owner-only access,
including ordinary credentials of ADMIN-role accounts where previously
allowed, without granting any privileged administrative authority.
Trainer application mutations still require the existing fresh applicant
eligibility checks, verified email, ATHLETE role and no active trainer
profile. Do not broaden application eligibility.

Preserve account predicates, partial preference initialization,
avatar multipart limits, file validation, cleanup and replacement
transactions, owner projections, pending application CAS, uniqueness
and transactional outbox publication. No new transaction-time
eligibility guarantee is claimed for trainer application submission.
No extra queries, core, schema, dependency, contract or global guard
changes. Account deletion requests and session lifecycle remain
separate follow-up reviews.

Unit policy/controller coverage exercises all 12 handlers, malformed
identity, rejection before service delegation and minimal authenticated
ID projection. Existing HTTP/PostgreSQL and multipart regressions
remain required in CI; no new expanded HTTP matrix is included.
Owner-only reconciliation before AUTHZ09 remains required.
Rollback: revert this isolated batch.

### AUTHZ07.9–07.10 — Shared deletion intake and authenticated Auth routes

Base `cb859f6afcecd8239284c229c37f65ad34b51ef7`, after #1652.
Opt in deletion request receipt/intake, session list/revoke/sign-out
everywhere, and authenticated verification resend: six handlers,
12 operations including v1. Feature-local owner identity policies
receive only a validated, frozen authenticated ID. Preserve owner-only
semantics and existing authentication/session realm selection. Do not
pass confirmation fields, email, tokens or session metadata to policies.

Preserve the password-only intake restriction (#948), both quotas,
password verification, locked account/credential/factor rechecks and
idempotent receipt. Intake is not actual deletion. Preserve current
package/store session scope and safe projection; do not infer a new
purpose filter. Resend retains its route guard, account quota, verified
email conflict and sanitized mail failure handling. No public or Admin
Auth lifecycle changes, core/schema/dependency/contract changes or
global guard activation.

Policy/controller unit tests cover all six handlers, malformed identity,
minimal owner projection, denial before delegation and existing resend
conflict. Existing HTTP/PostgreSQL, Redis and MFA regressions remain
required in CI. No expanded HTTP matrix is included. Owner-only
reconciliation before AUTHZ09 remains required.
Rollback: revert this isolated batch.

### AUTHZ07.11–07.13 — Remaining Shared resource mutations and share content

Base `6af3dc4ed578ccca3116d565ef9c8f6516c69a4a`, after #1653.
Opt in exercise create/update/archive, relationship invitation creation,
and template share grant/content: six handlers, 12 operations including
v1. This completes explicit admission coverage of Shared handlers.

Exercise and invitation policies validate and project only the existing
authenticated actor ID and role. They do not grant exercise moderation,
Trainer capability or participant eligibility. Retain the existing
legacy role compatibility, including global exercise management only
where the core already permits it. Dedicated Admin-cookie authentication
remains separate. Current capability reads, scoped resource predicates,
locked write rechecks and exercise source/visibility rules are unchanged.
Invitation admission does not preempt the existing self-invitation error;
current participant capability, role direction, uniqueness and locked
creation remain authoritative.

Share grant and content use owner identity admission, not an early
ordinary-role capability denial. Preserve the relationship-first grant
lookup, recipient-only concealed content errors, revision, relationship,
exercise eligibility and transactional locks. No extra queries,
core/schema/dependency/contract or global guard changes.

Owner/actor admission must be reconciled with the common principal
before AUTHZ09; no new authority is conferred by these policies.
Existing PostgreSQL integration and concurrency tests remain required
in CI. New policy/controller unit tests cover authenticated actor
projection, invalid identity, delegation and denial. No expanded HTTP
matrix or final staging/differential acceptance is included.
Rollback: revert this isolated batch.

### AUTHZ07.14 — Remaining Public, Operational and Admin Auth classification

Base `51d30ccd1c391505b50ef8952b622bb410889b7f`, after #1654.
Reconcile the remaining 38 OpenAPI operations (20 handlers) and one
excluded metrics handler. The 244 previously opted-in operations are
not equivalent to the entire runtime authorization coverage. Classify
the remainder explicitly instead of adding broad permission grants.

| Category                    | Handlers | OpenAPI operations | Admission and retained authority                                                                                                                           |
| --------------------------- | -------: | -----------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public credential flows     |        9 |                 18 | Existing authentication Public metadata; registration, password proof, recovery/verification tokens, refresh/revoke and sign-out checks stay authoritative |
| Public avatar               |        1 |                  2 | Public metadata; current active-account avatar lookup                                                                                                      |
| Optional exercise catalogue |        4 |                  8 | Method-level Can.Anyone with unchanged optional authentication and visibility/relationship checks                                                          |
| Admin credential flows      |        2 |                  4 | Existing Public metadata; origin, selected browser sign-in/sign-out and credential checks                                                                  |
| Admin verified session      |        2 |                  4 | Existing dedicated provider, origin and purpose guards; no Anyone or Public override; separate explicit policy review required                             |
| Health                      |        2 |                  2 | Existing Public metadata; dependency and draining readiness checks                                                                                         |
| Internal metrics            |        1 |                  0 | Authentication Public metadata is not unrestricted telemetry; existing enable flag, token check and concealed 404, excluded from OpenAPI                   |

The installed authorization 1.0.0 route checker recognizes authentication
Public metadata. It treats method-level Can.Anyone as an authorization
admission declaration, not an authentication bypass. Only the four
optional catalogue methods gain this metadata, with no class-level
override, new guard or change to authentication, visibility or resource
queries. The existing public and credential-flow markers are not
duplicated. Metrics token checks are not moved into a user policy.

The four persisted Admin endpoint mixins (session read, revoke-all,
activity and TOTP) remain outside the registered production Admin
AuthenticationApiModule; existing integration test controllers exercise
them. Do not activate them or change the selected legacy browser
providers in this slice. Their cutover remains separately gated.
The two registered verified Admin session handlers retain the current
guards and require an explicit compatibility decision before AUTHZ09.
The test inventory pins leaf controller membership, effective
authentication and authorization metadata, session provider/guards,
HTTP methods, URI aliases and exact operation IDs. This is static
metadata/contract evidence, not full runtime parity or global
activation approval.

AUTHZ08 worker review, owner/actor principal reconciliation,
Admin session declarations, full global guard rehearsal and AUTHZ10
acceptance remain outstanding. No production authority, dependency,
schema, OpenAPI or global guard change. Rollback: revert this slice.

### AUTHZ07.15 — Registered Admin session self-service

Base `5d3c74b21e4caa9131a918e91871541ec5ca7da8`, after #1656.
Opt in the two registered verified Admin session handlers (four OpenAPI
operations, legacy and v1) through AdminSessionAuthorizationPolicy.
Keep the dedicated cookie provider, AdminOriginGuard and
AdminSessionPurposeGuard in their existing order; the local package
guard follows them. The common principal resolver requires request-local
cookie provenance and canonical provider-verified assurance. Self-service
admits only the existing verified Admin realm with legacy-password or
TOTP assurance. It is not an operator allowlist, business permission,
step-up grant or membership-v2 cutover.

Preserve the minimal session response and existing caller-scoped
Admin session revoke-all command, cookie clearing, status and cache
headers. No new database queries or transaction-time guarantees;
existing storage and authentication rules remain authoritative.
Public credential flows, pending-MFA sign-out and the unregistered
persisted Admin endpoint mixins are unchanged. No activation of #290,
#293, #294, #552 or membership authority. No schema, dependency,
OpenAPI, core or global guard changes.

Policy unit tests verify both existing assurances, guest/ordinary
denials and unsupported assurance/role rejection. Metadata tests pin
local guard ordering and the exact route declarations. Existing real
PostgreSQL Admin session/realm/MFA and revocation regressions remain
required in CI; no new expanded HTTP matrix. AUTHZ08, owner/actor
principal reconciliation, global guard double-execution prevention
and differential/staging acceptance remain open. Rollback: revert
this slice.

### AUTHZ08 — Worker system authority and execution-time boundaries

Reviewed base `132c05bf744bf9a8c0a927ad8cd50497a81af8b8` after
#1658. Related existing work: BW01–BW10, #569, #922, #923. The current
three notification schedules and two API maintenance schedules are
system work, not delegated user commands. No HTTP principal, session,
bearer token, role snapshot or arbitrary user-supplied job permission
is required to run a system batch. The process has only its configured
job capabilities; individual effects still need the existing persisted
source, eligibility, lifecycle and concurrency checks.

| Execution surface               | Current authority and execution checks                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notification outbox             | Validated committed event and deterministic key, current authoritative aggregate and recipient checks, row lock, attempt/lease fence, deduplicated atomic Inbox write      |
| Relationship and program events | Persisted transition actor/time, current participant and trainer capability/source eligibility, locked source and account rows                                             |
| Review events                   | Committed review or revocation fact; a historical reviewer losing permission does not invalidate the committed decision. Current applicant eligibility is checked          |
| Admin review-required fanout    | Current configured operator allowlist and active ADMIN accounts, pending application source and matching submitter; no business mutation or operator session impersonation |
| Email delivery                  | Current recipient, verified address, source eligibility, consent epoch, quiet hours, TTL and claim fence rechecked before send admission; no automatic resend of UNKNOWN   |
| Retention                       | Explicit off/preview/apply mode, read-only preview, bounded locked eligible candidates, transaction advisory lock, fresh recheck and atomic retirement marker              |
| API token/session cleanup       | System-owned expired-record maintenance, bounded batches and advisory lock                                                                                                 |
| API avatar orphan cleanup       | Aged keys and current reference recheck; filesystem/DB atomicity and multi-instance storage risks remain separate #921/#923                                                |

Do not re-authorize the original business mutation when delivering a
committed fact. In particular, a revoked reviewer's historical decision
is not a grant to perform another review. A notification is not evidence
of current resource access; the destination API must still authorize
its reads. Email admission rechecks the eligible destination before
external I/O, not a guarantee that consent cannot change after admission.
Existing worker delivery and retention policies remain unchanged.

The independent WorkerModule composition and one-shot entrypoint
remain test-only. They must never import ApiAuthorizationModule or
the vendor AuthorizationModule, resolve AuthorizationService or
AuthorizationGuard, or depend on AuthenticationRegistry. Extend the
existing PostgreSQL composition checks for both independent worker
contexts, including when API-only composition is present simultaneously.
The HTTP context must still resolve its own authentication registry
and authorization service. Existing notification module boundary tests
pin private providers and no HTTP controllers or exports.

Future genuinely delegated commands (including user-requested exports
or long-running mutations) are not covered by current system batches.
Before introducing one, require an explicit typed job-specific actor
and resource reference, current account/capability/resource authorization
at execution and again at the authoritative write boundary as needed,
scoped effect/idempotency, expiry and sanitized failure/audit evidence.
Never serialize bearer tokens, cookies, passwords or stale permission
snapshots as authority. No generic system superuser, synthetic HTTP
context or fallback grant. A separate approved design and tests are
required; no delegated job type or new service principal framework is
introduced here.

Existing PostgreSQL tests cover stale fences, recipient revocation,
source mismatches, obsolete transitions, consent revocation and
retention replay prevention. This slice adds composition isolation
assertions only; it does not claim new database or external-delivery
parity evidence beyond CI. Production process credentials, least-
privilege database grants, independent deployment, capacity and
shutdown/recovery acceptance remain under existing BW gates. No new
dependency, runtime behavior, job flag, schema, contract, production
activation or global authorization change. Rollback: revert tests
and inventory additions.

### AUTHZ09.1 — Principal reconciliation foundation (no cutover)

Base `7cd107d2e16030c3ab3c1af37e0b6faf0b5460d2`, after #1662.
The original strict ordinary principal accepts ATHLETE/TRAINER only.
Existing authenticated-owner routes and the remaining exercise and
invitation actor contracts intentionally retain the legacy ordinary
ADMIN-role account where the core already permits access. This is
not a dedicated Admin cookie or a new privilege.

Extract common immutable owner (UUID only) and actor (UUID and existing
role only) projections. Reuse them in body measurements, account and
deletion requests, authenticated Auth self-service, notifications,
trainer applications, exercise mutations, invitations and share
grant/content. Keep all existing feature policies, controller inputs,
post-validation call positions, errors and repository/service authority.
No credential, email, role claim or resource body is a new permission
source. The projection functions validate identity shape only; they
are not authentication and must receive provider-established identity.

The ordinary account reader reuses the existing session/transport/realm
validation and distinguishes ordinary ATHLETE/TRAINER from
ordinary-legacy-admin. The latter is intentionally outside the strict
HttpAuthorizationPrincipal union: the existing strict resolver still
rejects it, and the dedicated Admin reader still requires cookie evidence.
No global policy accepts the compatibility category. No existing
owner/actor handler switches to a different request identity source in
this slice. This avoids premature changes in error precedence, optional
authentication or legacy access while preparing explicit route-scoped
admission for subsequent review.

Before AUTHZ09 activation, reconcile route-scoped compatibility admission
and post-DTO policy execution with the global guard; do not introduce
class-wide Anyone overrides, preempt owner conflict/validation errors,
execute policies twice or broadly admit ADMIN to the ordinary realm.
The global guard remains false. New tests cover common projections,
legacy identity distinction and preservation of strict denial. Existing
real-cookie/JWT, dedicated Admin, owner isolation and database acceptance
remain required in CI. No new expanded HTTP matrix or global rehearsal
in this slice. No core/schema/dependency/API changes. Rollback: revert
this bounded refactor.

### AUTHZ09.2 — Explicit route execution declarations (no cutover)

Base `bc88b82808a438df89dc1ca78364dc59045e8028`, after #1663.
Declare existing post-validation policy execution at method level with
`AuthorizeAfterValidation`. This metadata is descriptive only; no guard
consumes it and no permission, authentication bypass or deferred grant
is created. The existing explicit authorization calls, errors, DTO and
owner-fence ordering remain unchanged.

| Existing execution category                                   | Handlers |
| ------------------------------------------------------------- | -------: |
| Local package authorization guard                             |        6 |
| Post-validation strict ordinary principal                     |       73 |
| Post-validation ordinary owner identity                       |       33 |
| Post-validation ordinary actor identity                       |        4 |
| Post-validation verified Admin principal                      |        8 |
| Optional-auth catalogue                                       |        4 |
| Public/auth/operational metadata (including internal metrics) |       15 |
| Total                                                         |      143 |

Add 118 method-level declarations. Keep the six local guard declarations,
four optional-auth Anyone declarations and existing Public metadata.
The compatibility owner/actor declarations do not admit legacy ordinary
ADMIN identities into the strict resolver or privileged Admin realm.
The public operational classification does not override the metrics
configuration/token gate.

The inventory test walks the registered audience leaf modules, Health
and the excluded internal metrics controller. It rejects missing or
overlapping categories, class-level authorization overrides and local
guard/declaration mismatches. It reconciles all 282 OpenAPI method/path
operations using effective method or controller URI version metadata,
and the single excluded metrics handler. The counts are a reviewed
baseline, not an automatically expanding allowlist. This is metadata
and contract evidence, not proof of actual runtime authorization
execution; the existing policy/controller and real PostgreSQL tests
remain authoritative for those effects.

AUTHZ09.3 must review how a global declaration guard composes with
existing local authorization and authentication before activation.
Preserve post-validation errors, Admin origin/purpose order and exactly
once policy execution. No global guard or interceptor change, no new
permission, no schema/dependency/OpenAPI changes. Global activation
requires separate owner GO after differential and staging evidence.
Rollback: revert this isolated metadata/test/docs slice.

### AUTHZ09.3 — Candidate declaration gate (unregistered)

Base `83aed461f1b26478cbc8d462be05ee8c5546dad1`, after #1664.
The vendor 1.0.0 global AuthorizationGuard evaluates policies before
parameter pipes and before route-local Admin origin/purpose guards.
Simply setting globalGuard true would deny the 118 post-validation
handlers without Can metadata and would repeat the six local policy
guards. Adding broad Anyone overrides would hide missing declarations.

Prepare an independent AuthorizationDeclarationGuard as a structural
deny-by-default candidate. It rejects unsupported contexts, absent,
conflicting or invalid declarations, class-level authorization overrides,
incorrect optional-auth combinations, deferred realm mismatches and
missing or repeated local package guards. The full existing inventory
must classify correctly through this same function.

The candidate is intentionally unregistered. It does not resolve
credentials or invoke a policy. A valid declaration is not authorization
to access a resource: the existing authentication guard, local guards,
DTO validation, explicit handler policies and core checks remain
authoritative. No change to ApiAuthorizationModule, global providers,
configuration or business logic. The vendor global guard remains false.

Isolated Nest HTTP fixtures register the candidate only in the test
application. Verify an undeclared authenticated handler denies,
public/optional routes retain authentication semantics, the local
policy runs once, malformed DTO input precedes deferred authorization,
and existing owner-only legacy ADMIN compatibility does not broaden
strict principal admission. Structural tests cover conflicting and
invalid declarations. This does not prove every handler actually
executes its declared policy: metadata alone cannot detect a removed
handler authorization call. That requires execution evidence and
negative regression coverage. Do not treat this candidate as a complete
replacement for the vendor's policy guard.

Before activation, require real AppModule differential tests, Admin
origin/purpose and credential parity, exact runtime execution checks,
worker isolation, performance and staging acceptance, plus separate
owner approval. No dependency, schema, OpenAPI or production changes.
Rollback: revert this isolated candidate/test/docs slice.

### AUTHZ09.4a — Real AppModule declaration rehearsal parity

Base `6c4ed3e6471f0b25d19e44f4913f75797b5e64b6`, after #1665.
Run the existing real PostgreSQL foundation acceptance suite in two
separate application contexts, baseline and candidate declaration gate.
Both execute the same established realm and Admin business assertions.
The candidate is registered only in the test application before init;
production composition and vendor globalGuard remain unchanged.
Use existing disposable test database and fixture cleanup requirements.
The existing throttler override remains in the test fixture; this is
not a claim of rate-limit or load parity.

Add representative public health, optional catalog, authenticated
self-profile, DTO validation and owner-fence conflict assertions for
both modes and existing URI aliases where applicable. Verify successful
self-profile reads invoke the existing owner policy exactly once and
the candidate gate runs once only in the rehearsal context. Keep
existing authorization, error envelope, cache and request-ID checks.
No policy, controller, core, schema, dependency or contract changes.

This is paired expected-behavior evidence, not exhaustive byte-for-byte
differential comparison of every response or all 282 operations.
The expanded execution/negative coverage, vendor interceptor
differential regression, actual staging/performance evidence and
separate owner cutover approval remain open. The new database-backed
suite must pass CI; local unit and compile checks do not establish
PostgreSQL parity. Rollback: revert this test/docs slice.

### AUTHZ09.4b — Policy execution and HTTP error mapping

Run the [foundation suite](../../apps/api/test/integration/auth/authorization-foundation.integration.e2e-spec.ts)
with a disposable loopback PostgreSQL test database using
`pnpm --filter @ovranto/api test:e2e authorization-foundation`.
Both the current AppModule and the declaration rehearsal run the same
assertions. Neither mode enables the vendor global guard.

For each paired request the [comparison helper](../../apps/api/test/integration/auth/authorization-http-parity.ts)
first uses the actual global error interceptor, then delegates directly
to the next handler for one request in the same test app. The helper checks
that Nest registered exactly one instance, verifies whether the request
reached it and restores the spy after each pair. It compares status, body,
content type and cache policy. Error responses must have `no-store`, a
matching request ID header and an ISO timestamp. Only the per-request ID
and timestamp are normalized. No successful write is replayed.

| Boundary                 | Evidence in both app modes                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public and optional      | Live health and anonymous exercise catalogue reads retain their response.                                                                                                                 |
| Ordinary owner and actor | Profile reads pass only the owner ID. Exercise archive rejects malformed IDs before actor policy execution and missing IDs after one check.                                               |
| Athlete                  | A completed workout export succeeds for its owner. A different athlete gets 404. Guest access and malformed IDs stop before the read policy.                                              |
| Trainer                  | Approval enables overview access with a pre-existing session. A missing client stays out of scope. After revocation both existing cookie and bearer credentials receive 403.              |
| Admin local guard        | Ordinary credentials and foreign origins stop before the session policy. A verified Admin session invokes it once.                                                                        |
| Admin deferred           | Invalid query and stale inbox owner precede policy execution. A current operator grant changes the result from 403 to 200. Revocation of the session stops the request before the policy. |

Both URI forms are exercised where supported. The successful Trainer
overview has a moving time window, so it is checked separately. A test-only
route exercises actual service denials with the mapper enabled and verifies
the complete 401 and 403 response shapes. The suite retains the existing
throttler override.

This sample does not prove execution for all 282 OpenAPI operations,
successful mutation effects, multi-instance behavior or performance.
Complete the remaining execution and rollout evidence, including staging
and rollback rehearsal, before requesting a global switch. Reverting this
test and documentation change leaves runtime behavior unchanged.

### AUTHZ09.4c — Personal workout mutation parity

Extend the existing real AppModule/PostgreSQL foundation suite in baseline
and candidate declaration-rehearsal modes. Exercise both neutral and v1
routes with cookie and bearer credentials. Check that guest and invalid
DTO requests stop before the corresponding creation/edit policy, and that
a foreign athlete reaches the edit policy but cannot change the owner's
workout. Compare deterministic denied responses across the vendor error
interceptor boundary.

For successful creation and editing, assert exact policy arguments and
persisted ownership, title, status, exercise and set data. Explicitly retry
creation with the same idempotency key and body, checking the returned ID
and database row count. Do not replay successful edits for interceptor
comparison. Use isolated fixtures and remove them after the test.

This is a bounded manual workout creation/edit sample, not exhaustive
mutation, concurrent retry, lifecycle, multi-instance, or performance
evidence. The vendor global guard remains disabled. Staging rehearsal,
rollback evidence, and owner approval remain required before cutover.
Rollback: revert the test and documentation changes.

### AUTHZ09.4d–4e — Workout lifecycle, set revision and creation conflict parity

Extend AUTHZ09.4c in both existing AppModule modes and both URI forms.
Use fresh planned workouts with a pending set and a separate cancellation
fixture. Verify the real lifecycle and edit policies receive the exact
authenticated principal once per eligible request. Exercise guest/invalid
input, foreign athlete denial, owner start, premature completion denial,
set completion, stale revision conflict, successful completion, terminal
transition denial and cancellation. Verify persisted ownership, states,
timestamps and the complete set row after a stale revision attempt.
A reused creation key with a changed payload must return 409 without
creating a second workout or changing the original.

Only replay deterministic rejected requests through the interceptor
comparison helper; successful mutations run once. The existing rate-limit
override and loopback disposable database restriction remain. This batch
does not establish exhaustive domain coverage, simultaneous-request
behavior, multi-instance performance or staging acceptance. No runtime
guard, schema, OpenAPI, dependencies or deployment changes.
Rollback: revert the test and documentation slice.

### AUTHZ09.4f–4g — Trainer program and Shared settings mutation parity

Exercise program creation and archive in the existing baseline and
declaration rehearsal modes, for both URI forms. Check guest and invalid
input rejection before policy execution, current Trainer approval with
pre-existing credentials, isolation from another approved Trainer,
persistent draft creation and archival, repeat archive conflict, and
write denial after revocation with the same cookie and bearer credentials.
Inspect database ownership, versions, and row count after rejected writes.

Exercise notification settings PATCH with both credential types and URI
forms. Verify guest, invalid DTO and stale account-owner fences precede
the policy, exact owner identity on successful PATCH, and unchanged
foreign account settings. Compare deterministic rejected requests across
the error interceptor; do not replay successful writes.

This covers representative Trainer CRUD and Shared settings operations,
not all nested program mutations, assignment/publication, Inbox, Admin
writes or concurrent requests. No production composition, schema,
contract, dependency or deployment change. Global guard stays disabled.
Rollback: revert the test and documentation slice.

### AUTHZ09.4h–4j — Program publication, assignments and Inbox mutation parity

In both existing real AppModule modes and URI forms, exercise a valid
program draft with a workout, exercise and set. Check guest and invalid
input precedence, foreign approved Trainer rejection, assignment before
publication denial, owner publication, repeated publication conflict,
assignment creation and duplicate rejection, foreign cancellation
denial, owner cancellation and repeated cancellation conflict. Assert
the persisted version, program, assignment, ownership and two outbox
events for the successful assignment transitions.

For Shared Inbox, check mark-read and read-all with current credentials,
invalid ID and stale owner fences, foreign recipient and ADMIN scope
rejection, exact owner policy calls and persisted read timestamps. The
bulk update must leave foreign and ADMIN rows unchanged and preserve
previously read timestamps.

Only deterministic denied requests are replayed for interceptor parity.
This batch does not prove reviewed publication success, every assignment
transition, outbox delivery, concurrency, performance or Admin write
acceptance. The vendor global guard remains disabled; no runtime,
schema, contract, dependency or deployment changes. Rollback: revert
the test and documentation slice.

### AUTHZ09.4k–4m — Admin write and session isolation parity

Extend the existing Admin denial matrix with actual successful trainer
approval, rejection and revocation, checking the current operator
allowlist on the same session, validation and origin precedence, exact
policy execution, persisted application/profile state and outbox events.
Repeat revocation with a different reason must not alter the winning
decision.

Exercise Admin Inbox mark-read and read-all with a pending application,
foreign-recipient rejection and withdrawal/reinstatement of operator
authority. Assert that denied writes leave rows unchanged, and bulk
mark-read preserves the existing timestamp and foreign recipient.

For Admin session revoke-all, use two real admin-purpose session
fixtures per URI form. Deny ordinary cookie, bearer and foreign origin
before the policy; successful revocation removes both caller Admin
sessions, but not their ordinary cookie, bearer or another Admin's
session. Check the exact route-local policy argument.

Both AppModule modes and URI forms are tested; only deterministic
denials are replayed across the error interceptor. These fixtures use
legacy password-assurance Admin sessions and the current operator
allowlist; they do not prove persisted membership-v2 or TOTP cutover,
cross-account step-up (#293), concurrency or performance. The vendor
global guard remains disabled. Rollback: revert this test/docs slice.

### AUTHZ09.4n–4o — Real MFA assurance and dormant authority isolation

In both real AppModule foundation modes, enroll a disposable Admin using
the existing internal enrollment service, complete a real challenge-v1
TOTP proof, and verify both URI forms. Pending/rotated cookies must fail
before policy execution; the verified cookie must project exactly the
provider-issued TOTP assurance. Console eligibility remains separate from
operator Inbox permission when the allowlist is withdrawn. Neither Admin
cookie transport nor its token renamed as an ordinary cookie may enter
the ordinary account realm.

Independently enroll a second disposable account with an active persisted
SUPER_ADMIN membership and obtain a genuine membership-v2 TOTP proof
through the unregistered internal challenge service. The current live
Admin HTTP routes must reject it even with an allowlist entry. This is
negative isolation evidence, not a membership-v2 browser cutover.
Complete a genuine challenge-v1 recovery proof and assert that recovery
credentials and the invalidated earlier TOTP credential cannot authorize
normal Admin routes. Test keyring and allowlist are restored in finally.

Existing dedicated membership-v2 browser, enrollment and transaction
suites remain the owners of their respective positive acceptance evidence.
No new live MFA routes, global guard, permission source, schema, contract,
dependency or deployment change. This is not performance, multi-instance,
cross-account step-up or staging acceptance. Rollback: revert test/docs.
