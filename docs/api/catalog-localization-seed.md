# Reference catalog localization seed

Refs #1610, #285, #308, #296.

The existing Prisma seed owns 77 global exercises, 18 muscle groups and 28
equipment items. A freshly migrated disposable database receives 154 exercise,
36 muscle and 56 equipment translation rows (246 total), in `uk` and `en`.
Exercise translations include names, descriptions and instructions. English
base names remain canonical; new exercises get English descriptions and
instructions as canonical fallbacks. Stable slugs and existing IDs are retained.

The seed inserts missing translation rows only, never overwrites existing
editorial rows (including partial rows), changes existing base values or
relations, or reactivates archived entries. It skips archived and non-global
slug collisions. The summary reports inserted rows, skipped exercises and
incomplete exercise translations. An incomplete row is editorial work, not
permission to overwrite it. The initial exercise copy requires content review
before public release.

Run the existing migrate/seed workflow only with an explicitly authorized
database. For this acceptance, use a disposable PostgreSQL 17 database with
both URLs equal, a loopback endpoint, a run-owned database ending in `_test`
and `NODE_ENV=test`. Do not run this acceptance against staging or production.
Test-only partial translations, archived and custom collision scenarios are
created inside rollback transactions by the integration suite; the reference
seed does not create synthetic accounts or intentionally incomplete rows.

```sh
pnpm --filter @ovranto/api db:migrate:deploy
pnpm --filter @ovranto/api db:seed
pnpm --filter @ovranto/api db:seed
pnpm --filter @ovranto/api test:e2e catalog-seed.integration
```

The first run on a fresh database should insert 246 translations and the second
should insert zero. API locale selection, localized search, permissions and
Admin editing/preview require separate HTTP and UI acceptance under #308,
#296 and #332. No new API contract, dependency or Prisma migration is required.

See [NestJS internationalization evaluation](internationalization-evaluation.md) for the conditional API locale adapter decision and acceptance gates.
