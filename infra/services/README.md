# INF09a.3 — inactive staging system service contracts

Reuse the Ubuntu package rehearsal and canonical staging Caddyfile. This
slice prepares a Docker daemon logging candidate and a standalone staging
edge unit. Neither is installed on the development host or enabled remotely.
Both are staged as private candidate files by the Ansible fixture.

## Candidate contracts

- `docker-daemon.candidate.json`: local Docker logging driver, bounded
  per-container log rotation (10 MB, three files), info daemon verbosity.
  This is not a host-wide disk quota; existing Compose service-specific
  logging limits remain authoritative. No TCP Docker API or extra daemon
  listener is introduced. Preserve the vendor Docker/containerd units.
- `ovranto-staging-edge.service`: explicitly started candidate using the
  package-created caddy account, only CAP_NET_BIND_SERVICE, private
  persistent CA state, strict filesystem protections, bounded restart and
  timeout policy. The unit requires an already running Docker service
  (Requisite plus After) and approval/config files; it does not start the
  stack or perform migrations. No Install or ExecReload section.
- The canonical staging Caddyfile binds only IPv4 loopback on ports 80/443;
  the existing direct-peer ACL, disabled admin API and local CA remain.
  The unit also requests systemd loopback-only IP filtering, whose actual
  cgroup/BPF enforcement needs VM acceptance.

## Activation order (future, separately authorized)

1. Confirm host identity, patch policy, recovery access and private inputs.
   Validate and review effective Docker config together with vendor flags
   before applying it. Do not replace an existing daemon config blindly.
2. Ensure Docker/containerd are healthy. The future deployment mechanism
   verifies signed digests, starts stateful dependencies, checks readiness,
   performs reviewed forward migrations and checks the application services.
   Docker daemon readiness alone does not establish application readiness.
3. Keep the package default Caddy service inactive; verify no conflicting
   listeners. Stage a root-owned readable Caddyfile and approval marker
   under /etc/ovranto/staging. Establish caddy state ownership and verify
   local CA handling. The marker alone is not deployment authorization.
4. Explicitly start the candidate edge only after health acceptance.
   No automatic migration on restart or boot. Since the admin API is
   disabled, configuration changes require a reviewed restart, not reload.
5. Verify private HTTPS, listener scope, restart limits, failure recovery,
   service ordering and boot policy in the local Ubuntu VM. Stop edge before
   incompatible state changes. External ingress needs separate approval.

## Offline verification

```sh
bash infra/services/verify.sh
node scripts/reverse-proxy-smoke.mjs --staging
```

The first command builds the separate validation target from the same
Ubuntu package fixture; systemd and jq come from signed Ubuntu repositories.
The final nonroot, read-only, network-isolated container checks real
systemd-analyze, dockerd --validate, Caddy validation and adapted listener
addresses; malformed Docker options and nonexistent unit executables must
fail. It does not run systemd as PID 1 or start a daemon. The second command
runs the existing isolated synthetic edge regression. Full-scope CI runs
the service validator and the existing proxy checks.

Not proven: actual systemd activation, dependency failure behavior,
filesystem/cgroup isolation, daemon configuration merge, real ownership,
reboot or public HTTPS. The separate package candidate remains inactive.
No secrets, approval marker, remote changes, provisioning or service
enablement are included. Production and Beta remain NO_GO.

## INF09c — manual private TLS VM edge candidate

The separate `ovranto-vm-lab-private-edge.service` is an inactive candidate
for the accepted synthetic VM only. It reuses the exact signed
`infra/proxy/Caddyfile.staging-home` bytes, copied by the owner into
root-owned `/etc/ovranto-vm-lab-edge/Caddyfile` with a Caddy-readable
non-writable mode (0444). It uses a private Unix socket and persistent
Caddy CA state, no TCP listener or system-wide CA trust. No connector is
installed or authorized. Never expose the CA private key or broaden the
socket directory permissions.

The root pre-start gate verifies the running receipt, KVM identity,
current boot authorization and any required offline firewall preparation,
exact firewall, healthy runtime and signed config bytes. The runtime
socket directory exists before the gate, preventing the existing
lifecycle executor from operating while the edge is active. The same
operation lock serializes startup against other trusted actions.

Provide a fresh root-owned 0600 `vm-lab-private-edge-approved.json` in
`/etc/ovranto/staging-home`, with exactly schemaVersion 1, project
`ovranto-staging-home`, confirmation `START_VM_LAB_PRIVATE_EDGE_ONLY`,
receiptSha256 (compact JSON wrapper SHA-256), configSha256 (exact config
bytes), uuid, bootId, approvalId (unique UUID), issuedAt and expiresAt
(canonical UTC, at most one hour). The gate consumes it once, before
Caddy starts. Expiration is a startup check; the service has a separate
one-hour runtime cap. A failed start requires new owner review, not a
replayed approval. The service never starts Docker or restarts itself.
The root pre-start command is privileged; the Caddy process itself has
no capabilities, a read-only system, private state and a five-address
IP allowlist in addition to the existing nftables policy.

