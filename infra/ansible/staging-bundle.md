# INF09a — staging host configuration assembly

The first signed pilot has passed its source CI, publication and disposable
rehearsal. Reuse the existing inactive OpenTofu roots and pinned Ansible
controller. This role stages reviewed configuration candidates, not live
configuration. It does not install packages, enable services, change firewall
rules, connect over SSH or provision infrastructure.

## Candidate contract

The `staging_bundle` role requires the local staging fixture and its exact
environment marker from `host_layout`. It copies the existing SSH candidate,
local-CA Caddyfile, staging environment example, Docker daemon candidate and
[systemd edge unit](../services/README.md) without maintaining duplicate
templates. Files are private (0600); the containing directory is 0700. The
bootstrap plan records the intended Ubuntu 24.04 AMD64 host, named operator,
proposed packages and required private inputs by name, never their values.
The Docker and Caddy packages are candidates. The [package bootstrap rehearsal](../bootstrap/README.md)
validates signed repository setup and selected vendor versions; the upgrade
policy, systemd activation and real ownership remain separate work. Docker
group membership is not granted. The [private staging input contract](staging-secrets.md)
validates synthetic credentials and environment isolation separately.

Run the existing validation entry point:

```sh
bash infra/ansible/verify.sh
```

Its network-isolated nonroot container checks the original layout, assembles
the staging candidates, rejects production and mismatched environment markers,
checks idempotence, detects simulated content and mode drift in check mode
without modifying the files, then repairs the drift and verifies exact source
bytes and modes. Both real inventories remain empty. The fixture is not a
remote bootstrap playbook and cannot establish real Ubuntu ownership, SSH,
firewall enforcement, package installation or systemd behavior.

## Remaining staged work

- INF09a: further prepare reviewed host/service configuration and state/input
  contracts; retain inactive roots and empty live inventories.
- INF09b: immutable digest-only deployment automation, migration and rollback
  gates, private inputs and service checks.
- INF09c: clean local Ubuntu VM rehearsal, including installation, actual
  ownership, access recovery, service activation and repeat deployment.
- INF09d: separately approved staging-only VPS, current gross-cost review,
  private state and access setup, reviewed plan/apply.
- INF09e: external staging acceptance, actual HTTPS and critical authenticated
  journeys, recovery and operational evidence.

The existing monthly ceiling is EUR 50. No procurement, real provisioning,
DNS mutation or external staging is authorized by this slice. Production and
Beta remain NO_GO.

## VPS01 — dedicated VPS host readiness candidate

Under #351 and INF09d, the owner-selected Contabo staging host is a separate
candidate from home staging and the disposable VM lab. This does not replace
the production hosting decision. The read-only inventory reuses the existing
Docker, mount, empty-host, port and subnet checks, with an explicit VPS mode:

```sh
node scripts/staging-home-host.mjs first-install vps
```

Require Ubuntu 24.04 on Linux AMD64, at least four available logical CPUs,
8 GiB of OS-visible memory (not advertised capacity), 40 GiB of available disk,
and a canonical /var/lib/docker data root on the same ext4 root filesystem as
/srv/ovranto/staging. Refuse existing containers, volumes, custom networks,
occupied staging/dependency ports and overlapping staging subnets. Images
already cached by digest are not deployment state.

These are conservative candidate entry thresholds, not load-test evidence.
Run elevated inventory only from a reviewed root-controlled installation.
The result never authorizes deployment. VPS01 does not extend the privileged
installer's accepted profiles, consume approvals, create secrets, start
dependencies, alter firewall rules, enable the connector or authorize Beta.
Signed release, restore, persistent service lifecycle and independent edge
acceptance remain separate gates.

## VPS03a — signed installation orchestration contract

The dedicated VPS candidate follows the existing signed release and
recovery sequence under Epic #323, with #351 retained as historical evidence.
The injected orchestration requires an explicit VPS-only confirmation,
synthetic-only target, machine identity SHA-256 and current boot ID.
A separately trusted adapter must observe local identity and validate
private inputs before approval and before mutation stages. The existing
empty-host inventory, recovery review, signed pair verification, exact
Compose model, isolation, explicit migration and health gates remain.

