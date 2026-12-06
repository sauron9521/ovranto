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
No live installer imports it, and no environment variable or fallback
can bypass the existing home-hosted staging gate.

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
