import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  validateInstallProfile,
  validateCandidateInstallProfile,
  verifyVpsHostBinding,
  verifyVmLabCapacity,
} from './staging-vm-install-profile.mjs';

const GiB = 1024 ** 3;
const uuid = '50450258-8a24-4678-be33-e068a5fa931e';
const bootId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const now = Date.parse('2026-12-06T11:00:00.000Z');
const lab = { uuid, bootId, diskCapacityBytes: 50 * GiB, syntheticOnly: true };
const host = {
  kind: 'host',
  uuid,
  observedAt: new Date(now).toISOString(),
  diskCapacityBytes: 50 * GiB,
  diskAllocatedBytes: 8 * GiB,
  hostFreeBytes: 60 * GiB,
};
const guest = {
  kind: 'guest',
  uuid,
  observedAt: new Date(now).toISOString(),
  virtualization: 'kvm',
  guestFilesystem: 'ext4',
  guestFreeBytes: 34 * GiB,
  guestCapacityBytes: 47 * GiB,
};
const dependencies = {
  read: (p) => (p.endsWith('boot_id') ? bootId : String((50 * GiB) / 512)),
  collect: (id) => {
    assert.equal(id, uuid);
    return guest;
  },
  now: () => now,
};
test('live gate verifies bound boot, disk, UUID, fresh capacity and has no authorization', () => {
  const result = verifyVmLabCapacity(lab, host, dependencies);
  assert.equal(result.deploymentAuthorized, false);
  assert.equal(result.hostHeadroomBytes, 18 * GiB);
});
test('live gate stops on reboot, disk changes, stale host data or low headroom', () => {
  for (const change of [
    { diskCapacityBytes: 51 * GiB },
    { uuid: bootId },
    { hostFreeBytes: 50 * GiB },
    { observedAt: new Date(now - 300001).toISOString() },
  ])
    assert.throws(() => verifyVmLabCapacity(lab, { ...host, ...change }, dependencies));
  assert.throws(() => verifyVmLabCapacity(lab, host, { ...dependencies, read: () => uuid }));
  assert.throws(() =>
    verifyVmLabCapacity(lab, host, {
      ...dependencies,
      collect: () => ({ ...guest, guestFreeBytes: 29 * GiB }),
    }),
  );
});

test('VPS host readiness does not admit a privileged installer profile', () => {
  assert.throws(() => validateInstallProfile({}, 'vps'));
});

test('VPS host binding refuses unexpected observation fields and identity mismatch', () => {
  const expected = { machineIdSha256: 'a'.repeat(64), bootId };
  verifyVpsHostBinding(expected, { ...expected });
  for (const observed of [
    { ...expected, machineIdSha256: 'b'.repeat(64) },
    { ...expected, bootId: uuid },
    { ...expected, extra: true },
  ])
    assert.throws(() => verifyVpsHostBinding(expected, observed));
  assert.throws(() => validateCandidateInstallProfile({}, 'vps'));
});