VPS acceptance uses a separate adapter and cannot be written as a normal
home receipt. The candidate never authorizes home lifecycle or ingress.
Tests use synthetic observations and mocked mutation adapters, not live
host evidence. The privileged request validator, trusted executor and
manual CLI still reject VPS activation. A subsequent reviewed slice must
implement local observation, root-owned exact approval consumption,
separate durable acceptance and negative activation tests before any
actual deployment. No rollback, restore, Beta or production approval.

## VPS03b — trusted manual installation boundary

The separate VPS entrypoint now uses the existing reviewed root-owned code
tree, exact one-shot approval, exclusive lock, signed release pair, recovery
review and isolation adapters. It reads the local machine identity and boot
ID from fixed host files and checks the binding and approval expiry at
privileged command boundaries. Private input checks are delegated to VPS02.
No raw machine ID, private inputs or rendered Compose config are published.

VPS acceptance is written exclusively to vps-acceptance.json with the
observed binding, projected runtime evidence and false home lifecycle and
ingress flags. Existing VPS acceptance also blocks first-install retries.
The normal home and VM lab receipts retain their own formats.

This is a manual synthetic-only installation path, not permission to run
it. The owner must review exact signed release, off-host recovery evidence,
local and remote ingress closure and the installed code before approving
any real execution. No boot lifecycle or Cloudflare activation is included.
The live Contabo runtime and recovery gates remain unverified by this PR.

## VPS04a — bounded boot lifecycle policy

The dedicated VPS may eventually resume only the previously accepted
immutable containers. A proposed reusable owner boot approval binds the
entire VPS acceptance envelope and machine identity, expires within 30 days
and does not authorize ingress, migrations or a new release. The existing
installation receipt stays unchanged. A different release, changed receipt,
expired approval or different machine requires review and new approval.

Before Docker starts on every boot, a separately trusted adapter must
establish that Docker daemon and socket are inactive, containerd has no
running tasks, ingress is closed and the boot gate is held. The injected
policy reuses offline firewall preparation, refuses existing policy drift,
and binds the resulting evidence to the exact approval, current boot ID
and accepted firewall digest. Live firewall verification remains mandatory.

No privileged adapter, systemd unit, automatic enablement or actual boot
approval is introduced here. VPS04b must implement and test the trusted
boot guard, exclusive locking, persistent approval revocation, recovery
review and existing-container start path before any live activation.
No migration, image pull, volume recreation or automatic restore belongs
in the boot path. Cloudflare remains a separate gate.

## VPS04b — trusted boot guardian and resume candidates

The boot guardian requires the exact VPS receipt and bounded reusable
approval from VPS04a, fresh recovery review, root-owned inputs, a closed
local edge and both effective Docker dependency edges. It holds the
existing exclusive operation lock, refuses an active daemon or socket and
remaining containerd tasks, verifies the accepted firewall digest, and
publishes exclusive current-boot evidence in /run/ovranto-vps-boot.
Both Docker entrypoints independently recheck the evidence, live firewall,
machine identity and the still-present approval before starting.

The candidate Docker service drop-in orders existing-container resume
after daemon readiness. Resume rechecks approval and live isolation,
requires independent recovery review and the VPS02 inputs, refuses
unrelated resources and uses the existing exact container ID start and
health sequence. It never runs migrations, recreates containers, pulls
images or opens ingress. Approval revocation or expiry blocks new starts
and subsequent resume steps, not already-running containers. A failed
resume preserves state; no automatic destructive cleanup or retry.

The two candidate units and both vendor drop-ins are an atomic deployment
set requiring separate owner review and a dedicated host rehearsal.
Do not install or enable them on an unaccepted host or copy a drop-in
alone. The guardian is not continuous runtime firewall monitoring.
Recovery evidence is valid for at most seven days, even if the reusable
approval is valid for longer. Review renewal and a manual failure recovery
procedure before unattended use. Real systemd boot, socket activation,
shutdown, revocation, network isolation and recovery acceptance remain
mandatory on Contabo; no current deployment or Beta authorization.

