// Explicit lab-only install request and live capacity gate. No mutation adapter.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateHomeReleaseRequest } from './staging-home-release.mjs';
import { assessVmPair, collectVmGuestStorage } from './staging-vm-inventory.mjs';

export const labProfile = 'vm-lab';
export const homeProfile = 'home';
export const labReceiptName = 'vm-lab-acceptance.json';
export const labHostObservationName = 'vm-lab-host-observation.json';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());

export function validateInstallProfile(request, profile = homeProfile) {
  assert.ok(profile === homeProfile || profile === labProfile);
  const lab = profile === labProfile;
  exact(
    request,
    lab
      ? ['confirmation', 'directory', 'release', 'lab']
      : ['confirmation', 'directory', 'release'],
  );
  assert.equal(
    request.confirmation,
    lab ? 'INSTALL_SIGNED_VM_LAB_ONLY' : 'INSTALL_SIGNED_HOME_STAGING',
  );
  assert.equal(request.directory, '/etc/ovranto/staging-home/inputs');
  validateHomeReleaseRequest(request.release);
  if (lab) {
    exact(request.lab, ['uuid', 'bootId', 'diskCapacityBytes', 'syntheticOnly']);
    assert.match(request.lab.uuid, uuid);
    assert.match(request.lab.bootId, uuid);
    assert.ok(
      Number.isSafeInteger(request.lab.diskCapacityBytes) && request.lab.diskCapacityBytes > 0,
    );
    assert.equal(request.lab.syntheticOnly, true);
  }
}

// VPS03a extends only the dependency-injected orchestration contract.
// The privileged request validator and live entrypoint remain home/lab only.
export function validateCandidateInstallProfile(request, profile = homeProfile) {
  if (profile !== 'vps') return validateInstallProfile(request, profile);
  exact(request, ['confirmation', 'directory', 'release', 'vps']);
  assert.equal(request.confirmation, 'INSTALL_SIGNED_VPS_STAGING_ONLY');
  assert.equal(request.directory, '/etc/ovranto/staging-home/inputs');
  validateHomeReleaseRequest(request.release);
  exact(request.vps, ['machineIdSha256', 'bootId', 'syntheticOnly']);
  assert.match(request.vps.machineIdSha256, /^[a-f0-9]{64}$/);
  assert.match(request.vps.bootId, uuid);
  assert.equal(request.vps.syntheticOnly, true);
}

// Identity observations come from a separately trusted local adapter, not
// from request JSON or a CI fixture. Never include the raw machine ID.
export function verifyVpsHostBinding(expected, observed) {
  exact(observed, ['machineIdSha256', 'bootId']);
  assert.equal(observed.machineIdSha256, expected.machineIdSha256);
  assert.equal(observed.bootId, expected.bootId);
}

export function verifyVmLabCapacity(
  lab,
  host,
  { read = readFileSync, collect = collectVmGuestStorage, now = Date.now } = {},
) {
  assert.equal(read('/proc/sys/kernel/random/boot_id', 'utf8').trim(), lab.bootId);
  const sectors = Number(read('/sys/class/block/vda/size', 'utf8').trim());
  assert.ok(Number.isSafeInteger(sectors) && sectors > 0);
  assert.equal(sectors * 512, lab.diskCapacityBytes);
  assert.equal(host.diskCapacityBytes, lab.diskCapacityBytes);
  const guest = collect(lab.uuid);
  const result = assessVmPair(host, guest, lab.uuid, now());
  assert.equal(result.assessment, 'CAPACITY_CANDIDATE');
  return result;
}
