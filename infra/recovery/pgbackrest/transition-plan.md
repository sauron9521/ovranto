# PostgreSQL staging transition and rollback plan (VPS08d)

Status: **HOLD — planning only.** Refs #323. No live Compose modification,
container restart, data migration, database image activation or cleanup is
authorized by this document or its companion validator.

## Binding and current evidence

Use the [publication record](../../release/postgres-recovery-publication.json)
and [transition policy](../../release/postgres-recovery-transition.json).
The current source Docker image ID is observed, not a verified portable
registry reference. Before cutover, independently preserve and test its
exact immutable image archive or registry reference, matching the observed
ID, along with the rendered private configuration and volume identity.
A changed source or target requires a reviewed contract update.

The signed publication passed (run 49244708331), and the synthetic
physical-copy fixture passed (run 49261569648, artifact 16738456507).
VERIFY_ONLY run 49266962961 passed with no Critical or unresolved High;
its evidence is historical, not a continuing security approval. The
publication ZIP, fixture ZIP and scan ZIP were downloaded and SHA-256
matched in restricted operator storage. The candidate is present on the
VPS by immutable digest. The private rehearsal passed on 2026-12-14: backup verified at
16:36:59 UTC, initial isolated target started at 16:39:08 UTC and
copy-only write/restart verified at 16:44:11 UTC after a manual
password retry. The operator postflight confirmed the original
container identity, healthy staging services, unchanged archiving
settings, no residual replication slots or senders, and no test schema
on the source. The private copy is stopped and retained. This is
same-host compatibility evidence only, not independent recovery or
permission to reuse the rehearsal volume for cutover.

## Evidence before any transition

Record only evidence digests in the planning input. Each digest must bind
the exact staging environment, observed main and accepted CI, previous
image/config/volume, candidate publication, rehearsal and operation ID.
A trusted operator must inspect the actual evidence and verify the signed
transition receipt independently. A hash-shaped string alone is not proof.
Do not put host identifiers, credentials, PGDATA, database logs, or
private configuration in GitHub or CI artifacts.

The planning CLI reads JSON and reports missing references, identity
drift, distinct-volume requirements, security age and maintenance-window
checks. It neither verifies signatures nor inspects the VPS. Every
output remains HOLD even when all references are present.

```sh
node scripts/postgres-recovery-transition.mjs transition private-plan.json
node scripts/postgres-recovery-transition.mjs rollback private-observation.json
```

Required evidence includes a successful VPS08c.4b with private
postflight, independent backup/restore verification (separate recovery
point, not just a restart of the rehearsal copy), signed publication
verification, complete database package/referrer inventory and retention
protection, a current scan and valid VEX, a verified previous runtime
recovery path, writer inventory/fencing, final-copy and health plans,
rollback and sticky write-boundary plan, signed transition receipt and
explicit owner maintenance approval.

## Proposed cutover sequence (not implemented or executed)

1. Establish a signed, time-limited maintenance receipt binding the
   exact current green main, source and candidate, independent recovery
   point, previous/final/rehearsal volume identities, configuration
   hashes and operator decision. Protect all three volumes separately.
   Keep the existing application release receipt and guardian contracts
   unchanged. A separately reviewed database-aware receipt integration
   must prevent any automated restart, promotion or rollback from
   silently selecting the wrong database image or volume.
2. Fence all writers before taking the final copy: API, background jobs,
   cron, migrations, operator connections and any other write-capable
   service. Inventory actual processes, not just known Compose services.
   Verify the fence at both service and database levels, drain active
   transactions and ensure there is no outstanding writer or prepared
   transaction. Maintain an explicit maintenance state throughout.
3. Record the quiesced source system identifier, database/role/grant
   invariants, WAL boundary and sanitized consistency checks. Create a
   fresh final physical copy using authenticated pg_basebackup and WAL
   streaming. Do not reuse the rehearsal volume or its probe writes.
   Verify the backup manifest, ownership, locale, extensions and config.
   Keep the writers fenced; do not take a raw filesystem copy of
   running PGDATA.
