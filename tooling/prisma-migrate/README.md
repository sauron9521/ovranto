# Prisma migration packaging workspace

This private tooling workspace exists solely to install and deploy the
production dependency closure of the Prisma CLI for the API migration image.
It is not a new application or shared runtime package. Do not import it from
API or client code. Keep the exact CLI version aligned with the API's
resolved Prisma CLI, Client and adapter versions; update the contract test
and the scoped security override when reviewing a coordinated Prisma upgrade.

The deploy-only config deliberately omits seed and dotenv loading. The image
copies the canonical API schemas and migration SQL directly, never duplicates
or rewrites migration history. Its command and config path remain the same
as the previous image. Supply DATABASE_URL externally using the existing
approved one-shot migration flow. Development generation, seed and membership
administration continue to use the API's own config and tools, not this image.

`@prisma/config@7.10.1>effect` is pinned to 3.22.1 in the root workspace as a
temporary targeted remediation for GHSA-7589-6fvf-x4pw. The upstream exact
dependency was 3.20.0. The override applies to this CLI version in both
development and migration builds; preserve the frozen lockfile and remove
the override after an independently reviewed upstream fix. It does not
replace Prisma's native engines or establish that every CLI subcomponent is
vulnerability-free.

The scoped `prisma@7.10.1>mysql2` override temporarily resolves mysql2 to
3.27.0 for the dependency audit findings (including GHSA-f763-mv98-7rv9).
The exact Prisma CLI, PostgreSQL adapter, native engine and migration history
remain unchanged. Remove the override after a separately reviewed upstream
update resolves the advisory. The migration application uses PostgreSQL;
the compatibility check loads the MySQL driver without connecting to a database.

The image remains an explicit, nonroot, forward-only migration operation.
It is not a seed, development, generic shell-tooling or application-runtime
image. Existing signed images and rollback receipts remain unchanged.