### VPS07d — cold-boot ordering regression

The first dedicated VPS cold boot exposed an ordering cycle: the vendor
Docker socket is ordered before `sockets.target`, which precedes
`basic.target`, while the guardian requires containerd after basic boot.
Systemd dropped the socket start job. The guardian prepared the firewall,
but the automatic Docker/resume transaction did not complete. A later
explicit Docker start used the unchanged guardian and pre-start gates.

Treat the Docker socket as a late-boot socket with
`DefaultDependencies=no` and explicit sysinit and shutdown ordering. Keep
both guardian dependencies, both pre-start checks, and the daemon's
dependency on its socket. The offline service fixture verifies the full
default/sockets/multi-user target graph with vendor Docker/containerd
units and both enabled-unit links. Removing the socket override must
reproduce the original ordering cycle, including when systemd drops a
job instead of returning a failure.

The regression is parser evidence only. Install only reviewed signed
candidate bytes; repeat actual cold boot, existing-container identity and
health, socket activation, shutdown and revocation acceptance before
marking autonomous boot ready. Do not restart or bypass the guardian
to work around an ordering failure. Ingress remains separately gated.

### VPS07d.3 — bounded resume verification and interrupted operation

After the first cold-boot ordering failure, the manual guarded Docker
start restored all eight existing containers to healthy state. The resume
unit nevertheless reached its 1200-second timeout before completing all
probes. The terminated process left the exclusive operation lock in place.
Healthy containers alone are not a successful resume receipt.

The closed-unit guard now batches the same Docker dependency properties
and all eleven edge/connector states into one bounded systemctl observation.
It rejects missing, duplicate, unexpected or malformed records, and
requires the same guardian edges and inactive states on every invocation.
No snapshot is reused across guards or privileged commands. Approval,
recovery, trusted paths, connector evidence, live firewall and exact
runtime identity checks remain unchanged. Retain the timeout pending
measured live acceptance; a parser or command-count regression is not
end-to-end timing evidence.

If a timeout or interruption leaves the operation lock, preserve it and
the journal. Do not retry, reboot, enable ingress or delete the lock
automatically. An operator must independently establish that the failed
invocation and all child commands have ended, no concurrent operation is
active, the original accepted container/volume/network identities and
firewall are intact, and connector/edge state is closed. Capture the lock
ownership, inode, mode and failure evidence. Separately approve and record
any lock recovery before the next guarded operation; do not treat this
document as authorization to remove a lock. Rehearse cancellation,
recovery, exact runtime probes and cold boot with reviewed signed code
before unattended acceptance.

## VPS05a — independent recovery evidence

Reuse the INF06 PostgreSQL PITR/pgBackRest, Redis multipart AOF and
Restic coordinated media recovery candidates. Do not point the legacy
production backup script at the staging host or treat its daily logical
backup as the one-hour recovery point objective.

The proposed VPS evidence contract supplements the existing mandatory
first-install recovery review after local acceptance. It binds the exact
VPS acceptance envelope, original review and independent restore-machine
identity, encrypted off-host repository identity, common quiesced recovery
point at or after local acceptance and three snapshot identities. A separate
redacted report covers
private inputs and independent key recovery. The existing one-hour RPO,
four-hour RTO and seven-day freshness checks remain mandatory. A report
digest is not proof of encryption, storage independence or actual restore.

PostgreSQL is the business-state authority. Verify restored schema and
migration ledger; Redis must preserve active security counters and TTLs,
not just answer PING. Reconcile avatar references, hashes and current
privacy tombstones before exposing restored data. Keep dispatch and
ingress closed until delivery and authorization reconciliation is reviewed.
Mailpit remains disposable and is excluded from durable backup scope.

