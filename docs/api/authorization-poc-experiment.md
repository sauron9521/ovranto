# AUTHZ02 — isolated authorization experiment

- Tracking: [#1608](https://github.com/sauron9521/ovranto/issues/1608).
- Base: `8d919b9f6059011f8d306094e2451225a7ad49b6`.
- Status: experiment only; no production adoption or merge GO.
- Candidate: exact `@nestjs/authorization@1.0.0`, development dependency.
  The published ESM package requires Node >=20.19 and Nest 12 peers.
  The lockfile resolves Nest 12.6.3, authentication 1.0.0 and RxJS 7.8.2.

The isolated HTTP fixture uses the real AuthenticationModule and
AuthorizationModule with globalGuard disabled and a synthetic test-only
credential provider. No application module, persisted state, API contract,
existing guard, or deployment configuration is changed.

## Reproduce

```bash
pnpm install --frozen-lockfile
pnpm --filter @ovranto/api test authorization-poc authorization-principal-poc authorization-rbac-poc authorization-admin-poc authorization-relationship-poc authorization-exercise-poc authorization-events-poc
```

The first 20 tests cover authenticated and guest requests, controller and
method policy conjunction, wrong realm, explicit public/anyone overrides,
optional authentication, absence of global authorization on a legacy route,
deny-by-default on a guarded undeclared route, service authorization,
and preservation of an unrelated 404. These are fixture observations,
not proof of parity for real OVRANTO sessions, resources, or production.

## Principal and guard-order extension

The next slice adds the existing OVRANTO SessionAuth and JwtAuth providers,
real signed JWTs and real session cookies using the package's in-memory
stores. The account facade is a disposable in-memory double, not the
Prisma repository. The candidate policy delegates to the existing
deriveAccountCapabilities function and reads a fresh fixture snapshot.

The fixture checks conflicting token roles, revoked sessions, deleted
accounts, legacy Trainer compatibility, explicit Trainer revocation,
ordinary Admin denial, Admin-purpose cookie rejection and the existing
AdminSessionPurposeGuard's rejection of ordinary Admin credentials.
The real ApiExceptionFilter preserves the 401/403/404 envelope, request ID
and no-store header. Guard and service denial events receive a minimal
id/role projection rather than the complete user object.
A separate route-local fixture checks startup failure for misordered
guards and an unregistered policy, and successful correctly ordered guards.

These observations do not establish real Admin provider ordering,
PostgreSQL authorization, transaction-time enforcement or SQL parity.

## RBAC, membership fences and resource parity extension

The experiment now compares AuthorizationService decisions against actual
RolesGuard and PermissionsGuard behavior for method overrides, cumulative
Admin requirements, operator allowlist parsing and malformed requirements.
Do not mechanically translate overriding Roles metadata into class and method
Can decorators. Legacy role checks are not proof of an Admin browser session.

A separate, test-only membership-v2 policy delegates to the existing
permitsPersistedAdminSession predicate with exact session identity. It checks
demotion, absent membership, epoch changes, authentication invalidation,
pending or recovery MFA, expired sessions and unknown permissions. This
does not activate membership-v2 or establish database-lock provenance.

Relationship and exercise tests use the actual services, existing domain
predicates and repository doubles. Candidate permission decisions cannot
replace scoped reads. Revoked Trainer approval must preserve restricted
relationship history while denying full contact details. Keep the same
visibility, active relationship, unrevoked grant and archived predicates
in database queries. Unknown and foreign resources retain 404. A boolean
policy verdict alone cannot preserve the difference between a hidden 404
and a forbidden 403; domain exceptions and scoped lookup behavior remain
authoritative. Do not add a redundant guard database read just to wrap an
existing service check.

These fixtures exercise pure policy behavior and repository-call contracts,
not PostgreSQL execution, actual concurrent revocation, real Admin cookie
authentication or transaction safety. The candidate has no production
imports. Real database and performance evidence remain separate gates.

## Denial telemetry and performance extension

The package emits raw user and ability arguments on both its local observable
and the process-wide diagnostics channel. Successful authorize calls and
boolean can decisions emit no denial. A fixture maps a known trusted Admin
boundary to the existing AdminAuditLogger and verifies pseudonymized output.
Never subscribe a generic raw event logger or infer Admin session authority
from a policy name. The fixture is not a durable audit trail and does not
replace transaction-level Admin audit records or command-specific auditing.
Keep capability arguments minimal; a sanitized downstream sink cannot undo
raw diagnostic publication.

A warm in-process benchmark alternates 20 batches of 500 direct asynchronous
policy checks and library can calls. An initial local observation was 0.15
microseconds per direct check versus 0.95 microseconds per library check
(median batch average, not HTTP p95). This is diagnostic only; no noisy
latency assertion and no production capacity claim.

The new PostgreSQL integration fixture composes the real AppModule with
test-only baseline/candidate routes and the existing capability reader,
real persisted cookie and JWT credentials. It asserts equal positive
driver-call counts inside the capability read boundary, one capability
lookup per request, and denial after persisted Trainer or session revocation.
Authentication SQL is outside this measured scope. It uses the existing
test database guard plus a loopback-only constraint. No production route is
added. Local PostgreSQL is unavailable and Docker is inactive. The original
three integration cases passed in disposable GitHub CI (see evidence below).

## AUTHZ02.7 — decision proposal (2026-12-11)

### Verified evidence

The immutable experiment commit
`90874ee90c36cffc4d5c2cb92cbc713286af5b07` passed
[CI](https://github.com/sauron9521/ovranto/actions/runs/48817287710)
and [Web / Integration E2E](https://github.com/sauron9521/ovranto/actions/runs/48817287633).
The [PostgreSQL shard 1](https://github.com/sauron9521/ovranto/actions/runs/48817287710/job/150096678589)
log explicitly records all three original authorization integration tests
passing. The two API shards ran 1,039 passing tests, two skipped. CI passed
the existing dependency audit thresholds. A separate full lockfile audit
on December 11 reported eight advisories (two low, five moderate, one high;
no critical); none named the candidate package. Production audit reported
five moderate advisories. This is point-in-time evidence, not a claim of
a vulnerability-free dependency graph.

The checked-in OpenAPI at the current base has 222 paths, 282 operations,
140 neutral/v1 pairs with matching operation-level security metadata, and
two neutral-only health operations. There are 42 undeclared-security
operations and 28 Admin-cookie operations. The additional pair since
AUTHZ01.2 is GET /admin/dashboard/metrics and its v1 alias. The route-local
AdminDashboardMetricsGuard runs after explicit Admin authentication.
Metadata equality still does not prove complete runtime authorization parity.

This revision extends the real-app fixture with two additional cases:
route-local AuthorizationGuard after the actual ordinary/Admin credential
chain, including a synthetic legacy Admin password-only cookie, and a
fresh locked capability read after a previously allowed preflight becomes
stale. These cases are locally typechecked, not yet runtime-verified.
They do not demonstrate TOTP proof, membership-v2 activation, or a
concurrent write/revocation schedule.

### Alternatives and recommendation

| Alternative                       | Decision rationale                                                                                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Retain current implementation     | Safe fallback; existing behavior, SQL and transaction invariants remain authoritative. No dependency or global interceptor change.                                                                           |
| Official Nest authorization 1.0.0 | Preferred candidate for bounded adoption: typed policy dispatch and Nest integration, demonstrated compatibility in the PoC. Requires explicit owner approval, route-specific parity and controlled rollout. |
| CASL                              | Not selected for this migration. Adds another policy model; no comparable runtime evidence or demonstrated unmet requirement. Reconsider only if the selected candidate cannot meet acceptance criteria.     |

Recommend a **conditional GO for an AUTHZ03 foundation proposal**, not
runtime activation. Keep the experiment draft separate; no merge of the
experiment as a whole. The owner must approve production dependency
adoption explicitly after review. Until then keep AUTHZ01 and AUTHZ02
program gates open, existing guards authoritative, and Beta decisions
independent of the optional package.

### Proposed AUTHZ03 design

- Pin the evaluated version, keep globalGuard false, and use a minimal
  typed principal at the HTTP boundary. Admin realm/session provenance
  comes from the authenticated provider and existing purpose/assurance
  guards, not the user role or a header supplied by the caller.
- Use policies owned by their feature, calling existing pure domain
  decisions. Service policy checks must not add redundant database reads.
  Never move ownership or transaction-time authorization out of SQL.
- AuthorizationModule also installs a global error interceptor even when
  its guard is disabled. Test both migrated and untouched error envelopes,
  route registration, and DI composition before introducing it at runtime.
- Prefer explicit call-site audit and bounded reason/permission labels.
  Never forward raw diagnostics channel events, user payloads, tokens,
  session records, transaction objects or arbitrary ability arguments.
- Start with a foundation-only PR; then a separately reviewed bounded
  Admin read slice consistent with AUTHZ04 and existing Admin rollout
  gates. Continue Athlete, Trainer, Shared/Public and Worker in the
  approved order. No new permission vocabulary or authority migration.
- Rollback must be a clean revert of an isolated adoption slice to the
  existing guards and service checks, with no schema/data change.
  Re-run exact-head CI, API contract and relevant negative tests.
  Do not use automatic fallback that grants on policy errors.
- Before broader rollout, obtain a representative paired HTTP latency
  measurement and query counts, and verify race/TOCTOU, Admin MFA,
  authorization failures and rollback. No global authorization until all
  effective registered routes have been classified and owner approves.

Use the current single-agent GitHub Flow; prior Registry claims and
historical worktrees are not part of this experiment. Retain DISK06
as separate local maintenance. Do not activate staging or production.

## Remaining decision gates

- Complete AUTHZ01 route/principal reconciliation, including legacy/v1 aliases
  and Admin dashboard metrics added after the original inventory.
- Verify exact production module guard ordering and existing API error filter,
  including the package's globally registered AuthorizationErrorInterceptor.
- Check persisted principal, admin realm isolation, fresh permissions,
  MFA, scoped SQL, revocation and transaction-time enforcement against real
  PostgreSQL tests. Do not replace existing resource checks with guard lookups.
- Verify startup diagnostics, sanitized denial events, advisories, query counts,
  latency and rollback. The package denial events include raw user and args;
  do not log or forward entire events.
- Record the final ADR and explicit owner GO before production integration.
  Keep the experiment branch separate and transfer only reviewed slices.

No AUTHZ program gate is marked complete on the basis of these fixtures alone.
