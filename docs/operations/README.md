# Operations, release and staging runbooks

Canonical navigation for operator-controlled release evidence, staging, recovery and production diagnostics. All existing production NO-GO, independent verification and manual approval gates remain in force. These guides do not authorize deployment, run commands or grant access to live infrastructure.

## Full-stack deployment planning

- [Full-stack deployment plan](full-stack-deployment-plan.md) — proposed web containers, host routing, artifact promotion and staging sequence; no deployment authorization.
- [DEP11 readiness review (2026-11-28)](full-stack-deployment-readiness-2026-11-28.md) — merged implementation evidence, outstanding Beta gates and ordered operator decisions; NO_GO.
- [INF01 hosting decision](infrastructure-hosting-decision.md) — owner-approved Hetzner Germany, self-hosted PostgreSQL and EUR 50 monthly ceiling; no provisioning authorization.
- [INF02 OpenTofu foundation](../../infra/tofu/README.md) — inactive environment roots and isolated mock validation; no provisioning.
- [INF03 Ansible foundation](../../infra/ansible/README.md) — inactive inventories and local-only idempotence proof; no remote configuration.
- [INF04 host access candidate](../../infra/security/README.md) — SSH policy, mock cloud firewall allowlist and isolated Ubuntu parser validation.
- [INF05 staging edge candidate](../../infra/proxy/staging-edge.md) — distinct staging hosts, loopback-only access, TLS rehearsal and Cloudflare activation boundaries.
- [INF06a PostgreSQL PITR rehearsal](../../infra/recovery/README.md) — physical backup, checksum rejection and archived WAL replay; no off-host recovery acceptance.
- [INF06b pgBackRest encrypted repository rehearsal](../../infra/recovery/pgbackrest/README.md) — encrypted local repository and separate target recovery; off-host acceptance pending.
- [INF06c Redis recovery rehearsal](../../infra/recovery/redis/README.md) — security-state persistence, TTL continuity and PostgreSQL ownership boundary.
- [INF06d Restic media recovery rehearsal](../../infra/recovery/restic/README.md) — encrypted paired snapshot and synthetic deletion reconciliation; independent storage acceptance pending.
- [INF07 alert delivery rehearsal](../../ops/monitoring/alert-delivery/README.md) — Prometheus, Alertmanager, local fanout, retry and resolution; independent live delivery pending.
- [INF08 immutable pilot preflight](../../infra/release/README.md) — exact reviewed source SHA, synthetic archive rehearsal and manual signed release sequence.
- [INF09a staging configuration assembly](../../infra/ansible/staging-bundle.md) — inactive host candidates and drift repair; no real host activation.
- [INF09a.2 Ubuntu package bootstrap](../../infra/bootstrap/README.md) — signed repositories, pinned vendor package installation and offline executable checks.
- [INF09a.3 service contracts](../../infra/services/README.md) — inactive systemd edge and Docker daemon configuration, loopback binding and parser tests.
- [INF09a.4 private staging inputs](../../infra/ansible/staging-secrets.md) — synthetic-only private file and Compose environment isolation checks.
- [INF09b.1 staging digest-only candidate](../../infra/docker/staging-deployment-candidate.md) — inactive image model, Compose preflight and remaining deployment gates.
- [INF09b.2a staging stateful services](../../infra/docker/staging-state/README.md) — isolated authenticated PostgreSQL and Redis persistence rehearsal.
- [INF09b.2b staging SMTPS](../../infra/docker/staging-mail/README.md) — authenticated isolated mail capture, certificate and recipient checks.
- [INF09b.3a integrated staging model](../../infra/docker/staging-integration.md) — nine-service render-only integration and explicit startup contract.
- [INF09b.3b signed release verification](../../infra/docker/staging-release-verification.md) — reusable verifier with offline failure-order tests.
- [INF09b.3c manual integrated runner](../../infra/docker/staging-integrated-runner.md) — signed disposable startup, migration gate and failure-order tests.
- [INF09b.4a deployment recovery policy](../../infra/docker/staging-deployment-recovery.md) — failure classification and manual runtime rollback review.
- [INF09b.4b.1 release pair](../../infra/docker/staging-release-pair.md) — signed pair verification and same-project model equality.
- [INF09b.4b.2 data continuity](../../infra/docker/staging-data-continuity.md) — schema/ledger binding, synthetic data and private dump checks.
- [INF09b.4b.3 integrated rollback](../../infra/docker/staging-integrated-rollback.md) — manual signed two-release rehearsal.
- [INF09c local Ubuntu VM acceptance](local-ubuntu-vm-acceptance.md) — host capacity gate, persistent guest lifecycle and ordered acceptance.
- [INF09c bounded VM storage review](local-vm-storage-review.md) — guest capacity and backing filesystem headroom; no installation authorization.

## Signed releases and staging

| Runbook                                                             | Scope                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Release and GHCR publication](release-ghcr.md)                     | Verified source commit, signed artifacts and immutable image publication                    |
| [Single-release staging rehearsal](staging-ghcr-monorepo.md)        | Disposable GitHub runner, signed runtime and migration images                               |
| [Two-release upgrade and rollback](staging-two-release-rollback.md) | Forward migrations and previous-runtime compatibility on disposable infrastructure          |
| [Live staging health smoke](staging-live-smoke.md)                  | Explicit isolated HTTPS staging target and read-only health checks                          |
| [Staging evidence inventory](staging-readiness-inventory.md)        | Reference completeness only; no verification of actual evidence or deployment authorization |

## Production preparation and recovery

| Runbook                                                                | Scope                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Independent release readiness review](production-readiness-review.md) | Read-only release-chain review; not production GO            |
| [Digest-only Compose preflight](production-digest-preflight.md)        | Immutable verified image policy                              |
| [Operator host preflight](production-host-preflight.md)                | Read-only host verification                                  |
| [Backup and restore](backup-restore-operations.md)                     | Opt-in backup, restore and recovery monitoring               |
| [Production observability](production-observability.md)                | Opt-in host monitoring and offline verification              |
| [Notification operations](notifications.md)                            | Protected queue telemetry, incident and retention boundaries |

## Beta privacy operations

- [Protected data-rights fallback candidate](beta-data-rights-operations.md) — proposed case, export, deletion and recovery acceptance procedure; no real case processing or Beta GO.

## Related guides

- [OVRANTO transactional SMTP](cloudflare-smtp.md) — Cloudflare configuration and isolated staging recipient restriction.

- [Production reliability foundation](production-reliability-foundation.md) — pool budget, dependency health, lifecycle and replica test boundaries.
- [Avatar storage readiness](avatar-storage-readiness.md) — adapter requirements, migration and two-replica evidence.
- [Production Compose baseline](../../infra/docker/production/README.md)
- [Local development and Docker](../../infra/docker/README.md)
- [Frozen database baseline and migration policy](../database-baseline-reset.md)
- [Redis 8 upgrade rehearsal](../infra/redis-8-upgrade.md)
- [Native staging smoke](../../apps/mobile/docs/native-staging-smoke.md)
- [Closed Beta evidence gates](../beta-readiness-gates.md)
- [Development and CI](../development/README.md)

Commands and inline repository paths in the runbooks retain their original working-directory assumptions. Old root-level paths contain link-only notices for historical references. Use the canonical paths for new links.