Do not enable the unit at boot or attach a tunnel. The startup check is
not continuous health/firewall monitoring; the operator must stop the
unit before maintenance and verify removal of the runtime directory.
Actual systemd privilege separation, cgroup IP filtering, denial and
persistent CA restart behavior remain VM acceptance gates. The unit
and gate do not grant ingress, restore, migration or production GO.

### Offline connector identity acceptance

With the manually approved VM private edge running, the root operator
can invoke `scripts/staging-vm-connector-probe.mjs probe-local` from the
trusted installed tree. It checks the synthetic VM receipt and live
runtime, Caddy identity, canonical public CA copy and owner-only socket
ACL. It temporarily grants the dedicated `ovranto-tunnel` UID traverse
and socket-write access, probes the five fixed TLS destinations and
private-path denials in a transient nonroot systemd AF_UNIX-only
sandbox, and tests direct API denial under the connector UID outside
that sandbox. The existing runtime operation lock prevents concurrent
trusted lifecycle operations. The probe removes only its temporary ACL
from the original objects and checks restoration of the baseline.
Unexpected existing ACLs are refused; inode changes or interrupted
cleanup require manual review. Stop the edge to close the socket if
cleanup cannot be confirmed. Do not run concurrently with another
proxy/connector or owner configuration change.

This probe does not read any tunnel credential, start Cloudflared,
contact Cloudflare, modify DNS or authorize external traffic. It is not
a continuous isolation monitor. Actual Cloudflared remote configuration,
Access JWT enforcement, least-privilege network egress and a separately
reviewed live unit remain independent gates.

For remote Access configuration review, the separate unprivileged
`node scripts/staging-home-access-audit.mjs audit <review.json> <read-token-file>`
CLI accepts two operator-owned 0600 regular files and invokes only the
existing fixed-host GET-only Cloudflare audit. Use a distinct read-only
API token, not a tunnel connector token. Do not commit either file or
print their contents. The result contains only checked host count and
configuration version, with deploymentAuthorized false. A tunnel with
no configured routes cannot pass the full five-host contract; stage
and review configuration while the connector remains stopped.

### Bounded Cloudflared service candidate (not installable yet)

The `ovranto-vm-lab-connector.service` candidate uses the dedicated
nonroot identity and a systemd credential, no token value in argv,
no boot enablement, no restart, a 900-second runtime cap and private
edge dependency. The executable remains blocked by `ExecStartPre=/usr/bin/false`.
Do not install, enable, start or remove this gate. Remote-managed
configuration can change after an audit; a separate activation review
must bind the current cloud configuration, owner approval and edge
invocation and address remote drift and ACL cleanup.

The explicit IPv4 allowlist is from the Cloudflare Tunnel firewall
reference (reviewed 2026-12-06):
<https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/>.
It includes the two global edge regions, API and Access signing-key
endpoints and the VM's systemd-resolved stub. It does not allow the
application bridge, general LAN, ordinary loopback or IPv6. A loopback
metrics bind is configured but not yet reachable under this policy.
Systemd IP filtering is address-based, not port-based; explicit per-UID
port restrictions and actual BPF attachment checks remain required
before any live activation. Never broaden the allowlist to fix a probe.

With Docker accepted and both edge and connector stopped, the root
operator can invoke `scripts/staging-vm-connector-egress.mjs probe-local <team-name>`
from the trusted installed tree. This checks the live VM receipt and
runs a credential-free, transient sandbox with matching IP and process
restrictions. It samples one TCP 7844 endpoint from each region, the
public Cloudflare API and Access public signing keys over HTTPS and
negative direct API/loopback SSH connections. It does not prove all edge
addresses, UDP/QUIC, continuous enforcement, origin JWT processing or
live connector operation. The script never opens a tunnel, reads the
token, modifies ACLs, publishes DNS or changes firewall rules.

The additional `probe-ports` mode performs the same six credential-free
checks under a temporary, separate `inet ovranto_vm_connector` nftables
table, scoped to the dedicated connector UID. DNS is limited to the
local resolver on port 53, Cloudflare edge to TCP/UDP 7844, and the
reviewed API/Access addresses to TCP 443. The wrong-port negative probe
uses an otherwise allowed edge address and requires an increase in the
nft reject counter. The table is created exclusively, not overwritten,
and removed only if its inspected policy is unchanged. A failure before
safe cleanup can leave the restrictive table in place; stop and inspect
rather than flush or replace it. Existing staging firewall digest must
remain unchanged. Do not use this temporary probe as a live activation
or persistent boot policy. The port preflight also checks actual ingress and egress BPF program
attachments on a credential-free transient service with the same sandbox.
The live connector approval/cleanup gate and live-unit attachment check
remain separate requirements.

