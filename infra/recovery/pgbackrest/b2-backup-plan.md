# VPS09 — Backblaze B2 physical backup and WAL archive contract

Status: **HOLD — planning only.** Refs #323. No live credentials,
bucket creation, backup operation, archive settings, timer installation,
retention deletion or restore is authorized.

## Proposed repository

Use the admitted PostgreSQL 17 image with pgBackRest 2.58.0, the
[publication record](../../release/postgres-recovery-publication.json)
and the [transition contract](transition-plan.md). The private-copy
acceptance and actual database transition remain prerequisites. The
synthetic Backblaze trial reported by the owner and the local encrypted
fixture are historical evidence, not an independent restore.

The proposed stanza is `ovranto-staging`, with a dedicated private
B2 bucket and repository path `/ovranto/staging/postgres`. Never share
the rehearsal, production, media or another cluster's repository.
Inspect an existing prefix before any stanza creation: a collision,
different cluster system identifier or unexpected content is a blocker.

Use a bucket/prefix-scoped backup application key and a separately
managed read-only recovery credential, verified against the actual
S3 operations required by pgBackRest. Keep the key ID, application
key and AES-256-CBC repository passphrase in operator-managed private
configuration, separately recoverable outside the VPS. No secret
value is represented in the policy or examples. Use the exact
region-specific B2 endpoint, TLS certificate verification, restricted
egress, and private bucket access. Do not use a master account key.

