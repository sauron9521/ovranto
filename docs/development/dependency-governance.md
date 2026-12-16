# Dependency update review

Dependabot proposes changes; the repository owner reviews and merges them.
Do not merge a stale or failing dependency PR merely because its version
change is small. Rebuild the lockfile against current main and keep the
required CI, security audit, contract and affected-consumer checks enabled.

## Runtime compatibility

- Keep NestJS core packages aligned. Review authentication independently
  when session, token or cookie semantics change.
- Keep Expo runtime modules aligned with the SDK compatibility matrix.
  Run the dependency check, Expo Doctor, Mobile tests and Metro exports.
  A passing JavaScript export does not replace native build or on-device
  testing. Do not suppress duplicate React warnings. Native releases
  require device acceptance, including persisted offline draft upgrades.
- Review dependency compatibility guards at each relevant SDK/toolchain
  upgrade and whenever a security advisory affects a guarded version.
  Do not globally ignore dependency security findings.

## PostgreSQL major upgrades

The current Compose baseline is PostgreSQL 17. Dependabot may propose
same-major maintenance and digest updates; major tag upgrades are
excluded from routine Compose version proposals. This guard is not a
migration mechanism or a substitute for vulnerability monitoring.

The PostgreSQL 17-to-19 proposal (#1215) is deferred. A failed disposable
database startup is known; its exact cause has not been established.
Do not change an image tag against an existing database volume.

A separate operator-reviewed major migration must demonstrate:

- Compatibility of the target server, extensions, client utilities,
  Prisma, migrations and database paths/volume layout.
- Verified independent backup and restore into an isolated target,
  data and schema integrity checks, and measured recovery timing.
- A rehearsal with synthetic data followed by an explicitly approved
  cutover plan, write fencing, health checks and application E2E.
- A recovery plan that retains the original database until acceptance.
  Reverting an image tag against an upgraded data directory is not a
  valid rollback; recovery must respect the backup/restore runbook.

Use the [backup and restore runbook](../operations/backup-restore-operations.md).
No PostgreSQL migration or production deployment is authorized by this
policy change.

## Rehearsal diagnostics

On disposable infrastructure startup failure, the validated random
Compose project reports service state and the bounded PostgreSQL log
tail before cleanup. Generated database credentials are redacted.
Diagnostic failure must not turn startup failure into success. Do not
export full environment files or inspect output from production
containers.

## Follow-up

Review the proposed isolated linker migration separately (see #854 and the
Mobile README). The candidate changes the global linker only in its draft
branch; the previous hoisted policy remains accepted until owner review.
No React version unification or Expo Doctor suppression is allowed. Acceptance
requires real installed React object identity per app, Expo Doctor, targeted
Windows Metro, Linux Metro and full CI including production image builds.
Native binary/device and persisted-data acceptance remain separate. Revert
the migration and reinstall from the previous frozen lockfile if any gate
regresses; do not accept a failing candidate.
Repeated Prisma postinstall delays warrant a separate CI reliability
change with bounded steps and cache verification, not disabled gates.