### Bounded connector approval contract (candidate stays blocked)

The separate `staging-vm-connector-approval.mjs` gate binds a five-minute,
one-use owner approval to the accepted synthetic VM receipt, current boot,
active private edge invocation, owner-only socket directory and socket inode,
CA and Caddy configuration, connector unit and executable, tunnel credential
hash, exact private Access review and a fresh read-only Cloudflare configuration
version. It requires the same local observations before and after the API audit,
a single reviewed owner identity across the five Access applications, and
matching account/tunnel identity in the standard Cloudflared token envelope.
See the upstream [TunnelToken definition](https://github.com/cloudflare/cloudflared/blob/master/connection/connection.go).
The credential values and hashes are never printed. The operator must provision
separate root-only 0600 `connector-access-review.json` and
`connector-access-read-token` files under `/etc/ovranto/staging-home`; no copy
or permission change is performed by this code. Do not provision them in the
connector user's home or put them in the installer bundle.

The `review-local` CLI checks readiness without writing an approval. The
explicit `approve-local START_BOUNDED_VM_CONNECTOR_ONLY` command writes a
short-lived exclusive approval; `check-local` re-audits the live state and
checks an existing approval. The consumption helper creates and syncs an
exclusive consumed link before unlinking the pending approval, and refuses
replay or interrupted consumption. It must be called only under the trusted
operation lock after a fresh audit. The current candidate unit deliberately
still blocks activation; a separate reviewed integration must install the
activation and cleanup hooks, live-unit BPF verification and bounded remote
drift monitoring. Do not issue an approval for live use until that integration
is installed, because its changed unit digest invalidates the current one.
The contract grants no production, automatic boot or general ingress authority.

### Manual connector lifecycle rehearsal (no live tunnel)

The `ovranto-vm-lab-connector-rehearsal.service` is a root-owned, static,
120-second systemd supervisor. It does not launch Cloudflared. Its child
is a transient 75-second `/usr/bin/sleep` process with the dedicated
connector identity, IP sandbox, and dependency on the supervisor. A
fresh five-minute connector approval is required and consumed once after
recollecting the exact VM context and read-only cloud audit. Do not enable
this unit at boot. The real connector candidate remains blocked.

The supervisor creates an exclusive root-only active journal before
any resource mutation, creates a separate UID/port nftables table and
records its exact policy digest before granting the original socket and
directory ACL. It verifies the worker identity and cgroup BPF attachment,
checks the five private TLS paths and their private-path denials as the
connector identity, re-audits Cloudflare and monitors the edge invocation,
worker identity, ACLs and both firewall policies during the short hold.
The sleeping worker has no tunnel credential. The root audit still uses the
separate protected read-only token; no token is passed to a child process.

Both normal exit and `ExecStopPost` attempt exact cleanup: stop the worker,
revoke only the observed connector grants on the original inodes, delete
only the recorded temporary table and verify the unchanged application
firewall. If a crash occurs before the table snapshot, an unexpected inode,
ACL or policy appears, or an interrupted operation leaves a lock, the
supervisor requests private edge shutdown and retains unrecognized state
for owner review. Never flush the firewall or delete an unknown lock.
The private edge startup and VM lifecycle gates reject stale connector
approval/journal paths until reviewed cleanup. This is bounded rehearsal,
not continuous enforcement or proof of real tunnel connectivity; actual
normal exit and interrupted-stop acceptance in the VM are required before
a separately reviewed live connector can be activated.

The worker's systemd `After=` dependency reverses stop ordering: a normal
stop may remove the worker before the supervisor receives SIGTERM. The
supervisor detects its own queued/running stop job and cancels further
probes; it treats worker disappearance during that transaction as a
requested cancellation only. Unexpected worker loss, live sandbox mismatch,
and any cleanup failure remain errors. `CONNECTOR_REHEARSAL_STOPPED_CLEANLY`
is emitted only after exact cleanup succeeds.

The supervisor uses `KillMode=mixed`: the initial SIGTERM is delivered only
to the main Node.js process, so its bounded synchronous child commands are
not killed during an ordinary stop. The 45-second stop deadline and final
whole-cgroup SIGKILL remain in force. Yielding at cancellation checkpoints
lets the signal handler run between commands. Failure diagnostics contain
only fixed phase/category labels, not raw exceptions, secrets or command
arguments. A separate user-systemd fixture reproduced the child SIGTERM
failure with `control-group` and completed with `mixed`; the actual VM
rehearsal must still be retested.

### Live connector consent boundary (preactivation contract)

The credential-free rehearsal passed normal and requested-stop acceptance
on the synthetic VM (see issue #351). A rehearsal approval does not grant
live access. `staging-vm-live-connector-approval.mjs` defines a separate
five-minute, single-use, owner-only synthetic live-tunnel consent schema,
with a maximum 900-second runtime. It binds the reviewed local/cloud
context and exact guardian unit/code, active worker unit/start gate,
worker configuration and port-policy digests. It rejects the blocked
candidate as an active worker and stores live consumption in a distinct
exclusive durable record. Rehearsal, edge startup and VM maintenance
reject a pending live consent file. The blocked candidate validator now
checks every directive, including unexpected environment or executable
entries and continuation lines.

No live approval CLI or guardian activation is provided by this contract.
Do not generate a live consent file manually or install/start the blocked
candidate. The next integration must independently collect the trusted
artifact digests and enforce the consent before starting a real worker;
pre-start and periodic cloud review, exact firewall/ACL cleanup and
external Access/JWT acceptance are still required. Remote config review
is point-in-time, not proof of continuous authorization. No production or
beta ingress authorization is implied.

### Bounded live guardian and worker (review before activation)

The live guardian is a separate static root systemd service. Its review
and approval commands collect the existing synthetic VM receipt and fresh
owner-only cloud audit, bind the installed units and exact worker gate,
local configuration and port policy to a new live approval, and leave the
worker stopped. The original candidate remains deliberately blocked.
The guardian consumes the live approval before mutating resources; it
writes a durable active journal and a dedicated firewall snapshot before
adding the narrow Unix-socket ACL. A second cloud audit and accepted
runtime recheck precede a 30-second worker-start permit. The worker's
root pre-start gate verifies the active guardian invocation, original
inodes and ACL, exact UID/port rules, application firewall, both cgroup
BPF attachments, approved executable and systemd-loaded credential
bytes, then consumes the permit by creating an exclusive invocation
marker and removing the pending permit. It cannot reuse that permit.
The unprivileged main process receives only the tunnel credential file
through systemd, not the read-only API audit token.

The local worker configuration is the reviewed empty YAML object, with
remote ingress configuration audited separately. The guardian checks
worker identity and local resources during operation, including while
read-only cloud audits are outstanding. It revalidates accepted Docker
runtime and credential hashes after each periodic audit. The planned
pilot is shorter than 15 minutes: the guardian has a 900-second systemd
limit, a 750-second monotonic loop window, and the worker has its own
780-second limit. These are upper bounds, not guaranteed uptime.
No unit has an install target or automatic restart. Stop the guardian,
not the worker directly. Worker exit or policy mismatch is a failure.
Cleanup stops the worker before restoring exact original ACLs and removing
the recognized temporary firewall. Unknown state is retained for operator
inspection and the private edge is stopped on failure. Interrupted locks
or a reboot can still require manual recovery; do not remove unknown
state or flush firewall rules.

Before issuing live consent, repeat the credential-free rehearsal and
require `CONNECTOR_LIVE_PORT_POLICY_REHEARSAL_PASS`. It validates the
same exact kernel JSON policy parser used by the live worker, with a
rollback snapshot already recorded. Review both installed units and the
new root-only runtime state gates. Actual systemd credential/pre-start
behavior, tunnel connectivity, unauthenticated denial, authenticated
routes and invalid/cross-audience JWT denial require separate VM and
external acceptance. The cloud audit is point-in-time and periodic, not
instantaneous enforcement of all remote configuration changes; this is
an owner-only synthetic pilot, not authorization for production, beta
users or real data. Do not start the real worker directly or generate
live consent until the owner explicitly approves that pilot.

The isolated VM network-namespace diagnostic confirmed that nftables
1.0.9 with `-nn` represents the final ICMPX port-unreachable rejection
as `{ "type": "icmpx", "expr": 1 }`. The validator accepts this exact
Linux UAPI code or its symbolic spelling; all other non-default reject
codes, types, additional fields and the remaining policy checks stay
strict. The VM rehearsal must be repeated after installing the fix.

Systemd 255 on the accepted VM exposes loaded credentials in a root-owned
`0550` directory and `0440` file, with exact named-user POSIX ACL entries
for the connector UID and no owning-group or other permissions. Both the
privileged pre-start and unprivileged synthetic worker observed the same
read-only tmpfs layout; ingress and egress BPF attachments were present.
The live gate validates that exact ACL and mount boundary (including
`nosuid,nodev,noexec,nosymfollow,noswap`), file type, links, size, owner,
real paths and approved token digest. Unobserved layouts fail closed.
The source token remains root-only `0600`. Repeat the synthetic credential
fixture using the installed verifier before any live consent.
