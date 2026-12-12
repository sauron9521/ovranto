// HST05a: read-only first-install host inventory. Never starts or changes services.
import assert from 'node:assert/strict';
import { assertHomeSubnetAvailable, collectExistingCidrs } from './staging-home-addresses.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statfsSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = 'ovranto-staging-home';
const reserved = new Set([80, 443, 3000, 3001, 3002, 3003, 3004]);
const gib = 1024 ** 3;
const dockerRoot = '/srv/docker';
const vmDockerRoot = '/var/lib/docker';
const hostProfiles = ['home', 'vm-lab', 'vps'];
const vpsReserved = new Set([465, 5432, 6379, 8025, 20241]);
const vpsMinimum = Object.freeze({ cpus: 4, memoryBytes: 8 * gib, freeBytes: 40 * gib });

function readVpsPlatform() {
  const release = readFileSync('/etc/os-release', 'utf8');
  const field = (key) => {
    const matches = release.split('\n').filter((line) => line.startsWith(key + '='));
    assert.equal(matches.length, 1);
    return matches[0].slice(key.length + 1).replace(/^"([^"]*)"$/, '$1');
  };
  return {
    platform: process.platform,
    architecture: process.arch,
    osId: field('ID'),
    osVersion: field('VERSION_ID'),
    cpus: availableParallelism(),
    memoryBytes: totalmem(),
  };
}

function validateVpsPlatform(host) {
  assert.equal(host.platform, 'linux');
  assert.equal(host.architecture, 'x64');
  assert.equal(host.osId, 'ubuntu');
  assert.equal(host.osVersion, '24.04');
  assert.ok(Number.isSafeInteger(host.cpus) && host.cpus >= vpsMinimum.cpus);
  assert.ok(Number.isSafeInteger(host.memoryBytes) && host.memoryBytes >= vpsMinimum.memoryBytes);
}
const cleanEnv = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };

function execute(command, args) {
  const binaries = {
    docker: '/usr/bin/docker',
    findmnt: '/usr/bin/findmnt',
    ss: '/usr/bin/ss',
    ip: '/usr/bin/ip',
    systemctl: '/usr/bin/systemctl',
  };
  assert.ok(Object.hasOwn(binaries, command));
  return execFileSync(binaries[command], args, {
    env: cleanEnv,
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function mountFor(path, run) {
  const data = JSON.parse(
    run('findmnt', ['--json', '--target', path, '--output', 'TARGET,SOURCE,FSTYPE,MAJ:MIN']),
  );
  assert.equal(data.filesystems.length, 1);
  return data.filesystems[0];
}

function lines(value) {
  assert.equal(typeof value, 'string');
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function listeningPorts(text) {
  return lines(text).map((line) => {
    // ss -H -lnt: State Recv-Q Send-Q Local Address:Port Peer Address:Port
    const fields = line.split(/\s+/);
    assert.ok(fields.length >= 5 && fields[0] === 'LISTEN');
    const match = /:(\d+)$/.exec(fields[3]);
    assert.ok(match);
    const port = Number(match[1]);
    assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
    return port;
  });
}

export function validateHomeHostInventory(inventory, profile = 'home') {
  assert.ok(hostProfiles.includes(profile));
  const lab = profile === 'vm-lab';
  const dedicated = profile !== 'home';
  const expectedRoot = dedicated ? vmDockerRoot : dockerRoot;
  const mountTarget = dedicated ? '/' : '/srv';
  assert.equal(inventory.dockerActive, 'active');
  assert.equal(inventory.dockerEnabled, 'enabled');
  assert.equal(inventory.dockerRoot, expectedRoot);
  assert.equal(inventory.canonicalDockerRoot, expectedRoot);
  assert.equal(inventory.srvMount.target, mountTarget);
  assert.equal(inventory.srvMount.fstype, 'ext4');
  assert.match(inventory.srvMount['maj:min'], /^\d+:\d+$/);
  for (const mount of [inventory.dockerMount, inventory.stagingMount]) {
    assert.equal(mount.target, mountTarget);
    assert.equal(mount.fstype, 'ext4');
    assert.equal(mount['maj:min'], inventory.srvMount['maj:min']);
    assert.equal(mount.source, inventory.srvMount.source);
  }
  assert.ok(
    Number.isSafeInteger(inventory.freeBytes) && inventory.freeBytes >= (lab ? 30 : 40) * gib,
  );
  assert.ok(
    Array.isArray(inventory.ports) &&
      inventory.ports.every((p) => Number.isInteger(p) && p > 0 && p <= 65535),
  );
  assert.ok(!inventory.ports.some((p) => reserved.has(p)));
  for (const resource of ['containers', 'volumes', 'networks']) {
    assert.ok(
      Array.isArray(inventory[resource]) &&
        inventory[resource].every((name) => typeof name === 'string' && name.length > 0),
    );
    assert.ok(
      !inventory[resource].some(
        (name) =>
          name === project || name.startsWith(project + '_') || name.startsWith(project + '-'),
      ),
    );
    assert.deepEqual(inventory.labeled[resource], []);
  }
  if (dedicated) {
    assert.deepEqual(inventory.containers, []);
    assert.deepEqual(inventory.volumes, []);
    assert.deepEqual([...inventory.networks].sort(), ['bridge', 'host', 'none']);
  }
  if (profile === 'vps') {
    validateVpsPlatform(inventory.host);
    assert.ok(inventory.freeBytes >= vpsMinimum.freeBytes);
    assert.ok(!inventory.ports.some((p) => vpsReserved.has(p)));
  }
  assertHomeSubnetAvailable(inventory.existingCidrs);
  return { project, firstInstallInventory: 'PASS', deploymentAuthorized: false };
}

export function collectHomeHostInventory(
  run = execute,
  filesystem = { realpath: realpathSync, statfs: statfsSync },
  profile = 'home',
  readPlatform = readVpsPlatform,
) {
  assert.ok(hostProfiles.includes(profile));
  // Always address the local Unix socket explicitly; no inherited context,
  // DOCKER_HOST, TLS configuration, Compose settings or registry credentials.
  const docker = (...args) => run('docker', ['--host', 'unix:///var/run/docker.sock', ...args]);
  const root = docker('info', '--format', '{{.DockerRootDir}}');
  assert.equal(root, profile === 'home' ? dockerRoot : vmDockerRoot);
  const canonical = filesystem.realpath(root);
  assert.equal(canonical, root);
  const staging = '/srv/ovranto/staging';
  assert.equal(filesystem.realpath(staging), staging);
  const fs = filesystem.statfs('/srv');
  const resources = {
    containers: ['ps', '--all', '--format', '{{.Names}}'],
    volumes: ['volume', 'ls', '--format', '{{.Name}}'],
    networks: ['network', 'ls', '--format', '{{.Name}}'],
  };
  const names = {};
  const labeled = {};
  for (const [kind, args] of Object.entries(resources)) {
    names[kind] = lines(docker(...args));
    labeled[kind] = lines(
      docker(...args, '--filter', 'label=com.docker.compose.project=' + project),
    );
  }
  const networkIds = lines(docker('network', 'ls', '--no-trunc', '--format', '{{.ID}}'));
  assert.ok(networkIds.every((id) => /^[a-f0-9]{64}$/.test(id)));
  const networkDetails = networkIds.length
    ? JSON.parse(docker('network', 'inspect', ...networkIds))
    : [];
  assert.equal(networkDetails.length, networkIds.length);
  assert.deepEqual(networkDetails.map((n) => n.Id).sort(), [...networkIds].sort());
  const existingCidrs = collectExistingCidrs(
    networkDetails,
    JSON.parse(run('ip', ['-j', '-4', 'route', 'show', 'table', 'all'])),
    JSON.parse(run('ip', ['-j', '-4', 'addr', 'show'])),
  );
  return {
    ...(profile === 'vps' ? { host: readPlatform() } : {}),
    existingCidrs,
    dockerActive: run('systemctl', ['is-active', 'docker.service']),
    dockerEnabled: run('systemctl', ['is-enabled', 'docker.service']),
    dockerRoot: root,
    canonicalDockerRoot: canonical,
    srvMount: mountFor('/srv', run),
    dockerMount: mountFor(root, run),
    stagingMount: mountFor(staging, run),
    freeBytes: fs.bavail * fs.bsize,
    ports: listeningPorts(run('ss', ['-H', '-lnt'])),
    ...names,
    labeled,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const profile = args.length === 2 && args[1] === 'vps' ? 'vps' : 'home';
    assert.deepEqual(args, profile === 'vps' ? ['first-install', 'vps'] : ['first-install']);
    // Read-only, but Docker access is root-equivalent. Run only from a
    // reviewed root-controlled installation if elevated privileges are needed.
    validateHomeHostInventory(collectHomeHostInventory(undefined, undefined, profile), profile);
    process.stdout.write(
      (profile === 'vps' ? 'VPS' : 'Home') +
        ' staging first-install host inventory PASS; no deployment authorized.\n',
    );
  } catch {
    process.stderr.write(
      'Home staging first-install host inventory rejected; no deployment authorized.\n',
    );
    process.exitCode = 1;
  }
}
