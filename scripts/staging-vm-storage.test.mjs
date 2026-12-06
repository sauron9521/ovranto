import assert from 'node:assert/strict';
import { test } from 'vitest';
import { assessBoundedVmStorage } from './staging-vm-storage.mjs';

const GiB = 1024 ** 3;
const observed = {
  environment: 'local-lab',
  syntheticOnly: true,
  virtualization: 'kvm',
  guestFilesystem: 'ext4',
  guestFreeBytes: 36532989952,
  guestCapacityBytes: 50403627008,
  diskCapacityBytes: 53687091200,
  diskAllocatedBytes: 8686026752,
  hostFreeBytes: 63564169216,
};

test('bounded VM candidate includes full remaining virtual disk growth', () => {
  const result = assessBoundedVmStorage(observed);
  assert.equal(result.assessment, 'CAPACITY_CANDIDATE');
  assert.equal(result.remainingDiskGrowthBytes, 45001064448);
  assert.equal(result.hostHeadroomBytes, 18563104768);
  assert.equal(result.guestStopFloorBytes, 15 * GiB);
  assert.equal(result.hostReserveBytes, 12 * GiB);
  assert.equal(result.installationAuthorized, false);
  assert.equal(result.deploymentAuthorized, false);
});

test('rejects other environments, insufficient space and invalid observations', () => {
  for (const change of [
    { environment: 'staging' },
    { syntheticOnly: false },
    { virtualization: 'none' },
    { guestFilesystem: 'tmpfs' },
    { guestFreeBytes: 30 * GiB - 1 },
    { hostFreeBytes: 45001064448 + 12 * GiB - 1 },
    { guestFreeBytes: observed.guestCapacityBytes + 1 },
    { guestCapacityBytes: observed.diskCapacityBytes + 1 },
    { diskAllocatedBytes: observed.diskCapacityBytes + 1 },
    { hostFreeBytes: NaN },
    { hostFreeBytes: 0 },
    { hostFreeBytes: '63564169216' },
    { extra: true },
  ]) {
    assert.throws(() => assessBoundedVmStorage({ ...observed, ...change }));
  }
});

test('accepts exact entry and backing thresholds without authorizing deployment', () => {
  const result = assessBoundedVmStorage({
    ...observed,
    guestFreeBytes: 30 * GiB,
    hostFreeBytes: 45001064448 + 12 * GiB,
  });
  assert.equal(result.hostHeadroomBytes, 12 * GiB);
  assert.equal(result.deploymentAuthorized, false);
});
