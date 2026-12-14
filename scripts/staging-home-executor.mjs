// HST07b.1: privileged command boundary; the separate manual CLI owns activation.
import assert from 'node:assert/strict';
import { assertLegacyVpsDatabaseMode } from './staging-vps-database-barrier.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync, readFileSync, readdirSync, constants } from 'node:fs';
import { mkdir, rmdir, open, rename, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { homeComposePrefix, appFiles, integrationFiles, project } from './staging-home-model.mjs';
import {
  validateInstallProfile,
  verifyVmLabCapacity,
  verifyVpsHostBinding,
  vpsReceiptName,
  labReceiptName,
  labHostObservationName,
} from './staging-vm-install-profile.mjs';
import { validateFullStackDigests } from './full-stack-digest-identity.mjs';
import { canonicalRepository } from './repository-identity.mjs';
import {
  recordLocalAcceptance,
  projectRuntime,
  readLocalAcceptance,
} from './staging-home-acceptance.mjs';
import { createHomeHealth, validateHomeProbeCommand } from './staging-home-health.mjs';
import { verifyHomeRecoveryReview } from './staging-home-recovery-gate.mjs';
import { createTrustedReleaseAdapter } from './staging-home-release-commands.mjs';
import { collectHomeHostInventory } from './staging-home-host.mjs';
import {
  createHomeIsolation,
  createTrustedIsolationCommands,
  dependencyCreate,
} from './staging-home-isolation.mjs';

export const hostPaths = Object.freeze({
  code: '/opt/ovranto/staging-home',
  private: '/etc/ovranto/staging-home',
  inputs: '/etc/ovranto/staging-home/inputs',
  dockerConfig: '/etc/ovranto/staging-home/docker-config',
  lock: '/etc/ovranto/staging-home/operation.lock',
});
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const dockerBin = '/usr/bin/docker';
const pinnedDependencies = [
  'postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32',
  'redis:8-alpine@sha256:7958cfbb9d152f87dadfbc89f1b0b15938f0b81ff8982feb327476f4911935c3',
  'axllent/mailpit@sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e',
];
const host = ['--host', 'unix:///var/run/docker.sock'];
const up = (...services) => [
  'up',
  '-d',
  '--no-build',
  '--pull',
  'never',
  '--wait',
  '--wait-timeout',
  '90',
  ...services,
];
const operations = [
  dependencyCreate,
  up('postgres', 'redis', 'mailpit'),
  ['run', '--rm', '--no-deps', '--pull', 'never', 'migrate'],
  up('api'),
  up('landing', 'web', 'trainer', 'admin'),
];
const same = isDeepStrictEqual;
const exact = (o, keys) =>
  assert.ok(same(Object.keys(o).sort(), [...keys].sort()), 'Unexpected fields');

// Root ownership is checked at every ancestor, not just the leaf. Symlinked
// paths, nonregular files and group/world-writable paths are rejected.
export function verifyOwnedPath(
  path,
  kind,
  { uid = 0, inspect = lstatSync, canonical = realpathSync } = {},
) {
  assert.ok(isAbsolute(path) && resolve(path) === path && canonical(path) === path);
  let current = path;
  while (true) {
    const info = inspect(current);
    assert.ok(!info.isSymbolicLink() && info.uid === uid && !(info.mode & 0o022));
    if (current !== path || kind === 'directory') assert.ok(info.isDirectory());
    else {
      assert.ok(info.isFile() && info.nlink === 1);
      if (kind === 'executable') assert.ok((info.mode & 0o100) !== 0);
    }
    if (current === '/') break;
    current = dirname(current);
  }
}

export function verifyTrustedHomePaths() {
  assert.equal(process.getuid?.(), 0);
  assert.equal(root, hostPaths.code);
  for (const path of [
    hostPaths.code,
    hostPaths.private,
    hostPaths.inputs,
    hostPaths.dockerConfig,
  ]) {
    verifyOwnedPath(path, 'directory');
  }
  for (const path of [hostPaths.private, hostPaths.inputs, hostPaths.dockerConfig]) {
    assert.equal(lstatSync(path).mode & 0o7777, 0o700);
  }
  // The installed code tree is separately reviewed before any Node import.
  // These runtime checks do not replace verification of that installation.
  for (const path of [
    process.execPath,
    dockerBin,
    '/usr/libexec/docker/cli-plugins/docker-compose',
  ]) {
    verifyOwnedPath(path, 'executable');
  }
  for (const file of [...integrationFiles, 'compose.staging.home.yaml']) {
    verifyOwnedPath(join(root, 'infra/docker', file), 'file');
  }
  // Do not permit per-user plugins or credential helper settings in the
  // render/mutation adapter. Public dependency pulls need no credentials.
  // Signed application verification will use a distinct reviewed adapter.
  verifyOwnedPath(join(hostPaths.dockerConfig, 'config.json'), 'file');
  const cfg = lstatSync(join(hostPaths.dockerConfig, 'config.json'));
  assert.ok(cfg.isFile() && cfg.uid === 0 && cfg.nlink === 1 && (cfg.mode & 0o7777) === 0o600);
  assert.equal(cfg.size, 3); // exact empty JSON object with newline, checked below
}

export function verifyInstallRequest(request, profile = 'home') {
  validateInstallProfile(request, profile);
}

export function validateApproval(approval, request, now = Date.now(), profile = 'home') {
  verifyInstallRequest(request, profile);
  exact(approval, ['schemaVersion', 'project', 'request', 'issuedAt', 'expiresAt']);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, project);
  assert.ok(same(approval.request, request), 'Approval does not bind this exact request');
  const issued = Date.parse(approval.issuedAt);
  const expires = Date.parse(approval.expiresAt);
  assert.ok(Number.isFinite(issued) && Number.isFinite(expires));
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= 86_400_000);
}