Consult the pinned-version
[pgBackRest configuration reference](https://pgbackrest.org/prior/2.58.0/configuration.html)
and [Backblaze S3 application-key reference](https://www.backblaze.com/docs/cloud-storage-s3-compatible-app-keys)
before the private configuration review. Verify exact capabilities:
a bucket-scoped key is not necessarily deletion-proof and the
provider lifecycle rules can independently affect recoverability.

## Proposed configuration boundary

The future private configuration must use repo1-type=s3,
repo1-cipher-type=aes-256-cbc, the exact region/bucket/endpoint, verified
TLS, archive-async=n and expire-auto=n. The repository passphrase and
S3 credentials must be supplied through separately reviewed private
configuration, never arguments, Git, shared logs or CI artifacts.

Propose PostgreSQL archive_timeout=300 seconds with synchronous
pgBackRest archive-push. Enable archive_mode only in a separately
approved maintenance operation. Require archive-push to fail when
the remote segment is not durably accepted. Never use a success-only
fallback, drop queued WAL, or remove files from pg_wal to free space.
Do not enable an asynchronous archive queue with a finite drop limit.
If remote storage becomes unavailable, monitor the local WAL backlog,
free space and write availability; fence writers before exhaustion
according to a tested incident plan. Retry without silently losing
archive continuity.

Propose a weekly full backup (Sunday 02:00 UTC) and daily differential
backup (Monday through Saturday 02:00 UTC). These are reviewable
scheduling targets, not installed timers. Use single-operation locking,
bounded execution, failure alerts and explicit retry review. Preserve
the existing logical and media backups.

## Retention and capacity

Automatic expiration is disabled. Do not run expire, stanza-delete,
bucket lifecycle deletion or retention cleanup. HOLD_ALL is a temporary
commissioning posture, not a sustainable indefinite retention policy.
Measure full and differential size, compressed daily WAL volume,
growth, request costs and independent restore capacity before
proposing retention within the combined EUR 50/month budget. Review
object versioning, lifecycle and recovery-key access separately.
Do not claim immutability without verified provider-side protection.

## Health observation contract

The [tracked policy](../../release/postgres-recovery-b2.json) proposes
initial thresholds for review:

- Verified backup age at most 26 hours.
- Verified remote archive probe and observation age at most 15 minutes.
- Oldest pending WAL segment at most 10 minutes.
- At least 10 GiB free on the filesystem containing PGDATA and WAL.
- No new archive failure since the previous trusted observation.

The archive probe must prove that a recently generated test WAL
segment was durably archived and can be retrieved. An idle database
or last_archived_time alone cannot establish freshness. Collect the
pending WAL count and oldest age from archive-status markers, and
detect counter resets or missing observations as unknown. These
thresholds are proposed starting points, not measured SLOs. A future
operator collector must obtain the real data and monitor alert delivery.
The existing logical backup health metrics remain unchanged.

Use the read-only planner with a private, sanitized JSON observation
or evidence-reference record:

```sh
node scripts/postgres-recovery-b2.mjs admission private-plan.json
node scripts/postgres-recovery-b2.mjs health private-observation.json
```

Admission requires all evidence references, but never grants activation.
The health classifier detects stale or invalid observations and
returns no authorization even when healthy. Neither command accesses
B2, PostgreSQL, Docker, network or the filesystem beyond reading
its inputs. A hash-shaped reference does not verify an external report.

## Separate execution gates

1. Complete VPS08c.4b, independent pre-transition recovery and VPS08d.
   Verify the database-aware guardian and signed receipts.
2. Review B2 identity, access scopes, private input recovery, capacity,
   TLS and lifecycle policies. Approve a bounded activation plan.
3. Rehearse the exact candidate on a separate synthetic B2 prefix,
   including unavailable repository, retry, WAL continuity and
   disk-pressure handling. Verify independent-host restore with the
   recovered key and read-only credential.
4. Only under separate approval, establish the staging stanza,
   first full backup and verified WAL probe. Rehearse restoration
   on an independent host, not the active volume.
5. Demonstrate realistic RPO at most one hour and RTO at most four
   hours, coordinated PostgreSQL/Redis/media recovery and privacy
   tombstone reconciliation. Submit to the existing VPS recovery
   review gate; do not replace or weaken it.
6. Review timer installation, alert delivery and retention as separate
   operational decisions. Production and Beta remain NO_GO.

## VPS09a — offline repository outage rehearsal

The existing encrypted pgBackRest fixture now injects a real local
repository permission failure after a successful full backup. Two
distinct completed WAL segments contain the recovery-point transaction
and subsequent changes. The fixture requires an increased PostgreSQL
archiver failure counter, both pending archive-status markers, both
retained WAL files and no success markers while access is unavailable.

After restoring repository access, PostgreSQL must retry and archive both
segments without manual queue deletion or success overrides. The fixture
retrieves both segments using pgBackRest archive-get, compares SHA-256
with the retained originals and restores to the named point during the
outage. It verifies the restored state, a new write and the unchanged
source. Synchronous archive and disabled automatic expiration are
explicit. All paths belong to bounded disposable tmpfs in the existing
network-disabled container.

The required recovery-contracts CI runs the fixture on its locally
built candidate. The separate manual exact-main physical-copy workflow
also runs it against the independently verified published image and
preserves the synthetic WAL outage log. Require all three markers:

- WAL_OUTAGE_BACKLOG_PRESERVED
- WAL_OUTAGE_RETRY_AND_HASH_PASS
- WAL_OUTAGE_NAMED_PITR_PASS

A passing run is evidence of a local I/O outage and actual PostgreSQL
retry behavior, not a test of the B2 network, provider durability,
remote credentials or independent-host restore. Disk exhaustion is
not injected: a later bounded separate test must establish the
writer-fencing and capacity response without endangering a live host.
No current staging database, credentials, storage, archive settings or
timers are used or modified.

## VPS09b — read-only WAL and disk health observer

The opt-in collector `scripts/monitoring-pgbackrest-health.mjs` reads
the actual PostgreSQL archive-status directory and filesystem statistics.
It counts pending WAL markers, calculates their oldest age and measures
the minimum available bytes on PGDATA and WAL filesystems. Symlinked
directories, unexpected ready markers, unreadable data or concurrent
marker removal produce an unknown local observation. It does not read
WAL contents or modify PostgreSQL.

The operator must bind the reviewed real PGDATA path and trusted input
report to the same admitted staging cluster and candidate. The collector
does not discover container identity or independently authenticate the
report. Use a dedicated restricted operator identity, read-only access
to the reviewed directory and write access only to the textfile
collector directory. Do not relax live PGDATA permissions or give the
monitor Docker socket access or database credentials.

Feed a bounded, sanitized JSON report through stdin. The report profile
is `staging-pgbackrest-operator-observation`. Required fields:

- candidateRef and observedAt, bound to the actual runtime;
- lastVerifiedBackupAt, lastVerifiedArchiveProbeAt and repositoryCheckPassed;
- currentArchiver and previousArchiver, each with observedAt,
  clusterIdentitySha256, statsResetAt and failedCount.

All timestamps use canonical UTC ISO-8601 with milliseconds.
A separately reviewed reporter must obtain actual pg_stat_archiver
observations and verified remote archive evidence. A missing baseline,
reset, changed cluster identity, counter decrease, future timestamp or
stale sample is unknown. The reporter must not fabricate a reset
timestamp when PostgreSQL reports null. The collector does not
perform a remote probe, switch WAL or run backup.

Set the absolute reviewed PGDATA path in PGBACKREST_MONITOR_PGDATA
and the absolute output filename ending in
`ovranto_staging_pgbackrest.prom` in PGBACKREST_MONITOR_TEXTFILE.
On the authorized operator host, after the separate rollout approval:

```sh
node scripts/monitoring-pgbackrest-health.mjs < private-observation.json
```

The collector uses the existing atomic textfile writer, exports only
fixed unlabeled numeric gauges and reports unhealthy on missing
evidence. Unknown numeric observations are -1. It returns nonzero
on unhealthy or failed publication. Never export paths, credentials,
cluster identifiers, WAL filenames or raw backup reports.

The separate opt-in Prometheus rules
`ops/monitoring/pgbackrest-health.rules.yml` cover unhealthy, missing
and stale observations, WAL backlog and disk pressure. They assume one
reviewed staging collector; multi-target alert routing and independent
exporter availability need separate configuration. The existing logical
backup metrics and rules are unchanged. CI tests alert firing with
synthetic time series; actual alert delivery, reporter integration,
permissions, scheduling and B2 probes remain unverified. No timer,
service, live collector or automatic write fence is installed.

## VPS09c — serialized backup scheduling templates (HOLD)

The opt-in systemd templates under `ops/backup/` propose weekly full
(Sunday) and daily differential (Monday through Saturday) backups at
02:00 UTC. Both instances share an exclusive nonblocking flock in a
private persistent state directory. Lock contention fails with exit
75, not a successful skipped backup. The unit is bounded to two hours,
uses a dedicated operator identity and stops its process group on
timeout. Timer catch-up is deliberately disabled to avoid silently
running the wrong type after downtime; alert on missed freshness and
review an explicit recovery schedule instead.

The scheduler contract builds fixed pgBackRest arguments for repo 1
and the staging stanza with automatic expiration disabled. It rejects
the wrong UTC day, failed commands, absent differential base, unexpected
repository/cipher, missing or changed prior metadata, multiple new
labels, wrong backup type or timestamps outside the execution window.
The postcheck is metadata evidence, not checksum or independent
restore proof. The synthetic adapter tests the sequence; the existing
disposable encrypted fixture additionally creates a real differential
backup, keeps the full backup and verifies the changed table in PITR.

**Do not install or enable these timers yet.** The CLI deliberately
returns a nonzero HOLD for every valid invocation and provides no
live command adapter. A separate reviewed implementation must bind
the operator runner to the admitted container/runtime, exact verified
private config, credentials, cluster and B2 repository, and handle
process termination and actual backup verification. The dedicated
service account, checkout, execution adapter and private configuration
are not provisioned. Do not grant Docker socket access to bypass this
boundary. Initial full backup, remote probe and independent restore
remain prerequisites to recurring scheduling. No service or timer is
installed by CI; retention and existing logical backups are unchanged.

## VPS09d — independent PostgreSQL restore evidence (HOLD)

A restore on the source VPS, even with a different container or volume,
is not a disaster recovery test. Provision a separately approved host
with its own storage, restricted network and no dependency on the source
VPS. The restore host must not receive a source PGDATA mount, source
credentials or the backup writer's key. Recover the encryption key
independently and use a separately tested read-only repository key.

Before the drill, bind the exact published candidate and verified
repository identity, backup chain and selected recovery point. Record
the independently verified checksum of the target WAL, and a private
source-side reference for data and migration invariants. Freeze writers
for the coordinated PostgreSQL, Redis and media recovery point required
by the existing gate. Record outage declaration before starting the
recovery host provisioning or restore.

On the restore host, verify the image/signatures, TLS, repository
metadata and available disk, reject a wrong cipher key, and verify the
selected backup chain and archived WAL. Restore into a new empty private
volume with the exact backup label and reviewed recovery target. Keep
outgoing archiving disabled, no published ports and no external application
traffic. Check target reached, system identifier, schema/migrations,
application data and absence of post-target changes. Test an isolated
write and restart. Verify the source and repository remain unchanged.
Never use a restore delta/force operation against an existing cluster.
Preserve the private evidence; cleanup and actual failover are separate.

The PostgreSQL-specific report validator reads a sanitized JSON report
as the existing recovery review's postgres.report bytes. It binds those
bytes by SHA-256 to review.json and checks the repository, distinct host
and volume identities, candidate, snapshot, recovery-point and timing
against evidence.json. It requires the 13 named checks and supporting
report hashes, an independently recorded WAL checksum match and a
nonzero dataset size. It computes RPO from outage declaration to the
recovery point and RTO from outage declaration to completion of the
entire coordinated drill, not merely database startup.

```sh
node scripts/postgres-recovery-restore-evidence.mjs postgres.report evidence.json review.json
```

This is an additional operator precheck, not a replacement for
`scripts/staging-vps-recovery-policy.mjs` or its existing private-file
gate. The complete existing review still must validate the signed
release pair, host identity, PostgreSQL, Redis, media, private-input
recovery, timestamps and file hashes. The new precheck never treats
hashes or asserted check results as proof of a real independent drill;
the owner must inspect the underlying private evidence. It always
returns HOLD even for consistent metadata. No actual restore, cloud
access, deployment or Beta acceptance is performed by this PR.
