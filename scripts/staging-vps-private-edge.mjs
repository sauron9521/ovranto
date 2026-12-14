import { assertVpsConnectorQuiescent } from './staging-vps-closed-connector.mjs';
// VPS06b.1: manual local TLS origin only. No connector, token or ACL grant.
import assert from 'node:assert/strict';
import { assertLegacyVpsDatabaseMode } from './staging-vps-database-barrier.mjs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  constants,
  openSync,
  closeSync,
  fsyncSync,
  linkSync,
  unlinkSync,
  lstatSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostPaths,
  observeVpsIdentity,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import {
  readLocalAcceptance,
  validateRunningAcceptance,
  firewallDigest,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  validateVpsBootApproval,
  validateVpsBootPreparation,
  vpsReceiptDigest,
  vpsBootApprovalName,
} from './staging-vps-lifecycle-policy.mjs';
import { vpsReceiptName } from './staging-vm-install-profile.mjs';
import { verifyVpsRecoveryReview } from './staging-vps-recovery-gate.mjs';
import { assertVpsBootWiring } from './staging-vps-boot-guardian.mjs';

export const originApprovalName = 'vps-private-edge-approved.json';
export const originUnit = 'ovranto-vps-private-edge.service';
export const originRuntimeSeconds = 3600;
const runtime = '/run/ovranto-staging-home-edge';
const config = '/etc/ovranto/staging-home-edge/Caddyfile';
const preparation = '/run/ovranto-vps-boot/firewall-prepared.json';
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const date = (value) => {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed) && new Date(parsed).toISOString() === value);
  return parsed;
};
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };

