// Bounded, credential-free network probe; never starts cloudflared or grants ingress.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
import {
  connectorTable,
  connectorPortRules,
  connectorTableSnapshot,
} from './staging-vm-connector-ports.mjs';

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
// Exact review of the blocked static candidate, including all directives.
// Checking selected lines alone permits unexpected pre/post commands or overrides.
export const connectorCandidateExec =
  '/usr/bin/cloudflared tunnel --config /dev/null --no-autoupdate --metrics 127.0.0.1:20241 --edge-ip-version 4 --loglevel info run --token-file %d/tunnel-token';
export function verifyCandidateUnit(text) {
  assert.equal(typeof text, 'string');
  assert.ok(!/[\r\x00]/.test(text));
  const lines = text.split('\n');
  // systemd joins continuation lines even across intervening comments.
  assert.ok(lines.every((line) => !line.trimEnd().endsWith('\\')));
  const directives = lines.filter((line) => line !== '' && !line.startsWith('#'));
  const groups = [
    egressIps.slice(0, 2),
    egressIps.slice(2, 12),
    egressIps.slice(12, 22),
    egressIps.slice(22, 28),
    egressIps.slice(28),
  ];
  const hardening = Object.entries(sandbox)
    .filter(([key]) => !['User', 'Group'].includes(key))
    .map(([key, value]) => key + '=' + value);
  assert.deepEqual(directives, [
    '[Unit]',
    'Description=OVRANTO bounded VM lab Cloudflare connector candidate',
    'Requisite=ovranto-vm-lab-private-edge.service docker.service',
    'After=ovranto-vm-lab-private-edge.service docker.service network-online.target',
    'PartOf=ovranto-vm-lab-private-edge.service docker.service',
    '[Service]',
    'Type=exec',
    'User=ovranto-tunnel',
    'Group=ovranto-tunnel',
    'Environment=PATH=/usr/bin:/bin',
    'Environment=HOME=/nonexistent',
    'Environment=LANG=C',
    'Environment=LC_ALL=C',
    'UnsetEnvironment=NODE_OPTIONS NODE_PATH TUNNEL_TOKEN TUNNEL_TOKEN_FILE TUNNEL_ORIGIN_CERT TUNNEL_CONFIG HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy',
    'LoadCredential=tunnel-token:/etc/ovranto/tunnel-credentials/token',
    'ExecStartPre=/usr/bin/false',
    'ExecStart=' + connectorCandidateExec,
    'Restart=no',
    'RuntimeMaxSec=900',
    'TimeoutStartSec=60s',
    'TimeoutStopSec=15s',
    'UMask=0077',
    ...hardening,
    ...groups.map((group) => 'IPAddressAllow=' + group.join(' ')),
  ]);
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
export function verifyBpfAttachment(output) {
  const programs = JSON.parse(output);
  assert.ok(Array.isArray(programs));
  for (const type of ['cgroup_inet_ingress', 'cgroup_inet_egress']) {
    assert.ok(
      programs.some((p) => p.attach_type === type && Number.isSafeInteger(p.id) && p.id > 0),
      'Missing BPF attachment: ' + type,
    );
  }
}
function probeBpf() {
  const name = 'ovranto-connector-bpf-' + randomUUID() + '.service';
  assert.equal(unit(name, 'LoadState'), 'not-found');
  verifyOwnedPath('/usr/bin/sleep', 'executable');
  try {
    run('/usr/bin/systemd-run', [
      '--unit=' + name,
      ...sandboxArgs(['/usr/bin/sleep', '20']).slice(2),
    ]);
    assert.equal(unit(name, 'ActiveState'), 'active');
    const cgroup = unit(name, 'ControlGroup');
    assert.equal(cgroup, '/system.slice/' + name);
    verifyBpfAttachment(
      run('/usr/sbin/bpftool', ['-j', 'cgroup', 'show', '/sys/fs/cgroup' + cgroup]),
    );
    console.log('CONNECTOR_BPF_ATTACHMENT_PASS');
  } finally {
    run('/usr/bin/systemctl', ['stop', name]);
  }
}
async function preflight(teamName, ports = false) {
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
    const probeOne = (probe) => {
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
    };
    const noTable = () =>
      assert.ok(
        !commands.listTables().some((t) => t.family === 'inet' && t.name === connectorTable),
        'Connector firewall table already exists',
      );
    if (ports) {
      probeBpf();
      const uid = Number(run('/usr/bin/id', ['-u', user]));
      assert.notEqual(uid, commands.caddyUid());
      const rules = connectorPortRules(uid, edgeIps, egressIps);
      noTable();
      commands.checkRules(rules);
      guard();
      noTable();
      commands.applyRules(rules);
      const snapshot = () =>
        connectorTableSnapshot(
          run('/usr/sbin/nft', ['-j', 'list', 'table', 'inet', connectorTable]),
        );
      // If inspection or cleanup fails, retain the restrictive table and
      // refuse further operation. Never delete an unrecognized table.
      const before = snapshot();
      try {
        for (const probe of probes) probeOne(probe);
        const prior = snapshot();
        assert.equal(prior.policy, before.policy);
        probeOne({
          label: 'allowed-edge-ip-wrong-port-denied',
          args: deniedTcpArgs(edgeIps[0], '443'),
          expected: 0,
        });
        const after = snapshot();
        assert.equal(after.policy, before.policy);
        assert.ok(
          after.rejectedPackets > prior.rejectedPackets,
          'No nftables reject-counter evidence',
        );
        console.log('CONNECTOR_PORT_REJECT_COUNTER_PASS');
        guard();
        assert.equal(firewallDigest(commands.readRules()), lab.receipt.firewallSha256);
      } finally {
        guard();
        assert.equal(
          snapshot().policy,
          before.policy,
          'Connector firewall drift; manual review required',
        );
        commands.applyRules('delete table inet ' + connectorTable + '\n');
        noTable();
        console.log('TEMPORARY_CONNECTOR_PORT_TABLE_REMOVED');
      }
      console.log('CONNECTOR_PORT_PREFLIGHT_PASS; activation not authorized');
    } else {
      for (const probe of probes) probeOne(probe);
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
    assert.ok(['probe-local', 'probe-ports'].includes(process.argv[2]));
    await preflight(process.argv[3], process.argv[2] === 'probe-ports');
  } catch (e) {
    console.error(
      e instanceof Error && e.message.startsWith('Probe rejected: ')
        ? e.message
        : 'Connector egress preflight rejected; inspect VM state.',
    );
    process.exitCode = 1;
  }
}