4. Stop the previous PostgreSQL cleanly and preserve its exact image,
   config and original volume, with no candidate attached to it.
   Confirm the source is stopped and the final volume is distinct.
   Run the candidate against the final volume only. Establish read-only
   isolated health and invariant checks; do not run schema migrations.
   If the candidate fails, keep the write fence in place.
5. Independently verify the candidate, private connection configuration,
   restart behavior, and signed database-aware staging receipt/guardian
   compatibility. Atomically record the irreversible write boundary
   before allowing any application to connect with write privileges.
   Reopening access requires separate owner approval and health checks.
6. Preserve both previous and final state, rollback evidence, timing and
   sanitized outcomes. Do not enable archive_mode, B2 schedules,
   new egress or change Cloudflare in this cutover. VPS09 is separate.

## Rollback decision boundary

The operation journal must persist a monotonic write-exposure boundary.
Once candidate application write access is possible, the boundary is
POSSIBLE; lack of observed commits is not evidence that no writes occurred.
Unknown phase or incomplete evidence is a stop-and-review condition.

| Observation                                                                                                                    | Disposition                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Before switch, previous runtime healthy and candidate stopped                                                                  | Keep previous runtime                                |
| Writers fenced, candidate isolated, write access never opened, both runtimes stopped and previous state independently verified | Pre-write rollback review only                       |
| Unknown phase, incomplete fence or missing prior recovery evidence                                                             | Fence and review                                     |
| Application write access possible or traffic released                                                                          | Forward recovery or reviewed reconciliation required |

Before the write boundary, a separately approved rollback may restore
the previously verified image/config and original volume. Stop and
verify the candidate is stopped first; never run two database servers
against one volume. Keep all writers fenced until previous runtime
health, data identity and receipt/guardian state are verified. Preserve
the failed candidate volume and journal. No blind rollback command or
automated Compose restart is supplied here.

After the write boundary, restarting the original volume can discard
new transactions. Fence writers, preserve the new database and WAL,
assess committed changes and recover or reconcile using an explicitly
reviewed plan and data-loss boundary. Neither the planner nor a failed
health check grants rollback permission. Do not delete any volume,
image, attestation or backup evidence.

## Acceptance

The next implementation may add the actual guarded operator tooling
only after private rehearsal, fresh recovery evidence and separate
owner review. Test pre-write failure and post-write denial on disposable
synthetic data before considering a real maintenance window. The current
planner has no Docker, SSH, Compose, registry mutation, credential,
or network access. Production and Beta remain NO_GO.

## VPS10a — legacy lifecycle transition barrier (inactive)

The current trusted VPS receipt, Compose model and lifecycle policy bind
the legacy PostgreSQL image and existing container/volume inventory.
Do not broaden that allowlist or overwrite its acceptance record to make
a new database appear accepted.

The fixed private path
`/etc/ovranto/staging-home/vps-postgres-transition-barrier.json`
is reserved as a durable deny marker. The updated legacy paths require
that this path be absent: boot preparation and daemon pre-start checks,
trusted VPS resume through the boot context, VPS first-install guards,
private-origin admission, and connector Guardian/worker admission.
Any existing object, including an empty file, malformed or expired
record, directory or dangling symlink, blocks legacy operations.
Unexpected filesystem errors also block. The check never reads the
marker contents, creates or removes it, grants authorization or changes
the existing recovery, firewall, receipt and approval gates.

Before a separately authorized cutover, install and verify the signed
updated operator code and effective boot/edge hooks, close ingress,
quiesce all writers and acquire the existing exclusive operation lock.
The future transition executor must durably publish and verify the
root-owned barrier before changing database identity or mounts. The
barrier must survive reboots and remain in place through failure,
interruption, and successful transition. A separate reviewed
database-aware lifecycle and signed receipt must replace the legacy
start paths. Never remove the marker simply to resume the old database
after write access may have opened on the new one.

This guard is not an OS-level fence. It does not stop already running
containers or workers, prevent manual Docker commands, protect against
an older installed code bundle, or prove that a missing marker was
never lost. The actual cutover must separately verify quiescence,
installed code identity, effective hooks, durable journal and the
irreversible write boundary. No marker is created by this change;
nothing is installed or activated on the current VPS.

## VPS10b — database-aware receipt precheck (HOLD)

