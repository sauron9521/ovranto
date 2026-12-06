// Offline owner-operated probe: no tunnel token, Cloudflare call, or ingress.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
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
import { validateVmLabReceipt } from './staging-vm-lifecycle-policy.mjs';
import { homeRoutes } from './staging-home-tunnel.mjs';

const user = 'ovranto-tunnel';
const edge = 'ovranto-vm-lab-private-edge.service';
const dir = '/run/ovranto-staging-home-edge';
const socket = dir + '/origin.sock';
const ca = '/etc/ovranto/staging-home-edge/origin-ca.crt';
const originalCa = '/var/lib/ovranto-vm-lab-private-edge/caddy/pki/authorities/local/root.crt';
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
export const probePaths = Object.freeze({
  'staging.ovranto.com': '/uk',
  'app-staging.ovranto.com': '/login',
  'coach-staging.ovranto.com': '/login',
  'admin-staging.ovranto.com': '/sign-in',
  'api-staging.ovranto.com': '/health/ready',
});
export function offlineProbeArgs(host, path) {
  assert.ok(Object.hasOwn(probePaths, host));
  assert.ok([probePaths[host], '/internal/metrics', '/backend/internal/metrics'].includes(path));
  return [
    '--wait',
    '--pipe',
    '--collect',
    '--quiet',
    '--service-type=exec',
    '--property=User=' + user,
    '--property=Group=' + user,
    '--property=NoNewPrivileges=yes',
    '--property=CapabilityBoundingSet=',
    '--property=ProtectSystem=strict',
    '--property=ProtectHome=yes',
    '--property=PrivateTmp=yes',
    '--property=PrivateDevices=yes',
    '--property=RestrictAddressFamilies=AF_UNIX',
    '--property=IPAddressDeny=any',
    '--property=RuntimeMaxSec=20s',
    '--property=TimeoutStopSec=5s',
    '/usr/bin/curl',
    '-q',
    '--silent',
    '--show-error',
    '--noproxy',
    '*',
    '--proto',
    '=https',
    '--unix-socket',
    socket,
    '--cacert',
    ca,
    '--max-time',
    '10',
    '--output',
    '/dev/null',
    '--write-out',
    '%{http_code}',
    'https://' + host + path,
  ];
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
function identity() {
  return {
    uuid: readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
    diskCapacityBytes: Number(readFileSync('/sys/class/block/vda/size', 'utf8').trim()) * 512,
    virtualization: run('/usr/bin/systemd-detect-virt', []),
  };
}
function unit(name, property) {
  return run('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
}
function acl(path) {
  return run('/usr/bin/getfacl', ['-cpn', '--', path]);
}
function change(args, path) {
  run('/usr/bin/setfacl', [...args, '--', path]);
}
function sameObject(path, baseline) {
  const st = lstatSync(path);
  assert.equal(st.dev, baseline.dev);
  assert.equal(st.ino, baseline.ino);
  assert.equal(st.uid, baseline.uid);
  assert.equal(realpathSync(path), path);
}
export async function probeConnector() {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const lab = readLocalAcceptance(
      join(hostPaths.private, 'vm-lab-acceptance.json'),
      verifyOwnedPath,
    );
    const live = identity();
    validateVmLabReceipt(lab, live);
    const invocation = unit(edge, 'InvocationID');
    assert.match(invocation, /^[a-f0-9]{32}$/);
    const guard = () => {
      verifyTrustedHomePaths();
      assert.deepEqual(identity(), live);
      assert.equal(unit(edge, 'ActiveState'), 'active');
      assert.equal(unit(edge, 'InvocationID'), invocation);
      assert.equal(unit('caddy.service', 'LoadState'), 'masked');
      assert.equal(unit('cloudflared.service', 'ActiveState'), 'inactive');
      assert.equal(unit('ovranto-vm-lab-connector.service', 'ActiveState'), 'inactive');
    };
    guard();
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
    const uid = Number(run('/usr/bin/id', ['-u', user]));
    assert.ok(Number.isSafeInteger(uid) && uid > 0 && uid !== lab.receipt.caddyUid);
    verifyOwnedPath(ca, 'file');
    verifyOwnedPath('/usr/bin/curl', 'executable');
    verifyOwnedPath('/usr/bin/pgrep', 'executable');
    const processes = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
      env,
      timeout: 5000,
      stdio: 'ignore',
    });
    assert.ok(!processes.error && processes.status === 1, 'Cloudflared must be stopped');
    const cert = lstatSync(ca);
    assert.equal(cert.mode & 0o7777, 0o440);
    assert.deepEqual(readFileSync(ca), readFileSync(originalCa));
    const d = lstatSync(dir),
      s = lstatSync(socket);
    assert.ok(d.isDirectory() && s.isSocket());
    assert.equal(d.uid, lab.receipt.caddyUid);
    assert.equal(s.uid, d.uid);
    assert.equal(d.mode & 0o7777, 0o700);
    assert.equal(s.mode & 0o7777, 0o200);
    sameObject(dir, d);
    sameObject(socket, s);
    assert.equal(acl(dir), 'user::rwx\ngroup::---\nother::---');
    assert.equal(acl(socket), 'user::-w-\ngroup::---\nother::---');
    // Reject baseline ACL drift rather than removing unrelated permissions.
    // Both modified objects are checked by inode again before cleanup.
    try {
      change(['-m', 'u:' + uid + ':--x'], dir);
      change(['-m', 'u:' + uid + ':-w-'], socket);
      for (const host of Object.keys(homeRoutes)) {
        guard();
        sameObject(dir, d);
        sameObject(socket, s);
        assert.equal(
          run('/usr/bin/systemd-run', offlineProbeArgs(host, probePaths[host]), 30000),
          '200',
        );
        assert.equal(
          run('/usr/bin/systemd-run', offlineProbeArgs(host, '/internal/metrics'), 30000),
          '404',
        );
      }
      guard();
      verifyOwnedPath('/usr/sbin/runuser', 'executable');
      verifyOwnedPath('/usr/bin/curl', 'executable');
      // Outside AF_UNIX-only sandbox: directly exercise the existing nft UID boundary.
      const direct = spawnSync(
        '/usr/sbin/runuser',
        [
          '-u',
          user,
          '--',
          '/usr/bin/curl',
          '-q',
          '--silent',
          '--noproxy',
          '*',
          '--max-time',
          '5',
          '--output',
          '/dev/null',
          'http://172.30.240.10:3000/health/ready',
        ],
        { env, timeout: 10000, stdio: 'ignore' },
      );
      assert.ok(
        !direct.error && [7, 28].includes(direct.status),
        'Direct API access not proven denied',
      );
      guard();
      assert.equal(firewallDigest(commands.readRules()), lab.receipt.firewallSha256);
    } finally {
      // Even a failed HTTP probe must not leave connector access in place.
      for (const [path, baseline, mode] of [
        [socket, s, 0o200],
        [dir, d, 0o700],
      ]) {
        let current;
        try {
          current = lstatSync(path);
        } catch (e) {
          if (e.code === 'ENOENT') continue;
          throw e;
        }
        assert.equal(current.ino, baseline.ino);
        sameObject(path, baseline);
        change(['-b'], path);
        assert.equal(lstatSync(path).mode & 0o7777, mode);
      }
    }
    assert.equal(acl(dir), 'user::rwx\ngroup::---\nother::---');
    assert.equal(acl(socket), 'user::-w-\ngroup::---\nother::---');
    console.log(
      'OFFLINE_CONNECTOR_PROBE_PASS: five TLS routes, private paths denied, direct API denied, ACL restored; no tunnel connection.',
    );
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['probe-local']);
    await probeConnector();
  } catch {
    console.error('Offline connector probe rejected; inspect edge/ACL state manually.');
    process.exitCode = 1;
  }
}
