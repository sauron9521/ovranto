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

### VPS08c.1 — independently reviewed candidate and admission boundary

Candidate run 49157221689, attempt 1, artifact 16694161937, source
`c707be0b91709f479c65c06aecc064919a3152fb` passed all gates. The
operator downloaded the GitHub ZIP, matched its API SHA-256, independently
verified both archive and manifest attestations against the exact main
source and signer workflow, then verified all four manifest-bound file
hashes. The image config ID is
`sha256:242591a0e2aa1bdd7356144fbb951b7ffc4111917fc59e847fd1641f587bfd76`.
This is **not** an OCI manifest digest. The reviewed identity is recorded
in [postgres-recovery-admission.json](../../release/postgres-recovery-admission.json).
The ZIP expires on 2027-01-12; preserve the verified archive and evidence
in restricted operator storage before expiry.

The read-only content validator is run after verifying both GitHub
attestations and extracting the hash-verified ZIP in a private directory:

```sh
node scripts/postgres-recovery-admission.mjs \
  infra/release/postgres-recovery-admission.json candidate.zip evidence
```

It checks exact source, run, image identity, archive and evidence hashes,
SPDX and Grype structure, zero critical and ignored findings, and both
rehearsal markers. This is not a signature verifier, registry publisher
or live-volume admission command.

The scan reported zero critical, one high, seven medium and one low
match. CVE-2026-59850 is reported for libssh2 1.11.1-r4 through a
libssh CPE with unknown version constraint; the advisory description
refers to libssh, not libssh2. No fixed version was returned. Treat this
as a suspected CPE mismatch, not a confirmed false positive or approved
exception. Compare upstream/vendor package advisories and a fresh scan
before publication; retain the finding and require explicit risk review.

#### Publication and retention contract (not enabled)

Reserve a separate package name
`ghcr.io/sauron9521/ovranto-postgres-recovery`. Do not add the database
image to the six-component application release or reuse its receipt.
A future manually authorized publisher must verify the exact builder run,
ZIP hash, archive and manifest attestations, evidence and loaded config
ID before pushing. Use a unique source/run/attempt tag; refuse an
existing tag with different identity. Verify the registry manifest by
digest, resolve its config descriptor to the accepted image ID, attest
the registry subject and produce a signed receipt binding the original
candidate and registry digest. A tag or config ID is not a deployment
reference. Do not publish or deploy from this change.

All versions of the reserved database package, including untagged
children, signatures and SBOM/referrers, are HOLD_ALL. No deletion
automation exists. The current 16-package application inventory is a
fixed historical scope, not a database inventory. Before any future
publication, implement separate database inventory and immutable root
registration with graph closure; any future retirement tooling must
reject this package and unknown namespaces by default unless a separately
reviewed database retirement contract exists.

#### Private VPS transition acceptance (not executed)

Read-only VPS inspection: current PostgreSQL 17.12 uses the same upstream
base image, a named data volume, a staging-role init script, libc
en_US.utf8 locale, wal_level=replica and archive_mode=off. All eight
containers were healthy; about 32 MB of databases and 85 GB free disk.
This is a point-in-time observation, not a restore test.

Before cutover, obtain an explicitly approved consistent physical copy
(e.g. authenticated pg_basebackup with WAL streaming), not a filesystem
copy of a running PGDATA. Keep it on the private VPS in a restricted
disposable volume. Validate PG_VERSION, UID/GID, locale/collation and
extension compatibility, then boot the exact verified candidate against
the copy in an isolated no-network container, with no host port or
application traffic. Verify query and restart results, role/data
integrity and absence of unexpected initialization. Do not attach the
candidate to the active volume during rehearsal. Never export real data
or credentials to CI. Record only sanitized acceptance evidence.

Require an approved signed transition receipt, verified backup and
independent recovery, explicit maintenance window, stopped writers,
prior immutable image/config/volume recovery evidence, and operator
rollback triggers. Preserve the previous image and data; after a failed
transition stop the candidate, do not run two servers on one volume,
and restore the verified previous state with a reviewed data-loss
boundary. Do not enable archive_mode, WAL archiving, backup schedules,
egress changes or public connector as part of admission. Verify those
in a separate owner-approved operational rollout. Beta and production
remain NO_GO.

