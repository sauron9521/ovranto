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
pnpm --filter @ovranto/api test src/common/authorization/test/authorization-poc.spec.ts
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
added. Local PostgreSQL is unavailable and Docker is inactive; the fixture
is typechecked but execution remains pending in disposable GitHub CI.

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

No AUTHZ stage is marked complete on the basis of this fixture.
