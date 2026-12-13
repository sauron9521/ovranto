# INF06b — Encrypted pgBackRest repository rehearsal

This is a local candidate validation, not an activated backup service.
It extends the [native PITR rehearsal](../README.md) and retains the
existing [logical backup toolkit](../../../docs/operations/backup-restore-operations.md).

## Reproduce

From the repository root with Docker on Linux:

```sh
bash infra/recovery/pgbackrest/verify.sh
```

The build uses the existing pinned PostgreSQL 17 Alpine image and
pgBackRest 2.58.0-r0 from the signed Alpine 3.24 repository. Transitive
distribution packages are resolved at build time, not a frozen package
snapshot. Alpine also installs its PostgreSQL 18 package as a dependency;
the fixture explicitly checks that pg_ctl and psql resolve to PostgreSQL
17 from the base image and the repository reports PostgreSQL 17.
This image is a test candidate only, not a production database image.

The run uses a nonroot postgres user, no network, no host database mounts,
no capabilities, a read-only root and bounded separate tmpfs locations
for database data and the repository. It generates a random synthetic
repository passphrase in a private temporary configuration, never
prints that passphrase or supplies it as a command-line argument.
Only the fixture script is mounted read-only. Local socket trust is
confined to the disposable container.

## Evidence

- Initialize the synthetic source and create an encrypted stanza.
- Run pgBackRest check and a full backup with AES-256-CBC repository
  encryption, then assert that repository metadata reports healthy
  status and a full backup.
- Override the cipher passphrase with a wrong synthetic value and
  require metadata loading to fail; verify the correct passphrase
  still opens the same repository.
- Insert a second row, create a named restore point, make later changes,
  force a WAL switch and wait for the archiver to finish.
- Retrieve the exact archived WAL segment using pgBackRest archive-get
  and verify its size. Restore into a fresh data directory with
  pgBackRest, replay to the named point and promote.
- Require PostgreSQL log evidence of the exact archived segment and
  recovery point, verify exact restored values, exclude later changes,
  perform a new write and prove the original source remains intact.

The final local run reported PostgreSQL 17.12, pgBackRest 2.58.0,
a 22.4 MB synthetic database and a 2.9 MB repository backup, and
completed in 11.66 seconds including cached image build. These small
fixture sizes and timings are not production backup estimates or RPO/RTO.
Full-scope tooling CI runs this rehearsal.

## Production decision still required

The separate tmpfs repository is not off-host, durable, immutable or
independent of the container. No actual cloud backup endpoint, remote
TLS, storage account, retention expiration, outage recovery or key
escrow was tested. The retention settings (two full backups and their
associated archive) are fixture parameters, not an approved policy.

Before enabling production pgBackRest, approve an independent encrypted
repository provider within the combined EUR 50 monthly budget, a
version-compatible production package/image, separate backup credentials
and least-privilege access, authenticated TLS transport, durable WAL
archiving with retries, repository integrity/retention, backup monitoring,
and key recovery outside the failed host. Test restore on a separate
host using only the independent repository and recovered credentials;
measure RPO/RTO with realistic data and verify application and media
consistency including privacy tombstones. Do not replace the existing
backup system until equivalent or stronger recovery is demonstrated.

No live credentials, storage accounts, services, timers, DNS or paid
resources are created. Production and Beta remain NO_GO.

## VPS08b.2 — inactive runtime image and signed candidate archive

The runtime-compatible candidate uses the same pinned PostgreSQL 17 base
and pgBackRest package as the original fixture but preserves the upstream
entrypoint and default user transition. The required recovery fixture now
exercises that candidate as an explicit nonroot user with no network and
no host state. The distro package may also install a second PostgreSQL
major; the image build checks the selected executable and exact versions.
Transitive Alpine dependencies are still resolved at build time.

The manual PostgreSQL recovery image candidate workflow requires explicit
build confirmation and successful exact-source main CI. It rehearses the
exact image, creates an SPDX inventory, blocks critical scan findings,
binds evidence hashes and image identity in a manifest, and attests the
archive and manifest. It does not publish an OCI package, change the
six-component release contract, or authorize deployment.

Backblaze compatibility was demonstrated in a separate owner-reported
synthetic S3 named-point restore using PostgreSQL 17.12 and pgBackRest
2.58.0. That rehearsal is not independent-host recovery evidence and
does not establish realistic RPO/RTO. No account credentials or real
database content belong in CI.

Before GHCR publication, define a separate immutable database image
contract, exact digest and provenance verification, inventory/retention
protection and compatibility with accepted and previous runtime receipts.
Before live adoption, review the existing volume and entrypoint behavior,
locales, startup permissions, private configuration, egress isolation,
WAL backlog/failure and capacity, coordinated recovery, and signed
transition and rollback gates. Existing staging Compose, installer,
boot guardian, and release/promotion contracts remain unchanged.

The first manual candidate run (49152139648) passed the build, recovery
rehearsal and SBOM generation, but Grype blocked critical findings.
The original workflow did not retain the failed scan report, so the
specific vulnerability IDs and affected packages were not established.
The diagnostic upload now runs even after a failed scan and contains
only the SBOM, scan report and synthetic rehearsal log. It is not a
release artifact. Signing and candidate upload remain success-only;
no severity exceptions or unfixed-finding exclusions are introduced.
Resolve verified findings in a subsequent reviewed image change.

### VPS08b.3 — candidate security remediation

Run 49154595668 retained the scanner evidence (artifact 16693202999).
Grype reported six critical matches, including advisory aliases, all
against Go 1.24.6 standard library embedded in /usr/local/bin/gosu.
The report also identified outdated BusyBox and OpenSSL packages.
The newer official PostgreSQL 17 Alpine image inspected on 2026-12-13
still used gosu 1.20 built with Go 1.24.6.

Keep the existing PostgreSQL base digest and update signed Alpine
packages within the same distribution branch. Install Alpine su-exec
0.3-r0 (a native C UID/GID transition helper), replace the exact gosu
invocation in both upstream initialization scripts and remove the old
executable from the final filesystem. The build fails if the expected
invocations or PostgreSQL/pgBackRest versions differ. This is an actual
runtime change, not a scanner exclusion; the historical base layer
remains part of image provenance and must not be used standalone.

The additional isolated entrypoint fixture proves fresh initialization,
the final UID/GID 70 transition, a database write, clean stop, restart
and retained data. It uses only disposable tmpfs storage and no network.
The existing nonroot PITR rehearsal remains mandatory. The official
entrypoint and CMD metadata are retained, but the scripts are patched;
this is not identical to the unmodified upstream image. Full candidate
security scan and later live-volume compatibility remain separate gates.
