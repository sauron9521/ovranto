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