// Exclusive mkdir on the local filesystem. A crash leaves the lock in place,
// deliberately requiring independent manual inspection before recovery.
export async function withExclusiveHomeLock(path, callback) {
  await mkdir(path, { mode: 0o700 });
  try {
    return await callback();
  } finally {
    await rmdir(path);
  }
}

async function readApproval(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    assert.ok(
      info.isFile() &&
        info.uid === 0 &&
        info.nlink === 1 &&
        (info.mode & 0o7777) === 0o600 &&
        info.size > 0 &&
        info.size <= 16_384,
    );
    const bytes = Buffer.alloc(16_385);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    assert.equal(bytesRead, info.size);
    return JSON.parse(bytes.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await file.close();
  }
}

// Refuse even a dangling symlink at either path. This local boundary does
// not prove remote Cloudflare configuration; the operator must close it.
export function assertFirstInstallClosed(inspect = lstatSync) {
  for (const path of [
    '/run/ovranto-staging-home-edge',
    join(hostPaths.private, 'local-acceptance.json'),
    join(hostPaths.private, labReceiptName),
    join(hostPaths.private, vpsReceiptName),
  ]) {
    try {
      inspect(path);
      throw new Error('Existing ingress or accepted runtime requires review');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export async function readHomeInstallRequest(profile = 'home') {
  verifyTrustedHomePaths();
  assertFirstInstallClosed();
  const path = join(hostPaths.private, 'install-approved.json');
  verifyOwnedPath(path, 'file');
  const approval = await readApproval(path);
  validateApproval(approval, approval.request, Date.now(), profile);
  return approval.request;
}

// Claim only under the exclusive lock. Keep the consumed approval as audit
// evidence. An interrupted installation never silently retries a spent approval.
async function claimHomeApproval(request, profile) {
  verifyTrustedHomePaths();
  assertFirstInstallClosed();
  const lock = await lstat(hostPaths.lock);
  assert.ok(lock.isDirectory() && lock.uid === 0 && (lock.mode & 0o7777) === 0o700);
  const source = join(hostPaths.private, 'install-approved.json');
  const consumed = join(hostPaths.private, 'install-consumed.json');
  // Refuse an existing consumption record; an operator must review/archive it.
  try {
    await lstat(consumed);
    throw new Error('Previous install approval already consumed');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  verifyOwnedPath(source, 'file');
  const approval = await readApproval(source);
  validateApproval(approval, request, Date.now(), profile);
  await rename(source, consumed);
  return approval;
}

// Command shape enforcement is independent of root access. Reject all other
// project names, profiles, alternate Compose files, extra flags and commands.
export function validateHomeCommand(args, mode, directory = hostPaths.inputs) {
  assert.ok(Array.isArray(args) && args.every((arg) => typeof arg === 'string'));
  if (mode === 'render') {
    const variants = [
      homeComposePrefix(directory, appFiles, ['staging-candidate', 'ops']),
      homeComposePrefix(directory, ['compose.staging.stateful.yaml'], ['stateful-candidate']),
      homeComposePrefix(directory, ['compose.staging.mail.yaml'], ['mail-candidate']),
      homeComposePrefix(directory, integrationFiles, [
        'staging-candidate',
        'ops',
        'stateful-candidate',
        'mail-candidate',
      ]),
      homeComposePrefix(directory),
    ];
    assert.ok(
      variants.some((prefix) => same(args, [...prefix, 'config', '--format', 'json'])),
      'Unapproved render command',
    );
  } else if (mode === 'probe') {
    validateHomeProbeCommand(args, homeComposePrefix(directory));
  } else {
    assert.equal(mode, 'install');
    const pull = pinnedDependencies.some((ref) =>
      same(args, [...host, 'pull', '--platform', 'linux/amd64', ref]),
    );
    const compose = operations.some((operation) =>
      same(args, [...homeComposePrefix(directory), ...operation]),
    );
    assert.ok(pull || compose, 'Unapproved install command');
  }
}

// Whitelist interpolation variables; never inherit Docker context, PATH,
// shell startup hooks, proxies, credentials or user plugin directories.
export function homeCommandEnvironment(
  environment,
  directory = hostPaths.inputs,
  config = hostPaths.dockerConfig,
) {
  const keys = [
    'PATH',
    'HOME',
    'LANG',
    'LC_ALL',
    'STAGING_BOOTSTRAP_PASSWORD',
    'STAGING_DB_PASSWORD',
    'STAGING_REDIS_PASSWORD',
    'STAGING_REDIS_ACL_FILE',
    'STAGING_MAIL_DIR',
    ...['RUNTIME', 'MIGRATE', 'LANDING', 'WEB', 'TRAINER', 'ADMIN'].map(
      (key) => 'STAGING_' + key + '_IMAGE',
    ),
  ];
  exact(environment, keys);
  assert.ok(environment.HOME === directory && environment.STAGING_MAIL_DIR === directory);
  assert.equal(environment.STAGING_REDIS_ACL_FILE, join(directory, 'users.acl'));
  for (const key of [
    'STAGING_BOOTSTRAP_PASSWORD',
    'STAGING_DB_PASSWORD',
    'STAGING_REDIS_PASSWORD',
  ]) {
    assert.ok(typeof environment[key] === 'string' && /^[a-f0-9]{64}$/.test(environment[key]));
  }
  validateFullStackDigests(
    Object.fromEntries(
      keys
        .filter((key) => key.endsWith('_IMAGE'))
        .map((key) => [key.slice(8, -6).toLowerCase(), environment[key]]),
    ),
    canonicalRepository,
  );
  return {
    ...environment,
    HOME: hostPaths.private,
    PATH: '/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    DOCKER_CONFIG: config,
  };
}

// Only fixed local identity files are observed. Raw machine identity never
// leaves this function; a boot change invalidates the one-shot approval.
export function observeVpsIdentity(read = readFileSync) {
  const machine = read('/etc/machine-id', 'utf8').trim();
  const bootId = read('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  assert.match(machine, /^[a-f0-9]{32}$/);
  assert.notEqual(machine, '0'.repeat(32));
  assert.match(bootId, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
  return { machineIdSha256: createHash('sha256').update(machine).digest('hex'), bootId };
}

export function createTrustedHomeCommands(profile = 'home') {
  assert.ok(['home', 'vm-lab', 'vps'].includes(profile));
  verifyTrustedHomePaths();
  let locked = false;
  let approved = false;
  let approvedRequest;
  let consumedApproval;
  let isolation;
  let health;
  let recoveryReviewed = false;
  let isolationCommands;
  let acceptedImages;
  const verifyLab = (request) => {
    if (profile !== 'vm-lab') return;
    for (const binary of [
      '/usr/bin/findmnt',
      '/usr/bin/lsblk',
      '/usr/bin/systemctl',
      '/usr/bin/systemd-detect-virt',
    ]) {
      verifyOwnedPath(binary, 'executable');
    }
    for (const directory of [
      '/srv',
      '/srv/ovranto/staging',
      '/var/lib/docker',
      '/var/lib/containerd',
    ]) {
      verifyOwnedPath(directory, 'directory');
    }
    const observation = readLocalAcceptance(
      join(hostPaths.private, labHostObservationName),
      verifyOwnedPath,
    );
    verifyVmLabCapacity(request.lab, observation);
  };
  const observeLocalVps = () => {
    assert.ok(profile === 'vps' && locked);
    verifyTrustedHomePaths();
    assertLegacyVpsDatabaseMode();
    verifyOwnedPath('/etc/machine-id', 'file');
    assertFirstInstallClosed();
    return observeVpsIdentity();
  };
  const verifyVps = (request) => {
    if (profile !== 'vps') return;
    verifyVpsHostBinding(request.vps, observeLocalVps());
  };
  const guard = () => {
    assert.ok(locked && approved, 'Active lock and consumed approval required');
    verifyTrustedHomePaths();
    assertFirstInstallClosed();
    verifyLab(approvedRequest);
    if (profile === 'vps') {
      validateApproval(consumedApproval, approvedRequest, Date.now(), profile);
      verifyVps(approvedRequest);
    }
  };
  function run(args, environment, mode) {
    try {
      guard();
      validateHomeCommand(args, mode);
      // No user-configured Docker plugins or credential helpers.
      const configPath = join(hostPaths.dockerConfig, 'config.json');
      assert.equal(readFileSync(configPath, 'utf8'), '{}\n');
      assert.deepEqual(readdirSync(hostPaths.dockerConfig), ['config.json']);
      const output = execFileSync(dockerBin, args, {
        cwd: hostPaths.code,
        env: homeCommandEnvironment(environment),
        encoding: 'utf8',
        timeout: mode === 'render' ? 30_000 : 300_000,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return mode === 'render' ? output : undefined;
    } catch {
      // execFile errors can contain private Compose output. Never propagate it.
      throw new Error('Trusted home Docker command rejected or failed');
    }
  }
  return {
    render: (args, environment) => run(args, environment, 'render'),
    docker: (args, environment) => run(args, environment, 'install'),
    withLock: async (callback) => {
      verifyTrustedHomePaths();
      assert.equal(locked, false);
      return withExclusiveHomeLock(hostPaths.lock, async () => {
        locked = true;
        try {
          return await callback();
        } finally {
          approved = false;
          approvedRequest = undefined;
          consumedApproval = undefined;
          isolation = undefined;
          health = undefined;
          recoveryReviewed = false;
          isolationCommands = undefined;
          acceptedImages = undefined;
          locked = false;
        }
      });
    },
    verifyTrustedPaths: (directory) => {
      assert.equal(directory, hostPaths.inputs);
      guard();
    },
    closeIngress: () => guard(),
    inventory: () => {
      guard();
      for (const binary of ['/usr/bin/findmnt', '/usr/bin/ss', '/usr/bin/ip', '/usr/bin/systemctl'])
        verifyOwnedPath(binary, 'executable');
      return collectHomeHostInventory(undefined, undefined, profile);
    },
    prepareIsolation: (prefix, model, environment) => {
      guard();
      assert.ok(recoveryReviewed, 'Missing recovery review');
      assert.equal(isolation, undefined);
      isolationCommands = createTrustedIsolationCommands({
        guard,
        verifyPath: verifyOwnedPath,
        paths: hostPaths,
      });
      acceptedImages = Object.fromEntries(
        Object.entries({
          runtime: 'api',
          migrate: 'migrate',
          landing: 'landing',
          web: 'web',
          trainer: 'trainer',
          admin: 'admin',
        }).map(([key, service]) => [key, model.services[service].image]),
      );
      isolation = createHomeIsolation({
        ...isolationCommands,
        createDependencies: () => run([...prefix, ...dependencyCreate], environment, 'install'),
      });
      health = createHomeHealth({
        guard: async () => {
          guard();
          await isolation.check();
        },
        execute: (args, env) => run(args, env, 'probe'),
        prefix,
        environment,
      });
      return isolation.prepare(model);
    },
    assertIsolation: () => {
      guard();
      assert.ok(isolation, 'Missing prepared isolation');
      return isolation.check();
    },
    verifyRecovery: (request) => {
      guard();
      assert.ok(same(approvedRequest.release, request));
      const result = verifyHomeRecoveryReview(request, {
        guard,
        verifyPath: verifyOwnedPath,
        privateDirectory: hostPaths.private,
      });
      recoveryReviewed = true;
      return result;
    },
    probeApi: () => {
      guard();
      assert.ok(health);
      return health.probeApi();
    },
    probeWeb: () => {
      guard();
      assert.ok(health);
      return health.probeWeb();
    },
    observeVpsIdentity: observeLocalVps,
    verifyVpsInputs: async (directory) => {
      assert.ok(profile === 'vps' && locked);
      assert.equal(directory, hostPaths.inputs);
      verifyTrustedHomePaths();
      const { checkVpsStorageInputs } = await import('./staging-vps-storage.mjs');
      await checkVpsStorageInputs();
    },
    recordAcceptance: (summary) => {
      assert.notEqual(profile, 'vps');
      return record(summary);
    },
    recordVpsAcceptance: (candidate) => {
      guard();
      assert.equal(profile, 'vps');
      exact(candidate, [
        'profile',
        'binding',
        'summary',
        'homeLifecycleAuthorized',
        'ingressAuthorized',
      ]);
      assert.equal(candidate.profile, 'vps');
      assert.ok(same(candidate.binding, approvedRequest.vps));
      assert.equal(candidate.homeLifecycleAuthorized, false);
      assert.equal(candidate.ingressAuthorized, false);
      return record(candidate.summary);
    },
    verifyRelease: (request) =>
      createTrustedReleaseAdapter(request, {
        guard: () => {
          assert.ok(locked && approved && same(approvedRequest.release, request));
          guard();
        },
        verifyPath: verifyOwnedPath,
        privateDirectory: hostPaths.private,
        codeDirectory: hostPaths.code,
      }),
    verifyOwnerApproval: async (request) => {
      assert.ok(locked && !approved);
      verifyInstallRequest(request, profile);
      verifyLab(request);
      verifyVps(request);
      consumedApproval = await claimHomeApproval(request, profile);
      approvedRequest = structuredClone(request);
      approved = true;
    },
  };

  function record(summary) {
    guard();
    assert.ok(health && isolation && isolationCommands && recoveryReviewed);
    return recordLocalAcceptance(summary, approvedRequest.release, {
      guard,
      verifyPath: verifyOwnedPath,
      health,
      isolation,
      inspect: () =>
        projectRuntime(
          isolationCommands.network(),
          isolationCommands.containers(),
          isolationCommands.volumes(),
        ),
      readRules: isolationCommands.readRules,
      caddyUid: isolationCommands.caddyUid,
      expectedImages: acceptedImages,
      lab: profile === 'vm-lab' ? approvedRequest.lab : undefined,
      vps: profile === 'vps' ? approvedRequest.vps : undefined,
    });
  }
}
