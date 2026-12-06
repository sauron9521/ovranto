import assert from 'node:assert/strict';
import { test } from 'vitest';
import { collectVmHost, collectVmGuest, assessVmPair } from './staging-vm-inventory.mjs';

const id = 'bd6eebde-7d6c-46a7-a51c-7762ef47b0fd';
const path = '/srv/ovranto-vm/ovranto-staging.qcow2';
const now = Date.parse('2026-12-06T10:00:00.000Z');
const GiB = 1024 ** 3;
function fixture() {
  const hostMount = { target: '/srv', source: '/dev/test', fstype: 'ext4', 'maj:min': '8:1' };
  const guestMount = {
    target: '/',
    source: '/dev/mapper/ubuntu-lv',
    fstype: 'ext4',
    'maj:min': '252:0',
  };
  const calls = [];
  const fs = {
    realpath: (p) => p,
    read: () => id,
    stat: () => ({ isFile: () => true, nlink: 1, blocks: (8 * GiB) / 512 }),
    statfs: (p) => ({
      blocks: ((p === '/' ? 47 : 98) * GiB) / 4096,
      bsize: 4096,
      bavail: ((p === '/' ? 34 : 60) * GiB) / 4096,
    }),
  };
  const run = (command, args) => {
    calls.push([command, args]);
    if (command === 'virsh') {
      assert.deepEqual(args.slice(0, 3), ['--readonly', '--connect', 'qemu:///system']);
      switch (args[3]) {
        case 'domuuid':
          return id;
        case 'domstate':
          return 'running';
        case 'domblklist':
          return (
            'Type Device Target Source\n------------------\nfile disk vda ' +
            path +
            '\nfile cdrom sda -'
          );
        case 'snapshot-list':
          return '';
        case 'domblkinfo':
          return 'Capacity: ' + 50 * GiB + '\nAllocation: ' + 8 * GiB + '\nPhysical: ' + 50 * GiB;
      }
    }
    if (command === 'findmnt')
      return JSON.stringify({
        filesystems: [args[2].startsWith('/srv/ovranto-vm') ? hostMount : guestMount],
      });
    if (command === 'systemd-detect-virt') return 'kvm';
    if (command === 'systemctl') return args[0] === 'is-active' ? 'active' : 'enabled';
    if (command === 'docker') {
      assert.deepEqual(args.slice(0, 2), ['--host', 'unix:///var/run/docker.sock']);
      return args[2] === 'info' ? '/var/lib/docker' : '';
    }
    if (command === 'lsblk')
      return JSON.stringify({
        blockdevices: [
          {
            name: '/dev/dm-0',
            type: 'lvm',
            children: [
              { name: '/dev/vda3', type: 'part', children: [{ name: '/dev/vda', type: 'disk' }] },
            ],
          },
        ],
      });
    assert.fail('Unexpected command');
  };
  return { fs, run, calls };
}
test('collects paired read-only observations and calculates bounded capacity without approval', () => {
  const f = fixture();
  const host = collectVmHost(id, path, f.run, f.fs, now);
  const guest = collectVmGuest(id, f.run, f.fs, now);
  const result = assessVmPair(host, guest, id, now);
  assert.equal(result.assessment, 'CAPACITY_CANDIDATE');
  assert.equal(result.hostHeadroomBytes, 18 * GiB);
  assert.equal(result.deploymentAuthorized, false);
  assert.equal(result.installationAuthorized, false);
});
test('host rejects wrong identity, snapshots, additional disks, symlinks and inconsistent storage', () => {
  const f = fixture();
  for (const [action, replacement] of [
    ['domuuid', '00000000-0000-0000-0000-000000000000'],
    ['domstate', 'shut off'],
    ['snapshot-list', 'snapshot'],
    [
      'domblklist',
      'Type Device Target Source\n---\nfile disk vda ' + path + '\nfile disk vdb /other',
    ],
    ['domblkinfo', 'Capacity: 0\nAllocation: 1\nPhysical: 2'],
  ])
    assert.throws(() =>
      collectVmHost(
        id,
        path,
        (command, args) =>
          command === 'virsh' && args[3] === action ? replacement : f.run(command, args),
        f.fs,
        now,
      ),
    );
  assert.throws(() => collectVmHost(id, path, f.run, { ...f.fs, realpath: () => '/other' }, now));
  assert.throws(() => collectVmHost(id, '/other.qcow2', f.run, f.fs, now));
});
test('guest rejects other VM, non-KVM, existing resources, wrong Docker root or disk ancestry', () => {
  const f = fixture();
  assert.throws(() =>
    collectVmGuest(id, f.run, { ...f.fs, read: () => '00000000-0000-0000-0000-000000000000' }, now),
  );
  for (const [command, predicate, replacement] of [
    ['systemd-detect-virt', () => true, 'none'],
    ['docker', (args) => args[2] === 'info', '/srv/docker'],
    ['docker', (args) => args[2] === 'ps', 'container'],
    ['docker', (args) => args[2] === 'volume', 'volume'],
    ['lsblk', () => true, '{"blockdevices":[{"name":"/dev/vdb","type":"disk"}]}'],
  ])
    assert.throws(() =>
      collectVmGuest(
        id,
        (cmd, args) => (cmd === command && predicate(args) ? replacement : f.run(cmd, args)),
        f.fs,
        now,
      ),
    );
});
test('pair rejects stale, future, mismatched and underprovisioned observations', () => {
  const f = fixture();
  const host = collectVmHost(id, path, f.run, f.fs, now);
  const guest = collectVmGuest(id, f.run, f.fs, now);
  for (const change of [
    { uuid: '00000000-0000-0000-0000-000000000000' },
    { observedAt: new Date(now - 300_001).toISOString() },
    { observedAt: new Date(now + 1).toISOString() },
    { guestFreeBytes: 29 * GiB },
    { authorization: true },
  ])
    assert.throws(() => assessVmPair(host, { ...guest, ...change }, id, now));
  assert.throws(() => assessVmPair({ ...host, hostFreeBytes: 50 * GiB }, guest, id, now));
});
