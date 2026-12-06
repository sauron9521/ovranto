# INF09c.1 — local Ubuntu VM acceptance plan

Status: **BLOCKED on local host capacity and hypervisor preparation.** This
is a reviewable operator plan, not an active provisioning script. No VM,
host package, system service, firewall, SSH configuration, cloud inventory
or live deployment is changed by this slice.

## Entry evidence and limits

The [INF09b.4c signed rollback run](https://github.com/sauron9521/ovranto/actions/runs/46189610543)
passed; see the [reviewed evidence](https://github.com/sauron9521/ovranto/issues/351#issuecomment-7245805609).
It proves disposable same-schema runtime switching with retained state,
not schema-changing compatibility, backup restoration or persistent-host
boot behavior. The VM work must not repeat the disposable test and call
it persistent-host acceptance.

Read-only local host inspection on 2026-11-28 found Linux Mint 22.3,
amd64, four CPU cores, available AMD-V and readable/writable KVM device,
but no QEMU/libvirt management tools. Available memory was approximately
4.7 GiB; only 11 GiB was free on the 93%-used Linux filesystem. Other
partitions were not inspected for free space or write suitability.
A read-only reassessment on 2026-12-04 after the CPU upgrade found
Linux Mint 22.3, AMD Ryzen 7 5700X (8 cores / 16 logical CPUs), AMD-V
and readable/writable KVM. QEMU and virsh were still absent. The Linux
filesystem had approximately 26 GiB free (82% used), and available
RAM was approximately 6.6 GiB out of 11 GiB reported by the OS.
CPU capacity improved, but disk, available memory and hypervisor
preparation still fail the proposed entry gates below. These are
point-in-time observations, not a reservation of resources.

An existing development Docker daemon and existing development checkouts
must remain untouched. Do not install packages, delete caches, prune
Docker, remove snapshots, resize partitions or mount other disks as part
of this PR.

## Proposed disposable guest and resource gate

Use QEMU/KVM with libvirt, a clean Ubuntu Server 24.04 LTS amd64 guest
matching the [package candidate](../../infra/bootstrap/README.md).
Verify the official image checksum and its signed checksum manifest
using a trusted Ubuntu signing key before installation. Record exact
image identity, source and verification result. Use a named disposable
guest with a distinct disk and private NAT network (no bridge or public
port forwarding), no shared writable development directories, Docker
socket, live database or credentials. Keep the local console available
for recovery. Use a distinct synthetic SSH key and environment marker.

Initial **proposed** lab allocation: 2 vCPU, 6 GiB RAM and a 60 GiB
virtual disk. These are planning values, not measured production sizing.
Before creating the guest, require at least 80 GiB available on its
selected host filesystem (guest maximum plus working headroom) and
8 GiB available host RAM (guest plus host headroom). Recheck immediately
before execution; reduce competing workloads only with operator approval.
If the host cannot meet these conservative thresholds, stop and revise
the allocation based on measured image/working-set requirements or use
another authorized host. Thin provisioning is not permission to
overcommit. Do not choose an unmounted partition solely by its size.
Guest sizing and storage destination require owner review before changes.

## Ordered slices and evidence

| Slice    | Scope                                     | Required observed acceptance                              |
| -------- | ----------------------------------------- | --------------------------------------------------------- |
| INF09c.1 | Read-only host assessment and plan        | Recorded blockers, bounded scope, reviewed resource gate  |
| INF09c.2 | Clean guest and package bootstrap         | Signed image, private guest, patched OS, vendor versions  |
| INF09c.3 | Host layout, access and service contracts | Real ownership, access recovery, systemd and loopback     |
| INF09c.4 | Signed persistent staging candidate       | Verified digests, explicit migration and health gates     |
| INF09c.5 | Reboot, failure and repeat deployment     | Persistent state, no implicit migration, measured results |
| INF09c.6 | Review and cleanup decision               | Evidence matrix and explicit next-stage owner decision    |

### INF09c.2 — guest and packages

- Confirm guest identity, disk space, memory, private networking,
  console recovery and systemd as PID 1. Never infer guest identity from
  a hostname alone; verify virtualization, environment marker and target.
- Reuse the signed repository and vendor version policy in
  [INF09a.2](../../infra/bootstrap/README.md). Review current security
  patches, repository keys, package availability and changes to the
  pinned candidate before activation. No unsigned installer or silent
  version fallback.
- Record package versions and actual service state. Prove Docker and
  Compose work inside the guest, not through the host daemon.
- Stop if package authentication, patching or resource checks fail.
  No host system configuration is authorized by this plan.

### INF09c.3 — layout, access and service contracts

- Reuse [host layout and staging bundle](../../infra/ansible/staging-bundle.md),
  [private input policy](../../infra/ansible/staging-secrets.md) and
  [systemd service contracts](../../infra/services/README.md). Do not
  duplicate templates or activate the real Ansible inventories.
- Verify actual root/operator/service ownership and modes, SSH positive
  and negative access, and console-based access recovery before applying
  restrictive SSH changes. Docker access is privileged.
- Review effective daemon settings against vendor units, validate config
  before activation, verify bounded logs and absence of a TCP daemon
  listener. Keep package-default Caddy inactive; validate guest edge
  unit, file ownership, loopback-only binding and real cgroup/BPF behavior.
- No external DNS, tunnel, firewall opening or public TLS. Prove private
  HTTPS with a trusted guest-local test CA and correct hostname.
- Existing edge unit is explicitly started, not enabled on boot. A
  persistent runtime/boot contract needs separate review before
  enabling any service. The HST07b.6 read-only check is not a boot
  service. Do not add an implicit migration dependency.

### INF09c.4 — signed persistent staging candidate

- Reuse [signed release verification](../../infra/docker/staging-release-verification.md),
  [integrated model](../../infra/docker/staging-integration.md) and
  [failure policy](../../infra/docker/staging-deployment-recovery.md).
  Recheck artifact freshness, exact source and publisher identities,
  attestations, cached/pulled digest identities and authorization.
  Renew expired artifacts through the existing reviewed release process.
- A persistent guest needs a separately reviewed model and runner:
  the disposable integrated rehearsal deliberately removes loopback
  publications, disables restart and cleans up all fixture state.
  Never run its disposable cleanup against the persistent guest project.
  Validate explicit project identity, private volumes, isolated inputs,
  no local builds or mutable image tags, and no published ports under
  the HST-A2.1 direct-address candidate. Never publish database, Redis
  or SMTP ports.
- Reuse the reviewed [home-hosted staging contracts](../../infra/docker/home-hosted-staging.md)
  through HST07b.6 instead of building another executor. They provide
  signed release and rollback evidence checks, private input and
  recovery-review gates, isolation, health probes and exclusive local
  acceptance recording. Review applicability inside the VM; the
  code is not evidence of an installed or accepted guest.
- Before first install, verify the HST-A2.1 private direct-address
  candidate resolves the internal-bridge reachability issue, review actual firewall
  enforcement and establish a project-specific boot guard. Require
  an independently reviewed restore drill with off-host evidence and
  current release-bound rollback evidence. Do not reuse the trial
  browser network, or start an automatic restart policy without the
  reviewed boot protection.
- Start authenticated dependencies, wait for health, execute the explicit
  reviewed forward migration once, then start API and web applications.
  Require functional authenticated smoke, SMTP capture and private HTTPS
  route/rewrite checks before edge acceptance. Do not seed real data or
  send mail externally. A failed migration freezes the rollout.

### INF09c.5 — persistent lifecycle

- Establish a synthetic authenticated account and state markers, record
  exact runtime identities, schema/ledger, volume identities and data.
  Reuse the HST07b.6 root-owned local acceptance receipt and inactive
  read-only systemd check; verify the trusted executable and installed
  path prerequisites inside the guest. The check detects runtime
  identity, health, network membership, private addresses, no published ports and firewall
  drift; it does not restore firewall rules or start containers.
- Only after the separate boot guard and firewall restoration gates
  are accepted, reboot the guest under the reviewed systemd/runtime policy, observe
  service ordering, dependency health, recovery and private HTTPS.
  Verify that no migration or seed ran implicitly, all persistent state
  survives and an authenticated read/write still succeeds.
- Exercise repeat deployment without resource duplication, a bounded
  dependency/service failure and safe refusal before migration on bad
  evidence. Record measured timings and logs without secrets.
- Do not automate database downgrade, restore or incident rollback.
  Verify failure behavior against the existing advisory policy.

### INF09c.6 — review

Record exact guest OS/image, package and release identities, test dates,
operator, redacted checkpoints, resource use, timings, PASS/FAIL/BLOCKED
per gate and outstanding risks in #351. Separate private evidence from
public summaries. Cleanup only explicitly identified disposable guest
resources after owner review; do not delete evidence or host data.
Success on the local VM is not real staging, production or Beta GO.
Neither the merged HST07b.6 contract nor the temporary rootless staging
trial is evidence of INF09c.2–6 completion. The current VM gate remains
BLOCKED; no host installation or VM creation is authorized here.
INF09d (staging VPS) requires separate owner authorization and current
cost review; INF09e external staging evidence remains pending.

### INF09c.5 — manual accepted VM lab lifecycle candidate

The signed installer package may include the separate VM lab actions in
`scripts/staging-home-resume.mjs`. They read only the root-owned
`vm-lab-acceptance.json` wrapper, not a promoted home receipt. The original
installation boot ID and receipt are immutable. A new operation binds the
actual KVM UUID, disk capacity, current boot ID and SHA-256 of the full
wrapper (UTF-8 compact JSON, using Node JSON.stringify). The operator
must independently review the installed code and exact lab identity.

Each action requires a separate root-owned 0600
`/etc/ovranto/staging-home/vm-lab-lifecycle-approved.json` record with
schemaVersion 1, project ovranto-staging-home, confirmation
OPERATE_ACCEPTED_VM_LAB_ONLY, action, receiptSha256, uuid, bootId,
approvalId (unique UUID), issuedAt and expiresAt (canonical UTC ISO,
maximum one hour). The exclusive operation lock and consumed approval
records prevent replay. An approval is not a daemon or ingress grant.

- On the accepted running lab, use `maintenance-vm-lab` with action
  maintenance to stop only existing accepted containers, in reverse
  dependency order. Preserve all volumes, network, images and receipt.
  Independently record the stopped state, migration ledger, synthetic
  authenticated state and storage markers before reboot.
- After a new boot, verify the existing boot guard is closed and both
  Docker service and socket are inactive. Keep containerd active; the
  offline gate refuses any remaining Docker (moby namespace) tasks. Use `prepare-vm-boot` with
  action prepare-boot. It checks or restores only the accepted nftables
  table without accessing Docker or writing the boot authorization
  marker. Existing policy drift is refused, never overwritten. A successful
  preparation publishes an exclusive root-owned boot-specific proof; a
  consumed approval alone is not a success record. New-boot lifecycle
  operations require that proof.
- Only after successful offline preparation, independently review the
  effective boot guard and manually authorize the daemon for this boot.
  Start Docker, check that all eight accepted containers remain stopped
  with restart policy no, and verify the expected bridge. Do not enable
  automatic application startup or bypass the guard.
- Independently collect a fresh host observation using the existing host
  collector, review its UUID, capacity, timestamp and reserve, and
  atomically publish the reviewed JSON to the root-owned 0600
  vm-lab-host-observation.json file. The resume action validates actual
  guest capacity against this observation before starting containers,
  before each start and before runtime probes. Stale observations fail
  closed; refresh requires separate manual owner review.
- Use `resume-vm-lab` with action resume. The program refuses a missing
  or changed firewall, checks the existing runtime identities, isolated
  model and fresh release-bound recovery evidence, starts accepted IDs
  only and reuses bounded health and SMTP probes. It does not execute a
  migration, seed, build, pull, recreate, restore or rollback.
- A failed action retains the consumed approval and current runtime
  state. Inspect manually before issuing another approval. Verify the
  post-reboot migration ledger, data and authenticated read/write
  independently. No home lifecycle, public edge or boot automation is
  authorized by this candidate.

Use the trusted installed Node binary and clean environment, for example:

```sh
sudo env -i PATH=/usr/bin:/bin /usr/local/bin/node \
  /opt/ovranto/staging-home/scripts/staging-home-resume.mjs maintenance-vm-lab
```

The repository tests exercise policy and adapter contracts; actual boot
guard behavior, offline nftables restore, Docker bridge recreation and
persistence in the real guest remain separate acceptance evidence.
