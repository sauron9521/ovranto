# INF09c bounded VM storage review

Status: capacity candidate, not installation approval. Related: #351 and
[local VM acceptance](local-ubuntu-vm-acceptance.md). The dedicated
`/srv` and 40 GiB first-install gate for home staging remains unchanged.

## Observed on 2026-12-06

An owner-controlled KVM Ubuntu 24.04 lab on the notebook has 8 GiB RAM,
a 50 GiB virtual disk, an ext4 root filesystem and an LVM volume group
with no free extents. Docker uses /var/lib/docker. There are 17 cached
images, no containers or volumes. The guest filesystem reports
50,403,627,008 bytes capacity and 36,532,989,952 bytes available.
The backing filesystem reports 63,564,169,216 bytes available, and
libvirt reports 53,687,091,200 bytes virtual capacity and 8,686,026,752
bytes allocation. Accounting for all remaining potential disk growth
leaves 18,563,104,768 bytes on the backing filesystem. This is a
point-in-time estimate, not a physical reservation or guarantee.

## Proposed bounded profile

For a private, synthetic-only KVM lab, review a shared ext4 root
filesystem and the existing Docker root instead of adding another
thin-provisioned disk. Candidate entry thresholds: 30 GiB available
in the guest and 12 GiB on the backing filesystem after accounting
for full remaining virtual disk growth. Stop new workload and
deployment operations before guest available space falls below 15 GiB
or backing headroom below 12 GiB; close ingress, preserve data and
require operator review. These are proposed conservative lab limits,
not production sizing or proof of a measured workload peak.
Account separately for other VMs, snapshots, concurrent development,
filesystem overhead and future backups. Recheck before each operation.
Do not prune images or volumes automatically.

The offline calculation in
[`scripts/staging-vm-storage.mjs`](../../scripts/staging-vm-storage.mjs)
rejects invalid inputs and insufficient capacity. It cannot authenticate
host observations, reserve disk, monitor usage or authorize deployment.
The separate lab-only install action imports it; no environment variable or
fallback can bypass the existing home-hosted staging gate.

Before integrating a lab installer profile: independently bind VM
identity and exact disk/source mount; review realpath, ownership,
Docker root, boot, filesystem and exclusive lock boundaries; measure
image, database, migration, restore and logging peaks with bounded
synthetic fixtures; enforce resource stops; preserve signed release,
rollback, independent recovery, network and firewall gates. Reuse the
trusted installer and explicit approval boundary rather than changing
the live gate to accept arbitrary root filesystems. No public ingress,
real user data, automatic restart, disk repartitioning or Production
authorization. Record results separately from the existing Staging
acceptance. Run the focused test with
`pnpm test:tooling scripts/staging-vm-storage.test.mjs`.

## Paired read-only observations

The separate inventory CLI collects the actual libvirt domain UUID,
single file-backed disk mapping, reported block allocation and backing
filesystem on the notebook. Inside the guest it checks the DMI UUID,
KVM, root disk ancestry, shared ext4 filesystem, canonical Docker root,
enabled Docker service and absence of containers and volumes. Obtain the
expected domain UUID and disk path through an independent operator review;
the existing lab marker UUID is not the libvirt domain UUID.

From reviewed code, with a trusted Node 24 installation, run on the
notebook:

```sh
node scripts/staging-vm-inventory.mjs host <domain-uuid> <reviewed-qcow2-path> > host.json
```

In the VM, from a separately reviewed root-controlled code tree (Docker
access is privileged), run:

```sh
node scripts/staging-vm-inventory.mjs guest <domain-uuid> > guest.json
```

Transfer only the projected observations to the notebook, then run
within five minutes of both observations:

```sh
node scripts/staging-vm-inventory.mjs assess-local-lab <domain-uuid> host.json guest.json
```

The explicit assessment action declares a synthetic local lab. It
rejects mismatched, future or stale observations but cannot authenticate
the files or establish that the guest is truly synthetic. Review the
backing chain, external snapshots, other disk consumers and QCOW2
metadata growth independently; the absence of libvirt-listed snapshots
alone is insufficient. The assessment uses the smaller of the reported
and filesystem-allocated disk sizes, is not a reservation, and has no
privileged installation integration. No automatic deployment or retry.
The paired collectors passed on the actual notebook and VM on December 6.
The synthetic PostgreSQL storage test reached approximately 373 MiB
additional measured use, then returned to baseline. These observations
are not a measured full-stack peak or deployment acceptance.

## Explicit lab first-install profile

The existing manual entrypoint accepts a distinct `install-local-lab`
action. Ordinary `install-local` still requires the original home
profile, dedicated mount and 40 GiB minimum. No automatic fallback.

A separate root-owned install approval must use confirmation
`INSTALL_SIGNED_VM_LAB_ONLY` and include a `lab` object with the
independently reviewed domain UUID, current guest boot ID, exact
virtual disk capacity in bytes, and `syntheticOnly: true`. All signed
release, recovery, lock, model, firewall, migration and probe gates
remain required. The ordinary home approval is not accepted by the
lab action or vice versa.

Before approval consumption and throughout trusted execution, recheck
the guest identity, boot ID, disk, canonical Docker root, ext4 mounts,
and capacity with the root-owned 0600
`/etc/ovranto/staging-home/vm-lab-host-observation.json` collected on
the notebook and independently reviewed by the operator. The host
observation must be at most five minutes old at every check. Require
30 GiB guest headroom throughout first install (stricter than the
proposed 15 GiB operational stop threshold) and 12 GiB backing reserve
after remaining potential growth. A stale or insufficient observation
stops execution; it never authorizes automatic cleanup or retry.
Refresh the observation through independent administrator review
before expiry; no automatic host communication or privileged import
is introduced here. Measurements do not reserve space, constrain
concurrent host consumers or continuously monitor running services.

The lab uses the same locked project and private input paths on its
isolated VM, requires an empty Docker project and only default Docker
networks, and writes a distinct `vm-lab-acceptance.json` wrapper.
Normal home receipt consumers cannot use it. Both receipt paths block
another first install. Lab reboot/resume, ingress activation and
runtime storage monitoring remain separate acceptance work. No
production or public staging authorization. Actual installed-code
review, private input preparation, release-bound recovery review and
live first-install acceptance are still required.