### VPS08c.2 — manually gated PostgreSQL publisher

The separate workflow `publish-postgres-recovery.yml` defaults to
`VERIFY_ONLY`. It binds the publisher to the exact current main and its
successful CI, independently checks the admitted builder run and its CI,
validates the GitHub artifact metadata and ZIP hash, verifies both
candidate attestations, then loads (never rebuilds) the exact Linux amd64
image and verifies its config identity and labels. It generates a fresh
SBOM and Grype report. Verification-only mode does not push images or
issue publication attestations.

The tracked `infra/release/postgres-recovery-security-review.json`
was initially **HOLD**. Publication requires a separately reviewed change
binding an approved historical risk disposition to the exact original scan
and image, a fresh scan with no unresolved High or any Critical findings
or ignored matches (see VPS08c.3a below), and the
manual `PUBLISH_INACTIVE_RECOVERY` confirmation. A successful
verification-only run with `publicationAllowed: false` is not approval.

After those gates, the publisher checks the unique tag through authenticated
GHCR manifest lookup. Only an explicit MANIFEST_UNKNOWN or NAME_UNKNOWN
response with HTTP 404 is accepted; existing tags, access failures and
ambiguous responses stop publication. All publisher runs share one
concurrency group; an external registry writer is not controlled by this
workflow and must remain excluded during publication. The first package
creation may require appropriate GHCR access; permission failure must not
be treated as absence.

It pushes the verified image without rebuild, independently verifies the
raw manifest hash and config digest through both tag and immutable digest,
and signs the OCI provenance, fresh SPDX and publication receipt. It verifies
the exact publisher attestations before uploading the receipt. A partial
push or failure after a registry write does not authorize deployment or
automatic retry: preserve all registry evidence, reconcile the existing tag
and obtain a separate reviewed recovery decision. The database namespace
remains HOLD_ALL and excluded from application retirement; no deletion or
deployment is authorized. First actual GHCR publication, inventory/root
registration and live-copy admission remain separate acceptance gates.

### VPS08c.3a — exact-image VEX disposition (owner review required)

VERIFY_ONLY run 49218827948, artifact 16720227346, returned zero Critical,
one High, seven Medium and one Low. The downloaded ZIP matched its API
digest; its fresh SPDX lists libssh2 1.11.1-r4, not libssh. Local inspection
of the admitted image config ID in a disposable read-only, no-network
container as UID 70 found APK libssh2-1.11.1-r4 and only libssh2.so.1 /
libssh2.so.1.0.1. The publisher repeats the component inspection.

