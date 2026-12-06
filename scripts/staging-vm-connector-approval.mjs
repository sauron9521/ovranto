// Owner-reviewed, one-use bounded VM connector authorization contract.
// This revision never opens a socket, changes firewall rules or starts a unit.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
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
  writeLocalAcceptance,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  validateVmLabReceipt,
  vmLabReceiptDigest,
  validateVmLabFirewallPreparation,
} from './staging-vm-lifecycle-policy.mjs';
import { auditHomeAccess, cloudflareReader, validateAccessReview } from './staging-home-access.mjs';
import { readPrivateInput } from './staging-home-access-audit.mjs';
import { homeTunnelCandidate } from './staging-home-tunnel.mjs';
import { verifyCandidateUnit, verifyBpfAttachment } from './staging-vm-connector-egress.mjs';
import { connectorTable } from './staging-vm-connector-ports.mjs';

export const connectorApprovalName = 'vm-lab-connector-approved.json';
export const connectorConfirmation = 'START_BOUNDED_VM_CONNECTOR_ONLY';
export const connectorApprovalMaxMs = 300_000;
export const connectorRuntimeSeconds = 900;
const edge = 'ovranto-vm-lab-private-edge.service';
const connector = 'ovranto-vm-lab-connector.service';
const guardian = 'ovranto-vm-lab-connector-guardian.service';
const runtime = '/run/ovranto-staging-home-edge';
const socket = runtime + '/origin.sock';
const ca = '/etc/ovranto/staging-home-edge/origin-ca.crt';
const originalCa = '/var/lib/ovranto-vm-lab-private-edge/caddy/pki/authorities/local/root.crt';
const tunnelTokenPath = '/etc/ovranto/tunnel-credentials/token';
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const digestFields = [
  'receiptSha256',
  'firewallSha256',
  'reviewSha256',
  'caSha256',
  'edgeConfigSha256',
  'connectorUnitSha256',
  'connectorBinarySha256',
  'tunnelTokenSha256',
];
export function validateConnectorContext(context) {
  exact(context, [
    ...digestFields,
    'uuid',
    'bootId',
    'edgeInvocation',
    'directory',
    'socket',
    'caddyUid',
    'connectorUid',
    'configurationVersion',
  ]);
  for (const key of digestFields) assert.match(context[key], /^[a-f0-9]{64}$/);
  assert.match(context.uuid, uuid);
  assert.match(context.bootId, uuid);
  assert.match(context.edgeInvocation, /^[a-f0-9]{32}$/);
  assert.notEqual(context.edgeInvocation, '0'.repeat(32));
  for (const value of [context.directory, context.socket]) {
    exact(value, ['dev', 'ino']);
    assert.match(value.dev, /^(0|[1-9][0-9]*)$/);
    assert.match(value.ino, /^[1-9][0-9]*$/);
  }
  assert.notDeepEqual(context.directory, context.socket);
  for (const uid of [context.caddyUid, context.connectorUid])
    assert.ok(Number.isSafeInteger(uid) && uid > 0 && uid < 4294967295);
  assert.notEqual(context.caddyUid, context.connectorUid);
  assert.ok(Number.isSafeInteger(context.configurationVersion) && context.configurationVersion > 0);
}
export function createConnectorApproval(context, now = Date.now(), approvalId = randomUUID()) {
  validateConnectorContext(context);
  assert.match(approvalId, uuid);
  assert.ok(Number.isSafeInteger(now));
  return {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    confirmation: connectorConfirmation,
    approvalId,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + connectorApprovalMaxMs).toISOString(),
    runtimeMaxSeconds: connectorRuntimeSeconds,
    context: structuredClone(context),
  };
}
export function validateConnectorApproval(approval, context, now = Date.now()) {
  validateConnectorContext(context);
  exact(approval, [
    'schemaVersion',
    'project',
    'confirmation',
    'approvalId',
    'issuedAt',
    'expiresAt',
    'runtimeMaxSeconds',
    'context',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.confirmation, connectorConfirmation);
  assert.equal(approval.runtimeMaxSeconds, connectorRuntimeSeconds);
  assert.match(approval.approvalId, uuid);
  const issued = Date.parse(approval.issuedAt),
    expires = Date.parse(approval.expiresAt);
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= connectorApprovalMaxMs);
  validateConnectorContext(approval.context);
  assert.deepEqual(approval.context, context);
}
// Cloudflared's standard base64 TunnelToken envelope is {a,t,s,e?}.
// Only the exact reviewed account/tunnel and the default edge are accepted.
// Never return or log the decoded credential.
export function verifyConnectorToken(token, review) {
  assert.equal(typeof token, 'string');
  assert.match(token, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.ok(token.length <= 4096);
  const bytes = Buffer.from(token, 'base64');
  assert.equal(bytes.toString('base64'), token);
  const decoded = JSON.parse(bytes.toString('utf8'));
  exact(decoded, Object.hasOwn(decoded, 'e') ? ['a', 't', 's', 'e'] : ['a', 't', 's']);
  assert.equal(decoded.a, review.accountId);
  assert.equal(decoded.t, review.tunnelId);
  assert.ok(!Object.hasOwn(decoded, 'e') || decoded.e === '');
  assert.equal(typeof decoded.s, 'string');
  const secret = Buffer.from(decoded.s, 'base64');
  assert.ok(secret.length >= 32 && secret.length <= 512);
  assert.equal(secret.toString('base64'), decoded.s);
}
function syncDirectory(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
// Caller must hold the operation lock and have re-collected the live context.
// A durable consumed link is created BEFORE removing the pending link.
// A crash between links leaves nlink=2, which readPrivateInput refuses.
export function consumeConnectorApproval(directory, context, now = Date.now()) {
  const path = join(directory, connectorApprovalName);
  const approval = JSON.parse(readPrivateInput(path, 32768));
  validateConnectorApproval(approval, context, now);
  linkSync(path, join(directory, 'vm-lab-connector-consumed-' + approval.approvalId + '.json'));
  syncDirectory(directory);
  unlinkSync(path);
  syncDirectory(directory);
  return approval;
}
function run(binary, args, timeout = 10000) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    timeout,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const unit = (name, property) =>
  run('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
function identity() {
  return {
    uuid: readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
    diskCapacityBytes: Number(readFileSync('/sys/class/block/vda/size', 'utf8').trim()) * 512,
    virtualization: run('/usr/bin/systemd-detect-virt', []),
  };
}
function absent(path) {
  try {
    lstatSync(path);
    assert.fail('Unexpected state path');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}
function readTrustedPrivate(path, limit) {
  verifyOwnedPath(path, 'file');
  return readPrivateInput(path, limit);
}
function readTrustedFile(path, limit) {
  verifyOwnedPath(path, 'file');
  const info = lstatSync(path);
  assert.ok(info.size > 0 && info.size <= limit);
  return readFileSync(path);
}
function objectIdentity(path, kind, uid, mode) {
  const st = lstatSync(path, { bigint: true });
  assert.ok(kind === 'directory' ? st.isDirectory() : st.isSocket());
  assert.equal(st.uid, BigInt(uid));
  assert.equal(st.mode & 0o7777n, BigInt(mode));
  assert.equal(realpathSync(path), path);
  return { dev: st.dev.toString(), ino: st.ino.toString() };
}
function collectLocalContext(review, reviewBytes, mode = 'closed') {
  assert.ok(['closed', 'rehearsal', 'live-review', 'live-guardian'].includes(mode));
  verifyTrustedHomePaths();
  const lab = readLocalAcceptance(
    join(hostPaths.private, 'vm-lab-acceptance.json'),
    verifyOwnedPath,
  );
  const live = identity();
  validateVmLabReceipt(lab, live);
  const invocation = unit(edge, 'InvocationID');
  assert.match(invocation, /^[a-f0-9]{32}$/);
  assert.notEqual(invocation, '0'.repeat(32));
  const guard = () => {
    verifyTrustedHomePaths();
    assert.deepEqual(identity(), live);
    assert.equal(unit('docker.service', 'ActiveState'), 'active');
    assert.equal(unit(edge, 'ActiveState'), 'active');
    assert.equal(unit(edge, 'InvocationID'), invocation);
    assert.equal(unit('caddy.service', 'LoadState'), 'masked');
    assert.equal(unit('caddy.service', 'ActiveState'), 'inactive');
    const rehearsalUnit = 'ovranto-vm-lab-connector-rehearsal.service';
    if (mode === 'rehearsal') {
      assert.equal(unit(rehearsalUnit, 'ActiveState'), 'active');
      assert.equal(unit(rehearsalUnit, 'MainPID'), String(process.pid));
    } else assert.equal(unit(rehearsalUnit, 'ActiveState'), 'inactive');
    assert.equal(
      unit('ovranto-vm-lab-connector-rehearsal-worker.service', 'ActiveState'),
      'inactive',
    );
    for (const name of ['cloudflared.service', connector, 'ovranto-vm-lab-live-connector.service'])
      assert.equal(unit(name, 'ActiveState'), 'inactive');
    if (mode === 'live-guardian') {
      assert.equal(unit(guardian, 'ActiveState'), 'active');
      assert.equal(unit(guardian, 'MainPID'), String(process.pid));
    } else assert.equal(unit(guardian, 'ActiveState'), 'inactive');
    for (const name of [
      'local-acceptance.json',
      'vm-lab-lifecycle-approved.json',
      'vm-lab-private-edge-approved.json',
      'vm-lab-connector-active.json',
      'vm-lab-connector-firewall.json',
      'vm-lab-live-connector-active.json',
      'vm-lab-live-connector-firewall.json',
      'vm-lab-live-connector-worker-started.json',
      'vm-lab-live-connector-worker-ready.json',
    ])
      absent(join(hostPaths.private, name));
    if (mode !== 'live-guardian')
      absent(join(hostPaths.private, 'vm-lab-live-connector-approved.json'));
    if (mode === 'live-review' || mode === 'live-guardian')
      absent(join(hostPaths.private, connectorApprovalName));
    const marker = '/run/ovranto-vm-lab/docker-boot-approved';
    assert.equal(readTrustedPrivate(marker, 128).trim(), live.bootId);
    verifyOwnedPath('/usr/bin/pgrep', 'executable');
    const p = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
      env,
      timeout: 5000,
      stdio: 'ignore',
    });
    assert.ok(!p.error && p.status === 1);
  };
  guard();
  if (live.bootId !== lab.lab.bootId)
    validateVmLabFirewallPreparation(
      readLocalAcceptance(
        join(hostPaths.private, 'vm-lab-firewall-prepared-' + live.bootId + '.json'),
        verifyOwnedPath,
      ),
      lab,
      live,
    );
  const commands = createTrustedIsolationCommands({
    guard,
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
  const network = commands.network();
  const firewallSha256 = firewallDigest(commands.readRules());
  validateRunningAcceptance(
    lab.receipt,
    network,
    commands.containers(),
    commands.volumes(),
    commands.links('br-' + network.Id.slice(0, 12)),
    firewallSha256,
    commands.caddyUid(),
  );
  assert.ok(!commands.listTables().some((t) => t.family === 'inet' && t.name === connectorTable));
  const uid = Number(run('/usr/bin/id', ['-u', 'ovranto-tunnel']));
  const gid = Number(run('/usr/bin/id', ['-g', 'ovranto-tunnel']));
  assert.equal(run('/usr/bin/id', ['-G', 'ovranto-tunnel']), String(gid));
  assert.ok(uid > 0 && uid !== lab.receipt.caddyUid && gid > 0);
  const directory = objectIdentity(runtime, 'directory', lab.receipt.caddyUid, 0o700);
  const sock = objectIdentity(socket, 'socket', lab.receipt.caddyUid, 0o200);
  assert.equal(
    run('/usr/bin/getfacl', ['-cpn', '--', runtime]),
    'user::rwx\ngroup::---\nother::---',
  );
  assert.equal(
    run('/usr/bin/getfacl', ['-cpn', '--', socket]),
    'user::-w-\ngroup::---\nother::---',
  );
  const cert = readTrustedFile(ca, 32768);
  assert.equal(lstatSync(ca).mode & 0o7777, 0o440);
  assert.equal(lstatSync(ca).gid, gid);
  const original = lstatSync(originalCa);
  assert.ok(
    original.isFile() && !original.isSymbolicLink() && original.size > 0 && original.size <= 32768,
  );
  assert.equal(realpathSync(originalCa), originalCa);
  assert.deepEqual(cert, readFileSync(originalCa));
  const edgePath = '/etc/systemd/system/' + edge;
  assert.equal(unit(edge, 'FragmentPath'), edgePath);
  assert.equal(unit(edge, 'DropInPaths'), '');
  assert.deepEqual(
    readTrustedFile(edgePath, 32768),
    readTrustedFile(join(hostPaths.code, 'infra/services', edge), 32768),
  );
  assert.equal(unit(edge, 'User'), 'caddy');
  assert.equal(unit(edge, 'Group'), 'caddy');
  assert.equal(unit(edge, 'ControlGroup'), '/system.slice/' + edge);
  verifyBpfAttachment(
    run('/usr/sbin/bpftool', ['-j', 'cgroup', 'show', '/sys/fs/cgroup/system.slice/' + edge]),
  );
  const edgeConfig = readTrustedFile('/etc/ovranto-vm-lab-edge/Caddyfile', 32768);
  assert.deepEqual(
    edgeConfig,
    readTrustedFile(join(hostPaths.code, 'infra/proxy/Caddyfile.staging-home'), 32768),
  );
  const connectorUnit = readTrustedFile(join(hostPaths.code, 'infra/services', connector), 32768);
  verifyCandidateUnit(connectorUnit.toString('utf8'));
  verifyOwnedPath('/usr/bin/cloudflared', 'executable');
  const binary = readTrustedFile('/usr/bin/cloudflared', 128 * 1024 * 1024);
  const tunnelToken = readTrustedPrivate(tunnelTokenPath, 4096);
  verifyConnectorToken(tunnelToken.trim(), review);
  guard();
  assert.equal(firewallDigest(commands.readRules()), firewallSha256);
  assert.deepEqual(objectIdentity(runtime, 'directory', lab.receipt.caddyUid, 0o700), directory);
  assert.deepEqual(objectIdentity(socket, 'socket', lab.receipt.caddyUid, 0o200), sock);
  return {
    receiptSha256: vmLabReceiptDigest(lab),
    firewallSha256,
    reviewSha256: sha256(reviewBytes),
    caSha256: sha256(cert),
    edgeConfigSha256: sha256(edgeConfig),
    connectorUnitSha256: sha256(connectorUnit),
    connectorBinarySha256: sha256(binary),
    tunnelTokenSha256: sha256(tunnelToken),
    uuid: live.uuid,
    bootId: live.bootId,
    edgeInvocation: invocation,
    directory,
    socket: sock,
    caddyUid: lab.receipt.caddyUid,
    connectorUid: uid,
  };
}
export async function collectReviewedConnectorContext({ collect, audit, readInputs }) {
  const inputs = readInputs();
  const review = JSON.parse(inputs.reviewBytes);
  validateAccessReview(review);
  homeTunnelCandidate(review);
  // The bounded lab is an owner-only pilot, not a general beta allowlist.
  const lists = Object.values(review.allowedEmails);
  assert.ok(lists.every((list) => list.length === 1 && list[0] === lists[0][0]));
  const before = collect(review, inputs.reviewBytes);
  const result = await audit(review, inputs.readToken);
  exact(result, ['scope', 'checkedHosts', 'configurationVersion', 'deploymentAuthorized']);
  assert.equal(result.scope, 'home-staging-access');
  assert.equal(result.checkedHosts, 5);
  assert.equal(result.deploymentAuthorized, false);
  assert.deepEqual(readInputs(), inputs);
  const after = collect(review, inputs.reviewBytes);
  assert.deepEqual(after, before);
  const context = { ...after, configurationVersion: result.configurationVersion };
  validateConnectorContext(context);
  return context;
}
function readInputs() {
  return {
    reviewBytes: readTrustedPrivate(join(hostPaths.private, 'connector-access-review.json'), 32768),
    readToken: readTrustedPrivate(
      join(hostPaths.private, 'connector-access-read-token'),
      1024,
    ).trim(),
  };
}
async function audit(review, token) {
  const deadline = AbortSignal.timeout(45_000);
  let calls = 0;
  const get = cloudflareReader(token, (url, options) =>
    fetch(url, { ...options, signal: AbortSignal.any([options.signal, deadline]) }),
  );
  return auditHomeAccess(review, (path) => {
    assert.ok(++calls <= 20);
    deadline.throwIfAborted();
    return get(path);
  });
}
// Only a verified root rehearsal main process may use the exceptional local-state mode.
// This does not grant activation; the caller must consume a matching approval.
export async function reviewCurrentConnectorContext(rehearsal = false) {
  return collectReviewedConnectorContext({
    collect: (review, bytes) =>
      collectLocalContext(review, bytes, rehearsal ? 'rehearsal' : 'closed'),
    audit,
    readInputs,
  });
}
// Live review is separately scoped; it still cannot start or mutate resources.
export async function reviewLiveConnectorBase(inGuardian = false) {
  return collectReviewedConnectorContext({
    collect: (review, bytes) =>
      collectLocalContext(review, bytes, inGuardian ? 'live-guardian' : 'live-review'),
    audit,
    readInputs,
  });
}
export async function verifyCurrentConnectorCloud(context) {
  validateConnectorContext(context);
  const inputs = readInputs();
  assert.equal(sha256(inputs.reviewBytes), context.reviewSha256);
  const review = JSON.parse(inputs.reviewBytes);
  const result = await audit(review, inputs.readToken);
  assert.equal(result.scope, 'home-staging-access');
  assert.equal(result.checkedHosts, 5);
  assert.equal(result.deploymentAuthorized, false);
  assert.equal(result.configurationVersion, context.configurationVersion);
  assert.deepEqual(readInputs(), inputs);
}
async function operate(command, confirmation) {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const context = await reviewCurrentConnectorContext();
    const path = join(hostPaths.private, connectorApprovalName);
    if (command === 'approve-local') {
      assert.equal(confirmation, connectorConfirmation);
      const approval = createConnectorApproval(context);
      writeLocalAcceptance(path, approval);
      console.log(
        'CONNECTOR_APPROVAL_CREATED; candidate remains blocked; activation not authorized',
      );
    } else if (command === 'check-local') {
      assert.equal(confirmation, undefined);
      const approval = readLocalAcceptance(path, verifyOwnedPath);
      validateConnectorApproval(approval, context);
      console.log('CONNECTOR_APPROVAL_CHECK_PASS; candidate remains blocked');
    } else {
      assert.equal(command, 'review-local');
      assert.equal(confirmation, undefined);
      console.log('CONNECTOR_APPROVAL_REVIEW_PASS; activation not authorized');
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, confirmation, ...extra] = process.argv.slice(2);
    assert.ok(['review-local', 'approve-local', 'check-local'].includes(command) && !extra.length);
    await operate(command, confirmation);
  } catch {
    console.error(
      'Connector approval rejected; no activation or credential disclosure. Inspect owner inputs and VM state.',
    );
    process.exitCode = 1;
  }
}