The owner must choose independent storage and key custody, define
retention and schedule against measured recovery objectives, and review
real restore evidence before activation. No paid provider, credentials,
backup timer, actual snapshot, retention deletion, restore or deployment
is introduced by this policy. Initial installation still requires the
existing independent restore review, not an already-installed VPS receipt.

## VPS05b — post-acceptance recovery gate

The initial installer retains its existing recovery-review contract.
After local acceptance, unattended boot and VPS resume require the
stronger VPS05a evidence instead, in a separate root-owned 0700 directory
/etc/ovranto/staging-home/vps-recovery-review. The only allowed files are
evidence.json, review.json, postgres.report, redis.report, media.report
and privateInputs.report, each root-owned, single-link and mode 0600.
Reports must be redacted. No backup archives, private keys or credentials
belong in this evidence directory.

The offline boot guardian, both Docker pre-start hooks, resume admission,
each container start and the final runtime probe revalidate the review.
Missing, stale, tampered or wrong-host evidence blocks new starts.
The legacy home and VM lab recovery contracts are unchanged. This is not
continuous runtime monitoring and does not stop already-running workloads.
If recovery evidence expires, a new independently reviewed report is
required; do not extend its timestamps or manufacture a report from CI.

For first commissioning, keep the local synthetic installation isolated,
perform the real independent backup and restore drill, then provision
the reviewed VPS evidence before installing the automatic boot units.
The provider, credentials, backup transport, scheduling, retention and
actual restoration still require separate review and commissioning.
No live backup engine or timer is activated by this slice.

## VPS06a — owner-only edge admission policy

The dedicated VPS reuses the five exact staging routes, private Unix TLS
origin, distinct Access audiences and existing read-only Access audit.
It does not reuse VM lab approvals. A VPS connector launch is bound to
the accepted runtime, current boot approval and machine/boot identity,
owner-only Access review, CA, origin invocation and socket identity,
reviewed unit/code/binary/config digests and dedicated connector UID.
The VPS05b independent recovery evidence is required.

The proposed launch window is at most five minutes and the renewable
owner-reviewed lease at most 24 hours, never beyond the boot approval.
No automatic renewal or start is introduced. Before launch, a trusted
adapter must independently collect complete authenticated tunnel replica
inventory and verify zero active connectors. During monitoring it must
bind exactly one active replica to the locally observed worker ID.
The policy checks the inventory on both sides of the five-route Access
audit and rejects configuration drift, broader access and expiry.
This does not establish global MFA, actual worker identity or cloud
inventory completeness by itself.

VPS06b must implement trusted local observation (including accepted
running containers, firewall and recovery evidence), separate private
origin approval, actual replica API collection, one-shot launch
consumption, worker gate, ACL and egress lifecycle, bounded monitoring
and fail-closed teardown. It must avoid using the boot guard's
closed-origin assertion as an active-edge check. A subsequent live
rehearsal must verify all five Access audiences, current MFA policy,
origin TLS, BPF/port isolation, expiry, revocation and zero competing
replicas before longer-lived operation. The proposed 24-hour limit is
subject to owner review; no live connector or DNS change is authorized.

## VPS06b.1 — trusted manual private origin

The VPS-specific private origin uses the exact existing private Unix TLS
Caddyfile and a separate static systemd candidate. It requires an accepted
running VPS, current boot preparation and live application firewall,
post-acceptance recovery review, a closed connector boundary and a
one-shot root-owned origin approval. The approval binds the current
machine, boot, accepted receipt, boot approval, Caddy UID and exact unit,
configuration and binary digests. It has a five-minute launch window;
the isolated origin is limited to one hour and must fit inside the
remaining boot approval. Approval consumption is exclusive and durable.

The root pre-start check is specific to the activating private origin.
It does not weaken the boot guardian's closed-origin assertion.
The origin runs as Caddy, with a private runtime directory, persistent
local CA state, Unix socket only, no connector ACL grant, no token and
no automatic start. Stop it before runtime maintenance. The one-hour
local origin rehearsal ceiling is not the proposed 24-hour connector
lease; longer operation needs a separately reviewed guardian lifecycle.

