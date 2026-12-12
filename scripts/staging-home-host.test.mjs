import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  collectHomeHostInventory,
  listeningPorts,
  validateHomeHostInventory,
} from './staging-home-host.mjs';

function fixture() {
  const mount = { target: '/srv', source: '/dev/test', fstype: 'ext4', 'maj:min': '259:8' };
  const commands = [];
  const run = (command, args) => {
    commands.push([command, args]);
    if (command === 'docker') {
      assert.deepEqual(args.slice(0, 2), ['--host', 'unix:///var/run/docker.sock']);
      const sub = args.slice(2);
      if (sub[0] === 'info') return '/srv/docker';
      if (sub.includes('--filter')) {
        assert.equal(sub.at(-1), 'label=com.docker.compose.project=ovranto-staging-home');
        return '';
      }
      if (sub[0] === 'ps') return 'dev-postgres-1\ndev-redis-1';
      if (sub[0] === 'volume') return 'dev_postgres';
      if (sub[0] === 'network' && sub[1] === 'inspect')
        return JSON.stringify([
          { Id: 'a'.repeat(64), IPAM: { Config: [{ Subnet: '172.18.0.0/16' }] } },
        ]);
      if (sub[0] === 'network' && sub.includes('--no-trunc')) return 'a'.repeat(64);
      if (sub[0] === 'network') return 'dev_default';
    }
    if (command === 'ip')
      return JSON.stringify(
        args.includes('route')
          ? [{ dst: 'default' }, { dst: '192.168.1.0/24' }]
          : [{ addr_info: [{ family: 'inet', local: '192.168.1.5', prefixlen: 24 }] }],
      );
    if (command === 'findmnt') return JSON.stringify({ filesystems: [mount] });
    if (command === 'ss')
      return 'LISTEN 0 128 127.0.0.1:5432 0.0.0.0:*\nLISTEN 0 128 [::]:22 [::]:*';
    if (command === 'systemctl') return args[0] === 'is-active' ? 'active' : 'enabled';
    assert.fail('unexpected command');
  };
  const filesystem = {
    realpath: (path) => path,
    statfs: () => ({ bavail: 80 * 1024 ** 2, bsize: 1024 }),
  };
  return { commands, inventory: collectHomeHostInventory(run, filesystem), run, filesystem };
}

test('read-only inventory addresses local Docker explicitly, allows existing Dev and never authorizes deployment', () => {
  const f = fixture();
  assert.deepEqual(validateHomeHostInventory(f.inventory), {
    project: 'ovranto-staging-home',
    firstInstallInventory: 'PASS',
    deploymentAuthorized: false,
  });
  assert.equal(f.commands.filter(([c]) => c === 'docker').length, 9);
  for (const [command, args] of f.commands) {
    if (command === 'docker') assert.ok(['info', 'ps', 'volume', 'network'].includes(args[2]));
    if (command === 'systemctl') assert.ok(['is-active', 'is-enabled'].includes(args[0]));
  }
});

test('refuses unsafe data-root, missing mount, low headroom, occupied port and existing project resources', () => {
  for (const change of [
    (i) => {
      i.dockerActive = 'inactive';
    },
    (i) => {
      i.dockerEnabled = 'disabled';
    },
    (i) => {
      i.dockerRoot = '/var/lib/docker';
    },
    (i) => {
      i.canonicalDockerRoot = '/srv/dev';
    },
    (i) => {
      i.srvMount.target = '/';
    },
    (i) => {
      i.srvMount.fstype = 'tmpfs';
    },
    (i) => {
      i.dockerMount = { ...i.dockerMount, 'maj:min': '8:1' };
    },
    (i) => {
      i.stagingMount = { ...i.stagingMount, source: '/dev/other' };
    },
    (i) => {
      i.freeBytes = 39 * 1024 ** 3;
    },
    ...[80, 443, 3000, 3001, 3002, 3003, 3004].map((port) => (i) => {
      i.ports.push(port);
    }),
    (i) => {
      i.existingCidrs.push('172.30.0.0/16');
    },
    (i) => {
      i.containers.push('ovranto-staging-home-api-1');
    },
    (i) => {
      i.volumes.push('ovranto-staging-home_staging-db');
    },
    (i) => {
      i.networks.push('ovranto-staging-home_default');
    },
    (i) => {
      i.labeled.containers.push('unexpected-container');
    },
    (i) => {
      i.labeled.volumes.push('foreign-volume');
    },
    (i) => {
      i.labeled.networks.push('foreign-network');
    },
  ]) {
    const { inventory } = fixture();
    change(inventory);
    assert.throws(() => validateHomeHostInventory(inventory));
  }
});

test('recognizes wildcard and IPv6 listeners; malformed output fails closed', () => {
  assert.deepEqual(
    listeningPorts(
      'LISTEN 0 128 *:3000 *:*\nLISTEN 0 128 [::]:443 [::]:*\nLISTEN 0 128 127.0.0.1:3001 0.0.0.0:*',
    ),
    [3000, 443, 3001],
  );
  assert.deepEqual(listeningPorts(''), []);
  assert.throws(() => listeningPorts('invalid'));
  assert.throws(() => listeningPorts('LISTEN 0 128 *:http *:*'));
});