NVD and the assigning CNA [Red Hat](https://access.redhat.com/security/cve/cve-2026-59850)
identify [CVE-2026-59850](https://nvd.nist.gov/vuln/detail/CVE-2026-59850)
as a libssh issue. Alpine's [libssh2 package](https://pkgs.alpinelinux.org/package/v3.24/main/x86_64/libssh2)
identifies the separate libssh2 upstream. The raw SBOM's generated libssh
CPE for libssh2 caused an erroneous Grype match. The tracked schema-v2
security review proposes one VEX `not_affected` /
`component_not_present` disposition for owner review via PR, bound to the
exact image config ID, source SHA, original signed scan/SBOM, observed
package PURL and version, advisory text and exact CPE match details.
It is a scoped internal VEX policy, not a general-purpose OpenVEX parser.
The review expires at 2027-01-12 00:00 UTC; changing the image or evidence
requires a new reviewed record. No global scanner ignores are allowed.

Raw fresh Grype output, including the High, is unchanged. Only the
single exact match can be classified as not affected; other or duplicate
High matches, changed advisory/match evidence, missing package evidence,
expired review and any Critical remain blocking. The receipt binds the
security decision hash in addition to the raw scan and review hashes.
Medium/Low findings remain visible and are not reclassified by this PR.
After owner merge and green exact-main CI, run VERIFY_ONLY again; a
successful security disposition is not authorization to publish or deploy.

### VPS08c.3c — reconcile partial OCI publication

Run 49227425620 completed every admission and security step and pushed
the candidate, but the publisher requested only single-image manifest
media types. GHCR returned 404 for the OCI index; the signing and receipt
steps did not run. The tag already exists. The index digest is the
admitted Docker containerd image ID, not the runtime config digest.
Independent read-only registry inspection matched the root and both
child manifests byte-for-byte against the original signed candidate
archive. The reviewed index evidence record binds the root, Linux amd64
runtime manifest/config, build attestation manifest/config, failed run
and preflight artifact hashes.

Do not rerun the failed push. The separate manual
`RECONCILE_EXISTING_RECOVERY` mode requires owner authorization and
green exact-main CI, revalidates the original signed archive and fresh
security gate, validates the exact failed run and its preflight ZIP,
then reads the existing tag, immutable root and both child manifests.
It requires exact digest and byte/size checks, a single Linux amd64
runtime and its associated attestation child. No image tag or push
operation runs in reconciliation mode. The publisher may then attach
the OCI attestations and sign a receipt binding the immutable index,
runtime/config, original partial publication and reviewed evidence.
The existing absent-tag guard remains for the initial publication path.
No deployment or package deletion is authorized.

Reconciliation run 49238839603 verified the original failure evidence,
fresh security gate, OCI index and children, and generated a receipt.
It failed on the first OCI attestation with
`No credentials found for registry ghcr.io`: authenticated manifest
reads use a registry bearer token, not Docker credential storage.
A shared signing authentication step now logs in to GHCR with the
job-scoped token via stdin after the verified receipt and before either
OCI attestation. It is skipped in VERIFY_ONLY. The initial push remains
separately gated. Any partial attestation from the failed run is retained
as historical evidence, not an accepted publication receipt; a successful
new run must still verify both predicates and its own signed receipt
against its exact publisher SHA.

### VPS08c.4a — published identity and synthetic physical-copy admission

Reconciliation run 49244708331 succeeded on publisher main
`61c4d35cc6924981eb65f8714d9c26a295c8a491`. The exact-index verification,
OCI provenance and SPDX attestation, receipt attestation and verification
all passed. The historical candidate image ID is the containerd OCI
index digest, not the runtime config digest (correcting VPS08c.1).
The distinct database namespace and immutable root are recorded in
[postgres-recovery-publication.json](../../release/postgres-recovery-publication.json).
The record fixes the original run, artifact ZIP and receipt hashes, the
root, runtime manifest/config and build attestation child. All package
versions, untagged children and referrers remain HOLD_ALL. A complete
current package/referrer inventory has not been performed. This is root
registration, not a deletion or deployment authorization. No application
release or retirement inventory is widened.

The manually dispatched
`verify-postgres-recovery-physical-copy.yml` workflow defaults to NO_TEST.
With owner-selected SYNTHETIC_PHYSICAL_COPY and exact green main, it
downloads the successful publication ZIP, validates GitHub metadata and
hashes, checks receipt contents and the bound scan/SBOM/security decision,
verifies the exact historical signer and both OCI predicates, and reads
the root and both child manifests by immutable digest. It then pulls the
exact source and published candidate. It never pushes an image or signs
a new publication, and requires no private VPS credentials.

The synthetic rehearsal creates an isolated PostgreSQL 17.12 source,
creates a role and UTF-8 fixture, performs streaming WAL pg_basebackup
into a uniquely labelled disposable volume, verifies the backup manifest,
then starts the candidate through its entrypoint on that copy only.
Checks cover version, UID/GID, libc locale, system identifier, role grants,
snapshot rows, absence of later source changes, copy-only write and
restart persistence. Both containers use no network and no exposed port;
the source is disposable tmpfs and is stopped before the target starts.
The copied volume is removed only by its own fixture label. A successful
run provides synthetic compatibility evidence, not proof of compatibility
with the real staging volume or current security posture.

Preserve the original signed publication artifact 16730522496 and
verification evidence in restricted operator storage before 2027-01-13
expiry. A later live-copy run needs a still-valid reviewed security
disposition and current scan; historical signed evidence alone is not
fresh security acceptance.

#### VPS08c.4b — private VPS rehearsal checklist (HOLD)

Perform only after the synthetic fixture passes and the owner explicitly
approves a reviewed private execution plan. Do not execute the synthetic
fixture against live data or modify its source/destination arguments.

1. Read-only inspect staging PostgreSQL exact source image, mount layout,
   size, free disk, roles/replication privileges, existing tablespaces,
   configuration/includes, extensions, PG_VERSION, encoding, locale and
   system identifier. Identify active writers, existing replication slots
   and WAL capacity. Stop if unexpected mounts, tablespaces, external
   configuration or insufficient space are found.
2. Verify the signed publication receipt and immutable registry root
   independently; preserve the evidence and check current vulnerability
   disposition. Acquire the image by digest before isolating the target.
3. Prepare a new uniquely named private disposable volume, confirm its
   identity is distinct from the staging PGDATA volume, and set UID/GID 70
   with mode 0700. Use authenticated pg_basebackup with streamed WAL and
   a bounded timeout, a private short-lived credential mechanism and no
   persistent replication slot. Never use raw copying of running PGDATA.
   Confirm backup manifest with pg_verifybackup before any target boot.
4. Review copied config/includes, archive/restore commands, preload
   libraries, replication settings and socket paths. Do not start if
   unexpected external dependencies or standby/recovery signals exist.
   Run only the new volume, with network none, no published port, no
   host secrets or active volume mounted. Disable archiving and outgoing
   replication for the copy. Use a private local socket for inspection.
5. Compare system identifier, version, encoding, locale/collation,
   extension compatibility, role/grant invariants and sanitized row
   counts with source-side evidence taken at the backup consistency
   boundary. Verify ordinary SQL, a copy-only write, clean stop and
   restart, with no unexpected initialization. Never compare changing
   live counts as if they were a consistent snapshot.
6. Stop the copy, recheck source health, WAL and slot state, preserve
   sanitized evidence only, and obtain owner review before any cleanup.
   Keep the copy private; never upload PGDATA, credentials, config,
   user records or database logs to GitHub. No change to live Compose,
   volumes, backup schedules, archive_mode or Cloudflare is authorized.

VPS08d remains HOLD until private acceptance, a verified independent
recovery point, explicit maintenance/rollback plan and separate owner
approval. VPS09 backup scheduling and B2/PITR activation remain separate.

### VPS08d — transition planning only

See the [PostgreSQL staging transition and rollback plan](transition-plan.md)
for the HOLD policy, evidence requirements, distinct-volume cutover and
sticky write-exposure boundary. The planning CLI is read-only; neither
complete evidence references nor synthetic acceptance authorize cutover.

### VPS09 — Backblaze B2 backup planning

See the [B2 backup and WAL archive contract](b2-backup-plan.md) for
inactive repository policy, admission evidence, archive health and
independent restore gates. No backup, archive or timer is activated.

### 2026-12-30 — fresh candidate security refresh (not admitted)

A fresh VERIFY_ONLY run 52821592246 failed the Critical scan gate on
the previously admitted image (diagnostic artifact 18268254904).
CVE-2026-155441 affected `krb5-libs` 1.22.3-r0; the scan also reported
High findings for outdated Kerberos and BusyBox packages. The signed
Alpine 3.24 package indexes checked on 2026-12-30 provide
`krb5-libs` 1.22.5-r0 and BusyBox, busybox-binsh and ssl_client
1.37.0-r35. Keep the existing digest, PostgreSQL 17.12 and pgBackRest
2.58.0, but require these fixed package versions or newer within the
same signed distribution repositories. This avoids an unrelated Alpine
major/minor or pgBackRest upgrade and preserves the previous receipts.
The manual candidate workflow runs on a fresh GitHub-hosted runner;
its security gate and attestation conditions are unchanged.

An isolated local no-cache build verified the exact package versions
and passed the encrypted backup, WAL outage / named PITR and entrypoint
restart rehearsals. Grype 0.110.0 scanned its local image archive with
zero Critical, six High, seven Medium, one Low and zero ignored matches
(report SHA-256 `45d9ff4019a5055795f24127423a3741390552fe900b34525936de7af5b6fd41`).
These results are diagnostic, not signed candidate evidence. The six
High matches are CVE-2026-157324 (three BusyBox packages),
CVE-2026-120664 (two OpenSSL packages) and CVE-2026-59850 (libssh2).
The local scanner returned no fixed version for those six matches.
They remain subject to fresh review; do not transfer the previous
image-specific libssh2 VEX disposition.
After reviewed merge and green exact-main CI, a separately confirmed
candidate build must pass both recovery rehearsals and the unchanged
Critical scan gate. New signed admission, a fresh High/Critical review
and a distinct publication decision are required before live-copy
acceptance. Historical admission and publication records are unchanged;
the old image is not currently security-accepted for transition.

### 2026-12-30 — verified inactive refresh candidate (HOLD)

Candidate run [52827263291](https://github.com/sauron9521/ovranto/actions/runs/52827263291)
passed the exact-main CI gate, encrypted backup and WAL-outage/named PITR
rehearsals, UID/restart fixture, SPDX generation, Critical scan and signing.
Its artifact 18272232471 (expires 2027-01-29 at 19:53 UTC) was downloaded
to restricted operator storage. The ZIP digest, both GitHub attestations
and each manifest-bound file hash were independently verified. The same
attestation covers both the image archive and the manifest. The image
ID is `sha256:17da17174348e8b7cd673a14b7d4223fe64f6db9a09946e36b4016776ea81f7d`;
it is a local OCI index identity, not a new registry publication receipt.

The separate [candidate admission snapshot](../../release/postgres-recovery-candidates/52827263291/admission.json),
[manifest](../../release/postgres-recovery-candidates/52827263291/manifest.json),
[static OCI evidence](../../release/postgres-recovery-candidates/52827263291/oci-static-verification.json)
and [security HOLD record](../../release/postgres-recovery-candidates/52827263291/security-hold.json)
register only that inactive candidate. The original admission, security
review, OCI index, publication, transition and B2 records remain intact.
The existing publisher does not read the new snapshot. No publication,
deployment, transition, archival configuration, VEX or risk acceptance
is authorized by this record.

Grype 0.110.0 found 0 Critical, 6 High, 7 Medium, 1 Low and no ignored
matches. All six High matches remain blocking: the three BusyBox HTTPD
matches and one libssh/libssh2 CPE mismatch are proposed non-applicability
evidence only. A hash-verified OCI layer inspection showed the exact
BusyBox and libssh2 binaries match the previously tested local image,
where the HTTPD applet was absent and libssh was not installed. The two
OpenSSL High matches (CVE-2026-120664, libssl3 and libcrypto3 3.5.10-r0)
remain unresolved. The [OpenSSL advisory](https://openssl-library.org/news/secadv/20261222.txt)
announced the fix for 3.5.11, scheduled for 2027-01-26; check the signed
Alpine package repositories for a verified backport or release. Do not
downgrade scanner severity or carry any historical VEX to this image.

After independently verifying both attestations against exact source
and signer workflow, the read-only content/snapshot validator can be
run with the private ZIP and extracted evidence directory:

```sh
node scripts/postgres-recovery-hold-review.mjs \\
  infra/release/postgres-recovery-candidates/52827263291 \\
  candidate.zip evidence
```

It verifies the recorded manifest bytes, candidate evidence hashes and
exact six High matches; it returns HOLD, never publication authority.
A new review and fresh scan, resolved OpenSSL risk and separate explicit
publication authorization are necessary before considering migration.
VPS08d/VPS09 and Beta/production remain HOLD/NO_GO.