The additional receipt validator in
`scripts/staging-vps-database-receipt.mjs` uses the existing VPS
receipt validator. It binds the exact externally verified receipt bytes
to the accepted application source, legacy receipt digest, machine and
current boot identity, reviewed main and a unique transition operation.
Its short lease is at most one hour; the isolated runtime observation
must be at most 60 seconds old and within that lease.

The receipt binds the previous accepted PostgreSQL container, image,
configuration and volume; the new container, immutable OCI index,
runtime manifest/config digests, new configuration, final volume and
system identifier; and the separate rehearsal volume. All three volume
identities must differ. The new container must not reuse any accepted
container ID. The independently collected observation must match the
receipt exactly, show the previous database stopped, the candidate
healthy and isolated, the writer fence and ingress closure verified,
the barrier present and no possible application write exposure.

Required reviewed evidence digests cover publication, private copy,
independent recovery, final-copy manifest, barrier, durable journal
and current security review. The current security scan must satisfy the
existing 24-hour age and review-expiry policy. A future trusted caller
must obtain the exact verified receipt hash from an independent signature
verifier and collect the runtime projection under the shared operation
lock. No signer, trusted collector, private-file publisher or privileged
start adapter is implemented by this change. Matching hashes alone
do not establish proof of any external claim.

The precheck always returns HOLD; it cannot resume the legacy or new
runtime, release writers, open ingress, or deploy. The existing receipt
and boot/edge gates remain intact. A separate post-write lifecycle
receipt and monotonic journal will be required before routine boot.

## VPS10c — isolated database Guardian handoff review (HOLD)

The separate `scripts/staging-vps-database-guardian.mjs` composition
reuses the database-aware receipt precheck and the full existing VPS
recovery validator, including PostgreSQL, Redis, media and private
inputs. The receipt's independent-recovery digest binds the exact
JSON serialization of the existing VPS recovery evidence; that
evidence in turn binds the review and all report hashes. The barrier
and journal digests bind their exact private file bytes.

The proposed fixed-path reader uses the existing bounded, no-follow,
root-owned private recovery file reader with an injected trusted path
and operation-lock guard. It reads the barrier, transition receipt
and transition journal from the private staging directory; it does
not create or publish them. The composition requires a shared lock,
guard, independent signature verifier, runtime context collector,
recovery reader and clock. It checks the receipt bytes, verifies
the recovery gate twice, compares both fresh runtime observations
(except the observation timestamp), and rereads the private files
before returning. Missing evidence, revocation, expired evidence or
identity drift fail closed.

This is an isolated candidate handoff precheck with injected adapters,
not a daemon pre-start or post-cutover boot implementation. It does
not call the legacy boot path, remove the legacy deny marker, apply
firewall changes, start Docker or release writers. It does not validate
journal history semantics yet. The next stage must implement monotonic
journal validation and a separately reviewed trusted runtime collector,
signature verifier, and post-write lifecycle policy. Existing legacy
boot, resume and edge gates remain unchanged. A consistent handoff
still returns HOLD and never authorizes automatic boot or deployment.

## VPS10d — monotonic transition journal (HOLD)

The journal contract in `scripts/staging-vps-transition-journal.mjs`
binds a single operation, machine, legacy receipt, immutable candidate,
barrier digest and the three distinct volume identities. Entries are
strictly ordered, numbered, timestamped and linked by SHA-256 of the
preceding serialized entry (the first links to the binding). Each
entry includes a reviewed evidence digest.

The normal sequence is WRITERS_FENCED, FINAL_COPY_VERIFIED,
PREVIOUS_STOPPED, CANDIDATE_ISOLATED, WRITE_EXPOSURE_POSSIBLE and
TRAFFIC_RELEASED. INTERRUPTION is recorded as the terminal
`INTERRUPTED` event; it preserves the previously reached write boundary.
The boundary becomes POSSIBLE before any candidate writer can connect.
No later entry can reset it. A journal after possible exposure only
allows forward-recovery or reconciliation review, never automatic rollback.

Guardian now requires the exact journal bytes to match both the receipt
and an independently collected current checkpoint digest. It validates
the chain, operation and volume binding, pre-write phase and final-copy
manifest digest and rejects a journal that postdates the isolated receipt.
A historical valid prefix is rejected against a newer checkpoint.