test('collector rejects unexpected Docker data-root or canonical path before inspecting resources', () => {
  const f = fixture();
  assert.throws(() => collectHomeHostInventory(() => '/var/lib/docker', f.filesystem));
  assert.throws(() =>
    collectHomeHostInventory(f.run, { ...f.filesystem, realpath: () => '/srv/dev' }),
  );
});

test('explicit VM lab inventory retains common gates and is rejected by home profile', () => {
  const { inventory } = fixture();
  const mount = { target: '/', source: '/dev/test', fstype: 'ext4', 'maj:min': '259:8' };
  Object.assign(inventory, {
    dockerRoot: '/var/lib/docker',
    canonicalDockerRoot: '/var/lib/docker',
    srvMount: mount,
    dockerMount: mount,
    stagingMount: mount,
    freeBytes: 34 * 1024 ** 3,
    containers: [],
    volumes: [],
    networks: ['bridge', 'host', 'none'],
  });
  assert.equal(validateHomeHostInventory(inventory, 'vm-lab').deploymentAuthorized, false);
  assert.throws(() => validateHomeHostInventory(inventory));
  assert.throws(() => validateHomeHostInventory(inventory, 'unknown'));
  for (const change of [
    { freeBytes: 29 * 1024 ** 3 },
    { ports: [443] },
    { existingCidrs: ['172.30.240.0/24'] },
    { containers: ['unrelated'] },
    { volumes: ['unrelated'] },
    { networks: ['bridge', 'host', 'none', 'other'] },
    { dockerMount: { ...mount, source: '/dev/other' } },
  ])
    assert.throws(() => validateHomeHostInventory({ ...inventory, ...change }, 'vm-lab'));
});

function vpsInventory() {
  const { inventory } = fixture();
  const mount = { target: '/', source: '/dev/test', fstype: 'ext4', 'maj:min': '8:1' };
  return {
    ...inventory,
    dockerRoot: '/var/lib/docker',
    canonicalDockerRoot: '/var/lib/docker',
    srvMount: mount,
    dockerMount: mount,
    stagingMount: mount,
    freeBytes: 40 * 1024 ** 3,
    ports: [22],
    containers: [],
    volumes: [],
    networks: ['bridge', 'host', 'none'],
    host: {
      platform: 'linux',
      architecture: 'x64',
      osId: 'ubuntu',
      osVersion: '24.04',
      cpus: 4,
      memoryBytes: 8 * 1024 ** 3,
    },
  };
}

test('dedicated VPS inventory accepts boundary capacity but never authorizes installation', () => {
  assert.deepEqual(validateHomeHostInventory(vpsInventory(), 'vps'), {
    project: 'ovranto-staging-home',
    firstInstallInventory: 'PASS',
    deploymentAuthorized: false,
  });
  assert.throws(() => validateHomeHostInventory(vpsInventory(), 'home'));
});

test('VPS refuses unsuitable platform, insufficient resources and nonempty or conflicting host', () => {
  for (const change of [
    { platform: 'darwin' },
    { architecture: 'arm64' },
    { osId: 'debian' },
    { osVersion: '26.04' },
    { cpus: 3 },
    { cpus: NaN },
    { memoryBytes: 8 * 1024 ** 3 - 1 },
  ]) {
    const i = vpsInventory();
    assert.throws(() => validateHomeHostInventory({ ...i, host: { ...i.host, ...change } }, 'vps'));
  }
  for (const change of [
    { host: undefined },
    { freeBytes: 40 * 1024 ** 3 - 1 },
    { containers: ['unrelated'] },
    { volumes: ['unrelated'] },
    { networks: ['bridge', 'host', 'none', 'other'] },
    { existingCidrs: ['172.30.240.0/24'] },
    { ports: [22, 443] },
    { ports: [22, 5432] },
    { ports: [22, 6379] },
    { ports: [22, 465] },
    { ports: [22, 8025] },
    { ports: [22, 20241] },
  ]) {
    assert.throws(() => validateHomeHostInventory({ ...vpsInventory(), ...change }, 'vps'));
  }
});

test('VPS collector uses the dedicated data root and reads platform only for explicit VPS inventory', () => {
  const f = fixture();
  const expected = vpsInventory().host;
  let reads = 0;
  const platform = () => {
    reads++;
    return expected;
  };
  const run = (command, args) =>
    command === 'docker' && args[2] === 'info' ? '/var/lib/docker' : f.run(command, args);
  const observed = collectHomeHostInventory(run, f.filesystem, 'vps', platform);
  assert.deepEqual(observed.host, expected);
  assert.equal(observed.dockerRoot, '/var/lib/docker');
  assert.equal(reads, 1);
  collectHomeHostInventory(f.run, f.filesystem, 'home', platform);
  assert.equal(reads, 1);
});
