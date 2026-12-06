// Bounded, credential-free network probe; never starts cloudflared or grants ingress.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostPaths,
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
import { validateVmLabReceipt } from './staging-vm-lifecycle-policy.mjs';

const unitPath = 'infra/services/ovranto-vm-lab-connector.service';
const user = 'ovranto-tunnel';
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
export const edgeIps = Object.freeze([
  '198.41.192.167',
  '198.41.192.67',
  '198.41.192.57',
  '198.41.192.107',
  '198.41.192.27',
  '198.41.192.7',
  '198.41.192.227',
  '198.41.192.47',
  '198.41.192.37',
  '198.41.192.77',
  '198.41.200.13',
  '198.41.200.193',
  '198.41.200.33',
  '198.41.200.233',
  '198.41.200.53',
  '198.41.200.63',
  '198.41.200.113',
  '198.41.200.73',
  '198.41.200.43',
  '198.41.200.23',
]);
export const egressIps = Object.freeze(
  [
    '127.0.0.53',
    '127.0.0.54',
    ...edgeIps,
    '104.19.192.29',
    '104.19.192.177',
    '104.19.192.175',
    '104.19.193.29',
    '104.19.192.174',
    '104.19.192.176',
    '104.19.194.29',
    '104.19.195.29',
  ].map((ip) => ip + '/32'),
);
export const sandbox = Object.freeze({
  User: user,
  Group: user,
  NoNewPrivileges: 'true',
  CapabilityBoundingSet: '',
  PrivateTmp: 'true',
  PrivateDevices: 'true',
  ProtectHome: 'true',
  ProtectSystem: 'strict',
  ProtectKernelTunables: 'true',
  ProtectKernelModules: 'true',
  ProtectKernelLogs: 'true',
  ProtectControlGroups: 'true',
  ProtectClock: 'true',
  RestrictSUIDSGID: 'true',
  RestrictRealtime: 'true',
  LockPersonality: 'true',
  SystemCallArchitectures: 'native',
  RestrictAddressFamilies: 'AF_UNIX AF_INET AF_NETLINK',
  IPAddressDeny: 'any',
});
export function verifyCandidateUnit(text) {
  assert.ok(!/^\[Install\]/m.test(text));
  const lines = text.split('\n');
  for (const [k, v] of Object.entries(sandbox))
    assert.deepEqual(
      lines.filter((l) => l.startsWith(k + '=')),
      [k + '=' + v],
    );
  assert.deepEqual(
    lines.filter((l) => l.startsWith('IPAddressAllow=')).flatMap((l) => l.slice(15).split(' ')),
    egressIps,
  );
  assert.deepEqual(
    lines.filter((l) => l.startsWith('ExecStartPre=')),
    ['ExecStartPre=/usr/bin/false'],
  );
  for (const required of [
    'Requisite=ovranto-vm-lab-private-edge.service docker.service',
    'PartOf=ovranto-vm-lab-private-edge.service docker.service',
    'Restart=no',
    'RuntimeMaxSec=900',
    'LoadCredential=tunnel-token:/etc/ovranto/tunnel-credentials/token',
    'ExecStart=/usr/bin/cloudflared tunnel --config /dev/null --no-autoupdate --metrics 127.0.0.1:20241 --edge-ip-version 4 --loglevel info run --token-file %d/tunnel-token',
  ])
    assert.equal(lines.filter((l) => l === required).length, 1);
}
// A failed systemd-run setup must not count as a denied network probe.
// The child shell alone converts the known nc connection failure into success.
function deniedTcpArgs(host, port) {
  return [
    '/usr/bin/bash',
    '--noprofile',
    '--norc',
    '-c',
    '/usr/bin/nc.openbsd -4 -z -w 3 "$1" "$2"; rc=$?; test "$rc" -eq 1',
    'connector-denial',
    host,
    port,
  ];
}
export function probeCommands(teamName) {
  assert.match(teamName, /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
  const curl = [
    '/usr/bin/curl',
    '-q',
    '-4',
    '--fail',
    '--silent',
    '--show-error',
    '--noproxy',
    '*',
    '--proto',
    '=https',
    '--max-time',
    '10',
    '--output',
    '/dev/null',
  ];
  return [
    {
      label: 'edge-region1',
      args: ['/usr/bin/nc.openbsd', '-4', '-z', '-w', '5', edgeIps[0], '7844'],
      expected: 0,
    },
    {
      label: 'edge-region2',
      args: ['/usr/bin/nc.openbsd', '-4', '-z', '-w', '5', edgeIps[10], '7844'],
      expected: 0,
    },
    {
      label: 'management-api',
      args: [...curl, 'https://api.cloudflare.com/client/v4/ips'],
      expected: 0,
    },
    {
      label: 'access-public-keys',
      args: [...curl, 'https://' + teamName + '.cloudflareaccess.com/cdn-cgi/access/certs'],
      expected: 0,
    },
    {
      label: 'direct-app-denied',
      args: deniedTcpArgs('172.30.240.10', '3000'),
      expected: 0,
      denial: true,
    },
    {
      label: 'loopback-ssh-denied',
      args: deniedTcpArgs('127.0.0.1', '22'),
      expected: 0,
      denial: true,
    },
  ];
}
export function sandboxArgs(command) {
  return [
    '--wait',
    '--pipe',
    '--collect',
    '--quiet',
    '--service-type=exec',
    ...Object.entries(sandbox).map(([k, v]) => '--property=' + k + '=' + v),
    '--property=IPAddressAllow=' + egressIps.join(' '),
    '--property=RuntimeMaxSec=20s',
    '--property=TimeoutStopSec=5s',
    ...command,
  ];
}
function run(binary, args) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    timeout: 10000,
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
async function preflight(teamName) {
  const probes = probeCommands(teamName);
  verifyTrustedHomePaths();
  await withExclusiveHomeLock(hostPaths.lock, async () => {
    const lab = readLocalAcceptance(
      join(hostPaths.private, 'vm-lab-acceptance.json'),
      verifyOwnedPath,
    );
    const live = identity();
    validateVmLabReceipt(lab, live);
    const guard = () => {
      verifyTrustedHomePaths();
      assert.deepEqual(identity(), live);
      assert.equal(unit('docker.service', 'ActiveState'), 'active');
      assert.equal(unit('caddy.service', 'LoadState'), 'masked');
      for (const name of [
        'ovranto-vm-lab-private-edge.service',
        'cloudflared.service',
        'ovranto-vm-lab-connector.service',
      ])
        assert.equal(unit(name, 'ActiveState'), 'inactive');
      verifyOwnedPath('/usr/bin/pgrep', 'executable');
      const p = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
        env,
        timeout: 5000,
        stdio: 'ignore',
      });
      assert.ok(!p.error && p.status === 1);
    };
    guard();
    const path = join(hostPaths.code, unitPath);
    verifyOwnedPath(path, 'file');
    verifyCandidateUnit(readFileSync(path, 'utf8'));
    const commands = createTrustedIsolationCommands({
      guard,
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    const n = commands.network();
    validateRunningAcceptance(
      lab.receipt,
      n,
      commands.containers(),
      commands.volumes(),
      commands.links('br-' + n.Id.slice(0, 12)),
      firewallDigest(commands.readRules()),
      commands.caddyUid(),
    );
    verifyOwnedPath('/usr/bin/systemd-run', 'executable');
    verifyOwnedPath('/usr/bin/nc.openbsd', 'executable');
    for (const probe of probes) {
      guard();
      verifyOwnedPath(probe.args[0], 'executable');
      assert.equal(realpathSync(probe.args[0]), probe.args[0]);
      const result = spawnSync('/usr/bin/systemd-run', sandboxArgs(probe.args), {
        env,
        timeout: 30000,
        stdio: 'ignore',
      });
      assert.ok(
        !result.error && result.status === probe.expected,
        'Probe rejected: ' + probe.label,
      );
      console.log('EGRESS_PROBE_PASS ' + probe.label);
    }
    guard();
    assert.equal(firewallDigest(commands.readRules()), lab.receipt.firewallSha256);
    console.log(
      'CONNECTOR_EGRESS_PREFLIGHT_PASS; sampled endpoints only; activation not authorized',
    );
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 4);
    assert.equal(process.argv[2], 'probe-local');
    await preflight(process.argv[3]);
  } catch (e) {
    console.error(
      e instanceof Error && e.message.startsWith('Probe rejected: ')
        ? e.message
        : 'Connector egress preflight rejected; inspect VM state.',
    );
    process.exitCode = 1;
  }
}
