// INF09c: bounded VM storage assessment only; never authorizes installation.
import assert from 'node:assert/strict';

const GiB = 1024 ** 3;
const entryFloor = 30 * GiB;
const stopFloor = 15 * GiB;
const hostReserve = 12 * GiB;
const fields = [
  'environment',
  'syntheticOnly',
  'virtualization',
  'guestFilesystem',
  'guestFreeBytes',
  'guestCapacityBytes',
  'diskCapacityBytes',
  'diskAllocatedBytes',
  'hostFreeBytes',
];

// Inputs must be independently collected from the same guest and backing
// filesystem. This pure calculation cannot authenticate a VM or reserve space.
export function assessBoundedVmStorage(observation) {
  assert.deepEqual(Object.keys(observation).sort(), [...fields].sort());
  assert.equal(observation.environment, 'local-lab');
  assert.equal(observation.syntheticOnly, true);
  assert.equal(observation.virtualization, 'kvm');
  assert.equal(observation.guestFilesystem, 'ext4');
  for (const key of fields.slice(4)) {
    assert.ok(Number.isSafeInteger(observation[key]) && observation[key] > 0);
  }
  const {
    guestFreeBytes,
    guestCapacityBytes,
    diskCapacityBytes,
    diskAllocatedBytes,
    hostFreeBytes,
  } = observation;
  assert.ok(guestFreeBytes <= guestCapacityBytes);
  assert.ok(guestCapacityBytes <= diskCapacityBytes);
  assert.ok(diskAllocatedBytes <= diskCapacityBytes);
  const remainingDiskGrowthBytes = diskCapacityBytes - diskAllocatedBytes;
  const hostHeadroomBytes = hostFreeBytes - remainingDiskGrowthBytes;
  assert.ok(guestFreeBytes >= entryFloor, 'Guest entry headroom insufficient');
  assert.ok(hostHeadroomBytes >= hostReserve, 'Backing filesystem headroom insufficient');
  return {
    profile: 'INF09c-bounded-vm',
    assessment: 'CAPACITY_CANDIDATE',
    guestFreeBytes,
    remainingDiskGrowthBytes,
    hostHeadroomBytes,
    guestStopFloorBytes: stopFloor,
    hostReserveBytes: hostReserve,
    installationAuthorized: false,
    deploymentAuthorized: false,
  };
}