export function validateVpsOriginApproval(
  approval,
  vps,
  identity,
  bootApproval,
  observed,
  now = Date.now(),
) {
  const record = validateVpsBootApproval(bootApproval, vps, identity, now);
  exact(observed, ['configSha256', 'unitSha256', 'binarySha256', 'caddyUid']);
  for (const name of ['configSha256', 'unitSha256', 'binarySha256'])
    assert.match(observed[name], hex);
  assert.equal(observed.caddyUid, record.caddyUid);
  exact(approval, [
    'schemaVersion',
    'project',
    'profile',
    'confirmation',
    'approvalId',
    'issuedAt',
    'expiresAt',
    'receiptSha256',
    'bootApprovalSha256',
    'machineIdSha256',
    'bootId',
    'observed',
    'runtimeMaxSeconds',
    'ingressAuthorized',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.profile, 'vps');
  assert.equal(approval.confirmation, 'START_VPS_PRIVATE_ORIGIN_ONLY');
  assert.match(approval.approvalId, uuid);
  assert.equal(approval.receiptSha256, vpsReceiptDigest(vps));
  assert.equal(approval.bootApprovalSha256, sha(JSON.stringify(bootApproval)));
  assert.equal(approval.machineIdSha256, identity.machineIdSha256);
  assert.equal(approval.bootId, identity.bootId);
  assert.deepEqual(approval.observed, observed);
  assert.equal(approval.runtimeMaxSeconds, originRuntimeSeconds);
  assert.equal(approval.ingressAuthorized, false);
  const issued = date(approval.issuedAt);
  const expires = date(approval.expiresAt);
  assert.ok(date(bootApproval.issuedAt) <= issued && issued <= now && now < expires);
  assert.ok(expires - issued <= 300_000);
  assert.ok(now + originRuntimeSeconds * 1000 <= date(bootApproval.expiresAt));
  return record;
}

function missing(path) {
  try {
    lstatSync(path);
    throw new Error('Unexpected existing path');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
function command(binary, args) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const unit = (name, property) =>
  command('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
const read = (name) => readLocalAcceptance(join(hostPaths.private, name), verifyOwnedPath);

function assertNoProcess(name) {
  verifyOwnedPath('/usr/bin/pgrep', 'executable');
  const result = spawnSync('/usr/bin/pgrep', ['-x', name], {
    env,
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.ok(!result.error && result.status === 1 && result.stdout.trim() === '');
}

function observeOrigin(record) {
  verifyTrustedHomePaths();
  assertVpsBootWiring();
  assert.equal(unit('docker.service', 'ActiveState'), 'active');
  assert.equal(unit('ovranto-vps-boot-guardian.service', 'ActiveState'), 'active');
  assert.equal(unit('caddy.service', 'LoadState'), 'masked');
  for (const name of [
    'caddy.service',
    'cloudflared.service',
    'ovranto-vm-lab-private-edge.service',
    'ovranto-vm-lab-connector.service',
    'ovranto-vm-lab-live-connector.service',
    'ovranto-vm-lab-connector-guardian.service',
    'ovranto-vm-lab-connector-rehearsal.service',
    'ovranto-vm-lab-connector-rehearsal-worker.service',
    'ovranto-vps-connector.service',
    'ovranto-vps-connector-guardian.service',
  ]) {
    assert.equal(unit(name, 'ActiveState'), 'inactive');
  }
  assertNoProcess('cloudflared');
  assertNoProcess('caddy');
  assert.equal(unit(originUnit, 'ActiveState'), 'activating');
  assert.equal(unit(originUnit, 'SubState'), 'start-pre');
  const installed = '/etc/systemd/system/' + originUnit;
  const canonicalUnit = join(hostPaths.code, 'infra/services', originUnit);
  const canonicalConfig = join(hostPaths.code, 'infra/proxy/Caddyfile.staging-home');
  assert.equal(unit(originUnit, 'FragmentPath'), installed);
  assert.equal(unit(originUnit, 'DropInPaths'), '');
  for (const file of [installed, canonicalUnit, config, canonicalConfig])
    verifyOwnedPath(file, 'file');
  verifyOwnedPath('/usr/bin/caddy', 'executable');
  const unitBytes = readFileSync(installed);
  const configBytes = readFileSync(config);
  assert.deepEqual(unitBytes, readFileSync(canonicalUnit));
  assert.deepEqual(configBytes, readFileSync(canonicalConfig));
  verifyOwnedPath('/run', 'directory');
  verifyOwnedPath('/run/ovranto-vps-boot', 'directory');
  assert.equal(lstatSync('/run/ovranto-vps-boot').mode & 0o7777, 0o700);
  const dir = lstatSync(runtime);
  assert.ok(dir.isDirectory() && !dir.isSymbolicLink() && realpathSync(runtime) === runtime);
  assert.equal(dir.uid, record.caddyUid);
  assert.equal(dir.mode & 0o7777, 0o700);
  missing(join(runtime, 'origin.sock'));
  assertVpsConnectorQuiescent();
  return {
    configSha256: sha(configBytes),
    unitSha256: sha(unitBytes),
    binarySha256: sha(readFileSync('/usr/bin/caddy')),
    caddyUid: Number(command('/usr/bin/id', ['-u', 'caddy'])),
  };
}

// No injected privileged commands in this entrypoint. Hold the shared lock,
// verify the accepted running runtime, then consume approval durably once.
export async function authorizePrivateVpsEdge() {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    verifyOwnedPath('/etc/machine-id', 'file');
    const identity = observeVpsIdentity();
    const vps = read(vpsReceiptName);
    const bootApproval = read(vpsBootApprovalName);
    const approval = read(originApprovalName);
    const record = validateVpsBootApproval(bootApproval, vps, identity);
    const guard = () => {
      assertLegacyVpsDatabaseMode();
      assert.deepEqual(observeVpsIdentity(), identity);
      assert.deepEqual(read(vpsReceiptName), vps);
      assert.deepEqual(read(vpsBootApprovalName), bootApproval);
      assert.deepEqual(read(originApprovalName), approval);
      validateVpsOriginApproval(approval, vps, identity, bootApproval, observeOrigin(record));
    };
    guard();
    verifyVpsRecoveryReview(vps, identity, {
      guard,
      verifyPath: verifyOwnedPath,
      privateDirectory: hostPaths.private,
    });
    const commands = createTrustedIsolationCommands({
      guard,
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    const rules = commands.readRules();
    validateVpsBootPreparation(
      readLocalAcceptance(preparation, verifyOwnedPath),
      vps,
      bootApproval,
      identity,
      rules,
    );
    const network = commands.network();
    validateRunningAcceptance(
      record,
      network,
      commands.containers(),
      commands.volumes(),
      commands.links('br-' + network.Id.slice(0, 12)),
      firewallDigest(commands.readRules()),
      commands.caddyUid(),
    );
    guard();
    const directory = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      const source = join(hostPaths.private, originApprovalName);
      linkSync(
        source,
        join(hostPaths.private, 'vps-private-edge-consumed-' + approval.approvalId + '.json'),
      );
      fsyncSync(directory);
      unlinkSync(source);
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
    return { privateOriginStartApproved: true, ingressAuthorized: false };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['authorize-local']);
    await authorizePrivateVpsEdge();
    process.stdout.write(
      'VPS private origin start approved; no connector or public ingress authorized.\n',
    );
  } catch {
    process.stderr.write('VPS private origin startup rejected; inspect manually.\n');
    process.exitCode = 1;
  }
}