The existing manually staged VPS unit must not be used as an accepted
origin: compare the installed unit and Caddyfile against reviewed code
before commissioning. The actual TLS CA, socket ownership, BPF policy
and local origin health still require host verification. The following
slice must implement trusted active-origin observation, authenticated
replica inventory, connector approval consumption, ACL/egress lifecycle
and worker supervision. No Cloudflare or VPS activation is authorized.

## VPS06b.2 — authenticated replica inventory adapter

The read-only adapter implements the VPS06a observeReplicas contract
using the dedicated Cloudflare Tunnel connections GET endpoint, scoped
to the reviewed account and tunnel. See the
[Cloudflare API contract](https://developers.cloudflare.com/api/tunnels/connections/methods/list/).
Do not infer replica absence from the deprecated tunnel metadata
connections field or the dashboard status. Multiple edge connections
from one connector count as one replica, not competing hosts.

The adapter rejects incomplete result metadata, duplicate IDs,
unrecognized or empty connector connection sets, configuration-version
drift and ambiguous pending reconnect state. It never ignores a
competing connector based on the deprecated reconnect flag. Only an
empty complete inventory may pass launch admission; monitoring requires
the exact independently observed local connector ID. The reader uses
a fixed GET URL, rejects redirects, bounds response size and time, and
emits only a redacted projection or fixed failure.

This is one read-only adapter, not a distributed lock or proof that a
different host cannot connect immediately after the audit. Live
response compatibility and locally observed connector identity must
be verified before activation. Trusted active-origin observation,
one-shot approval consumption, ACL and egress enforcement, worker
supervision and teardown remain outstanding. No real token is read,
no network request is sent in tests and no service is enabled.

## VPS06b.3 — bounded connector guardian session

The injected guardian session composes the VPS admission and replica
contracts with the existing VM guardian's resource ordering: fresh cloud
admission, atomic approval consumption and durable ownership, checked
port policy, directory and socket ACL grants, repeated admission,
worker start and exact locally observed connector identity. Local
checks surround cloud audits; the monitor repeats cloud verification
every 20 seconds after the previous audit completes.

The initial pilot is capped at 780 seconds and the approved lease,
using both wall and monotonic time. This does not authorize the eventual
24-hour operation. Teardown stops the owned worker and confirms it is
stopped before revoking ACLs and removing its own port policy. Partial
failure must retain ownership evidence for manual recovery; never flush
the accepted application firewall.

This slice is a dependency-injected orchestration implementation, not
a privileged entrypoint. A trusted host adapter must implement atomic
approval consumption, durable resource records, exact ACL and port
policy ownership, active-origin and worker observation, process and
systemd deadlines and idempotent cleanup. It must ensure local monitoring
during slow cloud requests and bound every external operation. The
session alone cannot recover from a process kill or guarantee cleanup.
No actual credential, firewall change, unit installation, connector
activation or automatic restart is authorized by this slice.

## VPS06b.4a — durable Guardian ownership

The VPS Guardian state adapter uses the trusted installed root, the
existing operation lock and fixed root-owned private records. It consumes
vps-connector-approved.json into an exclusive approval-ID-specific record
before publishing vps-connector-active.json. Both records must be durable
and verified before returning ownership to the session. A crash between
records burns the approval without granting any resource mutation.
Existing active or consumed records are never overwritten.

Historical ownership binds the exact consumed approval, boot approval
snapshot, machine and boot identity, Guardian invocation, context and
bounded pilot deadline. It can be read after expiry to identify resources
for cleanup, not to authorize a worker. A different boot, missing or
altered record requires manual review. Ownership alone does not prove
that an ACL or firewall table was created by this session; subsequent
resource-specific records and live verification are still mandatory.

The trusted adapter has no default observation collector or CLI.
A future Guardian must supply fresh observations under the operation
lock and implement resource-specific ownership, worker gates and
idempotent teardown. This slice does not start or stop any services,
modify ACLs or nftables, read credentials or activate ingress.

## VPS06b.4b — owned ACL and egress resource adapter

The VPS resource adapter reuses the existing exact UID/port policy
and ACL contract. It uses a separate ovranto_vps_connector nftables
table; VM and application firewall names remain unchanged. The
reviewed rule digest, durable intent, exact kernel rule verification
and table/chain/rule handles bind the firewall to the active Guardian.
ACL intents bind the exact Caddy-owned directory and socket device
and inode before granting only the dedicated connector UID access.

Cleanup requires a separately trusted stopped-worker guard. It
revokes only recorded, exact ACL grants and removes only the
verified, receipted connector table. Missing or altered ownership,
replaced inodes or kernel handles block mutation. If a crash occurs
after table creation but before its receipt is durable, retain the
table for manual review. No application firewall flush is permitted.

The fixed-path privileged adapter uses the existing operation lock
and trusted code checks, but requires an independently implemented
active-origin/worker guard. No default guard, live CLI, worker start,
systemd activation or credentials are introduced. Synthetic tests
exercise partial failure and resource replacement; actual kernel
and ACL behavior on Contabo must be rehearsed before activation.

## VPS06b.4c — trusted local Worker gate candidate

The separate active-origin runtime guard rechecks current boot and
accepted runtime, exact origin and Guardian invocations, installed
unit digests, live application firewall and independent recovery
evidence. It does not relax the closed-origin boot guard. The worker
gate additionally verifies its own systemd pre-start process,
BPF attachments, reviewed binary/configuration, owned ACL and egress
resources and the systemd-loaded credential layout and digest.

The one-shot ready record binds the exact durable session and consumed
approval. Its lifetime is at most 30 seconds and cannot exceed the
launch window or pilot deadline. The gate publishes an exclusive
worker invocation record before removing readiness; interrupted
publication blocks another start. A started record is authorization
evidence, not proof the process or tunnel actually started.

The candidate worker unit is static and explicitly hard-blocked by
ExecStartPre=/usr/bin/false. The future reviewed Guardian must supply
the actual installed unit and code, fresh cloud admission, ready
publication, worker observation including the actual connector ID,
bounded supervision and cleanup before removing that block. The
local check is not a live acceptance or cloud audit. No unit is
installed, no actual credential read and no tunnel started here.

## VPS06b.4d — Guardian adapter composition and finalization

The composition connects the reviewed durable approval, ACL and egress
adapters to the bounded Guardian session. It publishes one-shot Worker
Ready under the resource lock, then releases that lock before external
systemd start so the worker pre-start gate can independently acquire it.
Finalization requires stopped-worker evidence and no resource markers,
archives the exact historical worker evidence, retains the consumed
approval and removes active ownership last. Interrupted finalization
can reuse the exclusive completion record without granting a new start.

The composed trusted session still requires an actual independently
reviewed host controller for admission collection, local connector ID,
bounded systemd supervision and stopped-worker proof. The worker unit
remains explicitly blocked. No live command, token, unit installation
or host mutation is part of this change. Actual crash recovery including
a stale operation lock, ambiguous kernel ownership and reboot remains
subject to separate manual review and host acceptance.

## VPS06b.5 — trusted worker observation and stop control

The local host controller binds connector identity to the exact worker
invocation, PID, executable, UID, process start ticks, cgroup and
reviewed binary. It reads the generated connector ID from the matching
boot and invocation in trusted journald metadata, not from the remote
replica list. The source log contract is documented in
[Cloudflared configuration code](https://github.com/cloudflare/cloudflared/blob/master/cmd/cloudflared/tunnel/configuration.go).
Missing, duplicate or unrecognized journal entries fail closed; the
actual installed version and journal format need a host rehearsal.

Shutdown proof requires an inactive or failed worker, no main/control
PID, no cloudflared processes, no populated worker cgroup and no worker
jobs. The stop adapter can target only the exact owned invocation with
historical started evidence. An ambiguous pre-start or interrupted
state requires manual review. No cleanup occurs in the stop adapter.

This supplies trusted worker observation and stopped-worker proof to
the Guardian composition. Admission collection, fresh authenticated
cloud audits, service start and crash orchestration still require
integration and acceptance. The candidate unit remains hard-blocked;
no host service is installed, started or stopped in these tests.

## VPS06b.6 — admission collector and service supervisor candidate

The trusted Guardian collector reads fixed root-owned inputs, current
VPS receipt and boot approval, owner Access review, local origin CA,
exact installed unit/configuration digests and socket identities.
It verifies the accepted running runtime, application firewall,
independent recovery evidence and dedicated connector identity.
Before consumption it requires a closed worker and pending approval;
after consumption it binds observations to durable active ownership.
During monitoring it requires the locally observed connector ID.

The supervisor connects the existing session, resource, worker-gate
and shutdown adapters. Access and replica readers share a 45-second
audit deadline, 20-request budget and 4 MiB per-response limit.
The read-only API verifies the expected configuration version;
no Cloudflare configuration is changed. Worker start remains subject
to the independently locked Worker Ready gate.

Both static Guardian and Worker candidates retain the explicit
ExecStartPre=/usr/bin/false block. No real credentials, services,
or host resources are used by the synthetic tests. This is not
authorization to remove the gates: a dedicated acceptance review
must establish actual systemd ordering, admission timing, local
monitoring during slow requests, journal and BPF compatibility,
owner-only Access/MFA, manual approval provisioning, interrupted
startup, and cleanup after process kill or stale lock. The candidate
does not yet install an automatic crash cleanup hook. Retain state
and isolate the host if shutdown cannot be proved. Long-lived
operation remains outside this bounded pilot contract.

## VPS07a — pre-commissioning integration audit

The reviewed VPS06 candidate is not approved for live operation. Both
connector units retain their explicit false pre-start gates. The
following audit applies to the dedicated staging VPS, not production.

### Closed-boundary correction

Boot, private origin and pending Guardian admission now reject
unresolved connector ownership, ready/started records, ACL and firewall
intents/receipts, foreign home/VM receipts and either connector nftables
table. Only pending Guardian admission permits its own pending approval.
Historical consumed and completed records are retained. No automatic
deletion or firewall mutation is performed. If a reboot leaves old
ownership evidence, even Docker boot/resume is blocked until reviewed;
this deliberately trades unattended availability for a closed boundary.

### Remaining commissioning blockers

| Area                  | Required acceptance evidence                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host and installation | Verified exact installed tree, trusted binaries, resource inventory, signed release/rollback pair and private inputs                                                 |
| Recovery              | Independent encrypted off-host backup and actual isolated restore, both before installation and post-acceptance; renewal and manual recovery when the VPS is offline |
| Boot and resume       | Real offline firewall preparation, Docker service/socket dependencies, fresh review, reboot and shutdown rehearsals                                                  |
| Origin                | One-shot approval provisioning, actual Caddy CA/socket/TLS and five upstream probes, effective service/BPF isolation                                                 |
| Guardian timing       | Measured admission and pre-start durations, deadline margin, monitor resource checks during slow cloud responses, stop ordering                                      |
| Worker                | Installed cloudflared version, trusted journal ID, credential mount, UID/port policy and actual worker readiness                                                     |
| Crash recovery        | Interrupted approval, orphaned resource records, stale lock, kill and reboot; independent stopped-worker proof and reviewed manual recovery                          |
| Cloudflare            | Read-only live inventory, five exact Access audiences, verified MFA, no competing replica; owner-approved bounded pilot                                              |

Do not infer live readiness from synthetic tests or a successful CI run.
The initial owner-only pilot is distinct from permanent staging access.
No gate removal, service installation, remote credential access or
public ingress is authorized by this audit. Start the next commissioning
step with a read-only host inventory and report any mismatch before
installing the reviewed bundle.
