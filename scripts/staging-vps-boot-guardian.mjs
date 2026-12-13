// VPS04b: explicit local boot preparation/check; never starts Docker itself.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostPaths,
  observeVpsIdentity,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import { readLocalAcceptance, writeLocalAcceptance } from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import { verifyVpsRecoveryReview } from './staging-vps-recovery-gate.mjs';
import { vpsReceiptName } from './staging-vm-install-profile.mjs';
import {
  prepareVpsBootFirewall,
  validateVpsBootApproval,
  validateVpsBootPreparation,
  vpsBootApprovalName,
} from './staging-vps-lifecycle-policy.mjs';

import { assertVpsConnectorQuiescent } from './staging-vps-closed-connector.mjs';

const guardian = 'ovranto-vps-boot-guardian.service';
const runtime = '/run/ovranto-vps-boot';
const preparationPath = join(runtime, 'firewall-prepared.json');
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const read = (name) => readLocalAcceptance(join(hostPaths.private, name), verifyOwnedPath);
function fixedCommand(binary, args) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const systemctl = (unit, property) =>
  fixedCommand('/usr/bin/systemctl', ['show', '--property=' + property, '--value', unit]);
function missing(path) {
  try {
    lstatSync(path);
    throw new Error('Unexpected existing path');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Require both effective dependency edges. The deployment operator must also
// review the actual unit and pre-start hooks before installing the candidates.
export function assertVpsBootWiring(show = systemctl) {
  for (const unit of ['docker.service', 'docker.socket']) {
    for (const property of ['Requires', 'After']) {
      assert.ok(show(unit, property).split(/\s+/).includes(guardian));
    }
  }
}

export function assertVpsOffline(
  show = systemctl,
  tasks = () =>
    fixedCommand('/usr/bin/ctr', [
      '--address',
      '/run/containerd/containerd.sock',
      '--namespace',
      'moby',
      'tasks',
      'list',
      '--quiet',
    ]),
) {
  assertVpsBootWiring(show);
  for (const unit of ['docker.service', 'docker.socket'])
    assert.equal(show(unit, 'ActiveState'), 'inactive');
  assert.equal(show('containerd.service', 'ActiveState'), 'active');
  assert.equal(tasks(), '');
}

function closed() {
  verifyTrustedHomePaths();
  assertVpsBootWiring();
  missing('/run/ovranto-staging-home-edge');
  assertVpsConnectorQuiescent();
  for (const unit of [
    'caddy.service',
    'cloudflared.service',
    'ovranto-vps-private-edge.service',
    'ovranto-vps-connector.service',
    'ovranto-vps-connector-guardian.service',
    'ovranto-vm-lab-private-edge.service',
    'ovranto-vm-lab-connector.service',
    'ovranto-vm-lab-live-connector.service',
    'ovranto-vm-lab-connector-guardian.service',
    'ovranto-vm-lab-connector-rehearsal.service',
    'ovranto-vm-lab-connector-rehearsal-worker.service',
  ]) {
    assert.equal(systemctl(unit, 'ActiveState'), 'inactive');
  }
  verifyOwnedPath(runtime, 'directory');
  assert.equal(lstatSync(runtime).mode & 0o7777, 0o700);
}

export function readVpsBootContext() {
  closed();
  verifyOwnedPath('/etc/machine-id', 'file');
  const identity = observeVpsIdentity();
  const vps = read(vpsReceiptName);
  const approval = read(vpsBootApprovalName);
  const record = validateVpsBootApproval(approval, vps, identity);
  return { identity, vps, approval, record };
}

// Re-read root-owned evidence, including approval revocation/expiry, on
// every call. This is read-only and safe from daemon/socket pre-start hooks.
export function checkTrustedVpsBoot(expected) {
  const context = readVpsBootContext();
  if (expected) assert.deepEqual(context, expected);
  const commands = createTrustedIsolationCommands({
    guard: closed,
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
  assert.equal(commands.caddyUid(), context.record.caddyUid);
  const prepared = readLocalAcceptance(preparationPath, verifyOwnedPath);
  validateVpsBootPreparation(
    prepared,
    context.vps,
    context.approval,
    context.identity,
    commands.readRules(),
  );
  assert.deepEqual(readVpsBootContext(), context);
  return context;
}

// Verify independent restore evidence again at each privileged start
// boundary, not just the firewall preparation of an earlier boot.
export function checkTrustedVpsRecovery(
  context,
  guard = () => {
    assert.deepEqual(readVpsBootContext(), context);
  },
) {
  return verifyVpsRecoveryReview(context.vps, context.identity, {
    guard,
    verifyPath: verifyOwnedPath,
    privateDirectory: hostPaths.private,
  });
}

export async function prepareTrustedVpsBoot() {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const context = readVpsBootContext();
    const guard = () => {
      assert.deepEqual(readVpsBootContext(), context);
      assertVpsOffline();
    };
    guard();
    missing(preparationPath);
    checkTrustedVpsRecovery(context, guard);
    const commands = createTrustedIsolationCommands({
      guard,
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    const prepared = prepareVpsBootFirewall(
      context.vps,
      context.approval,
      context.identity,
      commands,
      guard,
    );
    guard();
    writeLocalAcceptance(preparationPath, prepared);
    checkTrustedVpsBoot(context);
    checkTrustedVpsRecovery(context, guard);
    return { firewallPrepared: true, dockerStarted: false, ingressAuthorized: false };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, ...extra] = process.argv.slice(2);
    assert.equal(extra.length, 0);
    assert.ok(['prepare-boot', 'check-prepared'].includes(action));
    if (action === 'prepare-boot') await prepareTrustedVpsBoot();
    else {
      const context = checkTrustedVpsBoot();
      checkTrustedVpsRecovery(context);
      checkTrustedVpsBoot(context);
    }
    process.stdout.write('VPS boot firewall gate PASS; no ingress authorized.\n');
  } catch {
    process.stderr.write('VPS boot firewall gate rejected; inspect state before retry.\n');
    process.exitCode = 1;
  }
}
