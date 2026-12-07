# API end-to-end and integration tests

The test root is `apps/api/test/`.

- `e2e/<module>/` — HTTP-level suites grouped by feature (`auth`, `body-measurements`, `exercises`, `trainer-athletes`, `users`, `workout-analytics`, `workouts`).
- `integration/<module>/` — database/provider suites grouped by feature (`auth`, `exercises`, `training-programs`, `users`, `workouts`).
- `e2e/common/` and `integration/common/` — cross-cutting HTTP security, rate limiting and principal isolation.
- `e2e/infra/` and `integration/infra/` — bootstrap, health, observability, OpenAPI and database index checks.
- `utility/` — shared fixtures and guarded disposable test database setup.
- The two root-level `*.test.mjs` files are invoked directly by CI/scripts and remain at their original paths.

Vitest discovers nested `test/**/*.e2e-spec.ts`; `fileParallelism: false` preserves the existing test concurrency policy.

The persisted Admin MFA integration suite uses the local `openssl` executable
to generate a temporary loopback HTTPS certificate. Its HTTP clients trust
that certificate explicitly. No system trust store changes are required.
The Next.js rewrite scenario also requires the Admin workspace dependencies
and runs a temporary copy of the Admin project with its existing configuration.

The Admin Chromium CI job opts in to the browser scenario with
`OVRANTO_ADMIN_MFA_CHROMIUM=1`. From the repository root, with the disposable
database configured and the Admin workspace's Playwright Chromium installed:

```sh
OVRANTO_ADMIN_MFA_CHROMIUM=1 pnpm --filter @ovranto/api test:e2e persisted-admin-mfa-challenge.integration -t "Chromium completes"
```

## Runtime NestJS dependency-injection smoke (E14 / #664)

`e2e/infra/app.e2e-spec.ts` reuses its existing **real AppModule bootstrap**
(`Test.createTestingModule`, `compile()`, `app.init()`). After the
application starts, it resolves representative providers with
`app.select(OwnerModule).get(Provider, { strict: true })` in all nine feature
module scopes, and checks the Prisma, rate-limit storage and audit
infrastructure modules. Because Prisma 7 exposes a proxied client,
`PrismaService` is checked by its scoped/global singleton identity and
`$transaction` method rather than `instanceof`. Global `ConfigService`
resolution is checked without reading or logging configuration secrets.

The test adds no second application instance, mocks or database writes.
It complements the AST architecture checks, but it is a smoke test rather
than an exhaustive check of every dynamic injection token or lifecycle.
Run it only with the normal isolated API E2E environment and disposable
`*_test` PostgreSQL database; CI already includes the suite.

## Legacy inventory integrity

`../migration-source-inventory.json` is a **frozen record of original imported paths**, not a file layout manifest. Never rewrite it simply to move tests. `relocations.json` maps an original path to its new physical test location for `scripts/api-migration-readiness.mjs`. Every mapping must be under `test/`, unique, safe and refer to an actual historical test path.

After moving a test, update its relative imports and this map, then run:

```sh
pnpm exec vitest run --config vitest.config.mts scripts/api-migration-readiness.test.mjs
pnpm --filter @ovranto/api typecheck:e2e
pnpm --filter @ovranto/api test:e2e
```

Use the disposable `*_test` database described by `apps/api/.env.test.example`. Never run a test migration against an operational database.