The append planner returns proposed bytes, not a persisted entry. A
future trusted executor must hold the exclusive operation lock, durably
publish the extension (file and directory fsync), independently advance
and verify the current checkpoint, and only then permit a separately
approved writer release. A crash between either publication step is HOLD;
do not regenerate or truncate the journal to reconcile it automatically.
A hash chain alone cannot prove that history was not replaced by a
privileged actor, or that the current checkpoint was independently
obtained. There is no live journal writer, checkpoint store, automatic
recovery or deployment permission in this PR.

## VPS10e — durable journal publication and interruption tests (HOLD)

The file-store candidate in
`scripts/staging-vps-transition-journal-store.mjs` uses an exclusive
mode-0600 pending file, file fsync, same-directory atomic rename and
directory fsync. Its trusted caller must supply the existing shared
operation lock, root-owned path validation, writer/ingress fence guard
and the fixed private staging directory. No executable or privileged
entrypoint is provided. An orphaned pending file blocks both the
publisher and the fixed-path Guardian reader; it is never automatically
removed.

The publication coordinator requires an independently provisioned
checkpoint with operation ID, binding digest, sequence and journal
digest. Explicit sequence zero is required for genesis; a missing
checkpoint is not permission to initialize. The independent checkpoint
adapter must provide durable atomic compare-and-set. The local journal
is validated against the current checkpoint before publication, both
are reread before mutation, and the new pair is verified after advancing
the checkpoint. Publication failures do not roll back the journal or
release writers. A stale or missing checkpoint, changed journal,
or incomplete publication remains HOLD. If a checkpoint advance
committed but its acknowledgment was lost, reinspection of the matching
pair retains the recorded phase and write boundary, not a retry of the
previous phase.

The tests use disposable local directories and a synthetic checkpoint
adapter, including a child process killed with SIGKILL after local
publication but before checkpoint advancement. They demonstrate
fail-closed interruption behavior, not physical power-loss durability
or a real independent checkpoint service. An off-host authenticated
checkpoint implementation, signed operator package, trusted fence and
runtime adapters, separate post-write lifecycle and independently
verified restore remain prerequisites for live cutover. No journal,
barrier or checkpoint is written on the current VPS by this PR.

## VPS10f — signed transition code package review (HOLD)

Reuse the existing manual, main-only
`staging-home-code-bundle.yml` workflow. It requires both exact-source
main CI workflows to succeed and attests the manifest binding the
tracked scripts/infra archive to the source SHA and workflow run/attempt.
Do not introduce a second signing authority or sign a PR branch.

Once the exact reviewed main is green, an operator may separately
dispatch the workflow with its exact source SHA. Download the resulting
manifest and archive to restricted storage. Using an independently
reviewed verifier, a trusted Git repository with sufficient history and
an independently established installed source revision, run the
transition-specific review:

```sh
node scripts/staging-home-code-bundle.mjs review-vps-transition <target-sha> <run-id> <attempt> <artifact-directory> <current-sha> <reviewed-local-repository>
```

This extends the existing signed-package and forward-only source review
without changing its manifest or signature policy. It requires the
fixed transition module, policy, recovery gate and systemd/boot-hook
inventory in the exact reviewed Git tree. It reports the SHA-256 of the
full tracked listing and of the required subset (path, Git blob identity
and mode). It rejects missing members, unsafe tracked types and paths,
non-forward lineage or any difference between the signed archive and
the archive regenerated from reviewed Git objects.

No candidate archive is extracted, installed or executed. These
inventory fingerprints do not verify the actual installed tree,
effective boot hooks, or the semantic safety of future source changes.
Before installation, independently review the current code history,
effective service configuration, writer and ingress fences, package
ownership, durable update/recovery procedure and all remaining live
transition gates. Preserve private receipts, locks, journals and the
legacy barrier across a code update. An actual signed package run and
independent verification remain separate acceptance steps. The
independent checkpoint service, trusted runtime and fence adapters,
transition-receipt signature verification, post-write lifecycle and
independent restore are still required. No VPS mutation or GO is
authorized.
