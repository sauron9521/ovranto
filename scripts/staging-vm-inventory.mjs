// Read-only INF09c observations. Never used as deployment authorization.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statfsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessBoundedVmStorage } from './staging-vm-storage.mjs';

const domain = 'ovranto-staging';
const root = '/var/lib/docker';
const binaries = {
  virsh: '/usr/bin/virsh',
  findmnt: '/usr/bin/findmnt',
  lsblk: '/usr/bin/lsblk',
  docker: '/usr/bin/docker',
  systemctl: '/usr/bin/systemctl',
  'systemd-detect-virt': '/usr/bin/systemd-detect-virt',
};
function execute(command, args) {
  assert.ok(Object.hasOwn(binaries, command));
  return execFileSync(binaries[command], args, {
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const defaultFs = {
  read: readFileSync,
  realpath: realpathSync,
  statfs: statfsSync,
  stat: statSync,
};
function uuid(value) {
  assert.match(value, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  return value;
}
function positive(value) {
  assert.ok(Number.isSafeInteger(value) && value > 0);
  return value;
}
function exact(object, keys) {
  assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
}
function mount(run, path) {
  const result = JSON.parse(
    run('findmnt', ['--json', '--target', path, '--output', 'TARGET,SOURCE,FSTYPE,MAJ:MIN']),
  );
  assert.equal(result.filesystems.length, 1);
  const m = result.filesystems[0];
  assert.match(m['maj:min'], /^\d+:\d+$/);
  assert.equal(m.fstype, 'ext4');
  return m;
}
function space(fs, path) {
  const { blocks, bsize, bavail } = fs.statfs(path);
  return { capacity: positive(blocks * bsize), free: positive(bavail * bsize) };
}
function diskMapping(value, expected) {
  const lines = value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  assert.match(lines.shift(), /^Type\s+Device\s+Target\s+Source$/);
  assert.match(lines.shift(), /^-+$/);
  const rows = lines.map((line) => line.split(/\s+/));
  const disks = rows.filter((row) => row[1] === 'disk');
  assert.deepEqual(disks, [['file', 'disk', 'vda', expected]]);
  assert.ok(
    rows.every(
      (row) => row[1] === 'disk' || (row.length === 4 && row[1] === 'cdrom' && row[3] === '-'),
    ),
  );
}
function diskInfo(value) {
  const result = {};
  for (const line of value.split('\n')) {
    const match = /^(Capacity|Allocation|Physical):\s+(\d+)$/.exec(line.trim());
    assert.ok(match && !Object.hasOwn(result, match[1]));
    result[match[1]] = positive(Number(match[2]));
  }
  exact(result, ['Capacity', 'Allocation', 'Physical']);
  return result;
}
export function collectVmHost(
  expectedUuid,
  diskPath,
  run = execute,
  fs = defaultFs,
  now = Date.now(),
) {
  uuid(expectedUuid);
  assert.match(diskPath, /^\/srv\/ovranto-vm\/[A-Za-z0-9_-]+\.qcow2$/);
  assert.equal(fs.realpath(diskPath), diskPath);
  const virsh = (...args) => run('virsh', ['--readonly', '--connect', 'qemu:///system', ...args]);
  const checkIdentity = () => {
    assert.equal(virsh('domuuid', domain), expectedUuid);
    assert.equal(virsh('domstate', domain), 'running');
    diskMapping(virsh('domblklist', domain, '--details'), diskPath);
    assert.equal(virsh('snapshot-list', domain, '--name'), '');
  };
  checkIdentity();
  const disk = diskInfo(virsh('domblkinfo', domain, 'vda'));
  const file = fs.stat(diskPath);
  assert.ok(file.isFile() && file.nlink === 1);
  const m = mount(run, diskPath);
  assert.equal(m.target, '/srv');
  assert.deepEqual(mount(run, dirname(diskPath)), m);
  const diskAllocatedBytes = Math.min(disk.Allocation, positive(file.blocks * 512), disk.Capacity);
  const { free: hostFreeBytes } = space(fs, '/srv');
  checkIdentity();
  return {
    kind: 'host',
    uuid: expectedUuid,
    observedAt: new Date(now).toISOString(),
    diskCapacityBytes: disk.Capacity,
    diskAllocatedBytes,
    hostFreeBytes,
  };
}
export function collectVmGuestStorage(
  expectedUuid,
  run = execute,
  fs = defaultFs,
  now = Date.now(),
) {
  uuid(expectedUuid);
  assert.equal(
    uuid(fs.read('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase()),
    expectedUuid,
  );
  assert.equal(run('systemd-detect-virt', []), 'kvm');
  assert.equal(run('systemctl', ['is-active', 'docker.service']), 'active');
  assert.equal(run('systemctl', ['is-enabled', 'docker.service']), 'enabled');
  const docker = (...args) => run('docker', ['--host', 'unix:///var/run/docker.sock', ...args]);
  assert.equal(docker('info', '--format', '{{.DockerRootDir}}'), root);
  assert.equal(fs.realpath(root), root);
  assert.equal(fs.realpath('/srv'), '/srv');
  const m = mount(run, '/');
  assert.equal(m.target, '/');
  assert.deepEqual(mount(run, root), m);
  assert.equal(fs.realpath('/var/lib/containerd'), '/var/lib/containerd');
  assert.deepEqual(mount(run, '/var/lib/containerd'), m);
  assert.deepEqual(mount(run, '/srv'), m);
  assert.match(m.source, /^\/dev\/[A-Za-z0-9_/-]+$/);
  const { blockdevices } = JSON.parse(
    run('lsblk', ['--json', '--inverse', '--paths', '--output', 'NAME,TYPE', '--', m.source]),
  );
  // Exactly one root-device ancestry chain ending at the intended disk.
  let chain = blockdevices;
  for (let depth = 0; depth < 8; depth++) {
    assert.ok(Array.isArray(chain) && chain.length === 1);
    const node = chain[0];
    if (node.type === 'disk') {
      assert.equal(node.name, '/dev/vda');
      assert.ok(!node.children?.length);
      chain = null;
      break;
    }
    assert.ok(['part', 'lvm'].includes(node.type));
    chain = node.children;
  }
  assert.equal(chain, null);
  const { capacity: guestCapacityBytes, free: guestFreeBytes } = space(fs, '/');
  return {
    kind: 'guest',
    uuid: expectedUuid,
    observedAt: new Date(now).toISOString(),
    virtualization: 'kvm',
    guestFilesystem: 'ext4',
    guestFreeBytes,
    guestCapacityBytes,
  };
}
export function collectVmGuest(expectedUuid, run = execute, fs = defaultFs, now = Date.now()) {
  const result = collectVmGuestStorage(expectedUuid, run, fs, now);
  const docker = (...args) => run('docker', ['--host', 'unix:///var/run/docker.sock', ...args]);
  assert.equal(docker('ps', '--all', '--quiet'), '');
  assert.equal(docker('volume', 'ls', '--quiet'), '');
  return result;
}
export function assessVmPair(host, guest, expectedUuid, now = Date.now()) {
  uuid(expectedUuid);
  exact(host, [
    'kind',
    'uuid',
    'observedAt',
    'diskCapacityBytes',
    'diskAllocatedBytes',
    'hostFreeBytes',
  ]);
  exact(guest, [
    'kind',
    'uuid',
    'observedAt',
    'virtualization',
    'guestFilesystem',
    'guestFreeBytes',
    'guestCapacityBytes',
  ]);
  assert.equal(host.kind, 'host');
  assert.equal(guest.kind, 'guest');
  for (const observation of [host, guest]) {
    assert.equal(observation.uuid, expectedUuid);
    const at = Date.parse(observation.observedAt);
    assert.ok(Number.isFinite(at) && new Date(at).toISOString() === observation.observedAt);
    assert.ok(at <= now && now - at <= 300_000, 'Stale or future observation');
  }
  return assessBoundedVmStorage({
    environment: 'local-lab',
    syntheticOnly: true,
    virtualization: guest.virtualization,
    guestFilesystem: guest.guestFilesystem,
    guestCapacityBytes: guest.guestCapacityBytes,
    guestFreeBytes: guest.guestFreeBytes,
    diskCapacityBytes: host.diskCapacityBytes,
    diskAllocatedBytes: host.diskAllocatedBytes,
    hostFreeBytes: host.hostFreeBytes,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, expectedUuid, ...args] = process.argv.slice(2);
    let result;
    if (action === 'host' && args.length === 1) result = collectVmHost(expectedUuid, args[0]);
    else if (action === 'guest' && args.length === 0) result = collectVmGuest(expectedUuid);
    else if (action === 'assess-local-lab' && args.length === 2) {
      const [host, guest] = args.map((path) => JSON.parse(readFileSync(path, 'utf8')));
      result = assessVmPair(host, guest, expectedUuid);
    } else assert.fail('Unsupported read-only operation');
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    process.stderr.write('INF09c VM observation rejected; no installation authorized.\n');
    process.exitCode = 1;
  }
}
