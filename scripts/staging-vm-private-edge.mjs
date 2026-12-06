// Manual, VM-only local TLS startup gate. Never authorizes a connector or public ingress.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  verifyTrustedHomePaths,
  verifyOwnedPath,
  hostPaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import {
  readLocalAcceptance,
  validateRunningAcceptance,
  firewallDigest,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  validateVmLabReceipt,
  vmLabReceiptDigest,
  validateVmLabFirewallPreparation,
} from './staging-vm-lifecycle-policy.mjs';

export const edgeApprovalName = 'vm-lab-private-edge-approved.json';
const runtime = '/run/ovranto-staging-home-edge';
const config = '/etc/ovranto-vm-lab-edge/Caddyfile';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function validateVmLabEdgeApproval(approval, lab, identity, configSha256, now = Date.now()) {
  validateVmLabReceipt(lab, identity);
  assert.deepEqual(
    Object.keys(approval).sort(),
    [
      'schemaVersion',
      'project',
      'confirmation',
      'receiptSha256',
      'configSha256',
      'uuid',
      'bootId',
      'approvalId',
      'issuedAt',
      'expiresAt',
    ].sort(),
  );
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.confirmation, 'START_VM_LAB_PRIVATE_EDGE_ONLY');
  assert.equal(approval.receiptSha256, vmLabReceiptDigest(lab));
  assert.match(configSha256, /^[a-f0-9]{64}$/);
  assert.equal(approval.configSha256, configSha256);
  assert.equal(approval.uuid, identity.uuid);
  assert.equal(approval.bootId, identity.bootId);
  assert.match(approval.approvalId, uuid);
  const issued = Date.parse(approval.issuedAt),
    expires = Date.parse(approval.expiresAt);
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= 3600000);
}

function missing(path) {
  try {
    lstatSync(path);
    assert.fail('Unexpected path');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
function trustedCommand(binary, args) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    encoding: 'utf8',
    timeout: 10000,
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function unit(name, property) {
  return trustedCommand('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
}
function identity() {
  const sectors = Number(readFileSync('/sys/class/block/vda/size', 'utf8').trim());
  assert.ok(Number.isSafeInteger(sectors) && sectors > 0);
  return {
    uuid: readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
    diskCapacityBytes: sectors * 512,
    virtualization: trustedCommand('/usr/bin/systemd-detect-virt', []),
  };
}

export async function authorizePrivateVmEdge() {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const lab = readLocalAcceptance(
      join(hostPaths.private, 'vm-lab-acceptance.json'),
      verifyOwnedPath,
    );
    const live = identity();
    validateVmLabReceipt(lab, live);
    const approvalPath = join(hostPaths.private, edgeApprovalName);
    const approval = readLocalAcceptance(approvalPath, verifyOwnedPath);
    const canonical = join(hostPaths.code, 'infra/proxy/Caddyfile.staging-home');
    function guard() {
      verifyTrustedHomePaths();
      assert.deepEqual(identity(), live);
      missing(join(hostPaths.private, 'local-acceptance.json'));
      missing(join(hostPaths.private, 'vm-lab-lifecycle-approved.json'));
      missing(join(hostPaths.private, 'vm-lab-connector-active.json'));
      missing(join(hostPaths.private, 'vm-lab-connector-firewall.json'));
      missing(join(hostPaths.private, 'vm-lab-connector-approved.json'));
      missing(join(hostPaths.private, 'vm-lab-live-connector-approved.json'));
      missing(join(hostPaths.private, 'vm-lab-live-connector-active.json'));
      missing(join(hostPaths.private, 'vm-lab-live-connector-firewall.json'));
      missing(join(hostPaths.private, 'vm-lab-live-connector-worker-started.json'));
      missing(join(hostPaths.private, 'vm-lab-live-connector-worker-ready.json'));
      assert.equal(unit('docker.service', 'ActiveState'), 'active');
      assert.equal(unit('caddy.service', 'LoadState'), 'masked');
      assert.equal(unit('caddy.service', 'ActiveState'), 'inactive');
      const marker = '/run/ovranto-vm-lab/docker-boot-approved';
      verifyOwnedPath(marker, 'file');
      assert.equal(lstatSync(marker).mode & 0o7777, 0o600);
      assert.equal(readFileSync(marker, 'utf8').trim(), live.bootId);
      // systemd creates this private directory BEFORE ExecStartPre; its
      // existence blocks lifecycle actions until the edge is stopped.
      verifyOwnedPath('/run', 'directory');
      const dir = lstatSync(runtime);
      assert.ok(dir.isDirectory() && !dir.isSymbolicLink());
      assert.equal(realpathSync(runtime), runtime);
      assert.equal(dir.uid, lab.receipt.caddyUid);
      assert.equal(dir.mode & 0o7777, 0o700);
      missing(join(runtime, 'origin.sock'));
      verifyOwnedPath('/usr/bin/caddy', 'executable');
      verifyOwnedPath(canonical, 'file');
      verifyOwnedPath(config, 'file');
      const bytes = readFileSync(config);
      assert.deepEqual(bytes, readFileSync(canonical));
      validateVmLabEdgeApproval(approval, lab, live, sha256(bytes));
    }
    guard();
    if (live.bootId !== lab.lab.bootId) {
      const proof = readLocalAcceptance(
        join(hostPaths.private, 'vm-lab-firewall-prepared-' + live.bootId + '.json'),
        verifyOwnedPath,
      );
      validateVmLabFirewallPreparation(proof, lab, live);
    }
    const commands = createTrustedIsolationCommands({
      guard,
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    const network = commands.network();
    validateRunningAcceptance(
      lab.receipt,
      network,
      commands.containers(),
      commands.volumes(),
      commands.links('br-' + network.Id.slice(0, 12)),
      firewallDigest(commands.readRules()),
      commands.caddyUid(),
    );
    guard();
    // Consume once before Caddy starts. A failure after consumption requires a new review.
    linkSync(
      approvalPath,
      join(hostPaths.private, 'vm-lab-private-edge-consumed-' + approval.approvalId + '.json'),
    );
    unlinkSync(approvalPath);
    const dir = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['authorize-local']);
    await authorizePrivateVmEdge();
    process.stdout.write(
      'VM lab private edge start authorized; no public ingress or automatic boot.\n',
    );
  } catch {
    process.stderr.write('VM lab private edge startup rejected; inspect manually.\n');
    process.exitCode = 1;
  }
}
