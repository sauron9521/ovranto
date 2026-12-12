import assert from 'node:assert/strict';
import { test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hostPaths,
  verifyOwnedPath,
  validateApproval,
  withExclusiveHomeLock,
  validateHomeCommand,
  homeCommandEnvironment,
  createTrustedHomeCommands,
  observeVpsIdentity,
} from './staging-home-executor.mjs';
import { homeComposePrefix, loadHomeModel } from './staging-home-model.mjs';
import { createHomeInputs } from './staging-home-inputs.mjs';
import { canonicalRepository, legacyRepository, artifactIdentity } from './repository-identity.mjs';
import { components } from './full-stack-release.mjs';

function request() {
  const release = (repository, digit, id) => ({
    currentRepository: canonicalRepository,
    artifactRepository: repository,
    sourceSha: digit.repeat(40),
    releaseRunId: String(id),
    publishSha: (digit === 'a' ? 'c' : 'd').repeat(40),
    publishRun: String(id + 1),
  });
  return {
    confirmation: 'INSTALL_SIGNED_HOME_STAGING',
    directory: hostPaths.inputs,
    release: {
      project: 'ovranto-staging-home',
      confirmation: 'PREPARE_SIGNED_HOME_STAGING',
      previous: release(legacyRepository, 'a', 11),
      target: release(canonicalRepository, 'b', 21),
      rollbackRunId: '31',
      rollbackWorkflowSha: 'e'.repeat(40),
    },
  };
}

test('root path checks reject an untrusted ancestor, symlink, wrong type or writable executable', () => {
  const info = (path) => ({
    uid: 0,
    mode: path.endsWith('/tool') ? 0o755 : 0o755,
    nlink: 1,
    isSymbolicLink: () => false,
    isDirectory: () => !path.endsWith('/tool'),
    isFile: () => path.endsWith('/tool'),
  });
  const path = '/opt/ovranto/tool';
  verifyOwnedPath(path, 'executable', { inspect: info, canonical: (p) => p });
  for (const change of [
    (p, s) => {
      if (p === '/opt') s.uid = 1000;
    },
    (p, s) => {
      if (p === '/opt/ovranto') s.mode = 0o775;
    },
    (p, s) => {
      if (p === path) s.isSymbolicLink = () => true;
    },
    (p, s) => {
      if (p === path) s.nlink = 2;
    },
    (p, s) => {
      if (p === path) s.mode = 0o644;
    },
    (p, s) => {
      if (p === '/opt') s.isDirectory = () => false;
    },
  ])
    assert.throws(() =>
      verifyOwnedPath(path, 'executable', {
        canonical: (p) => p,
        inspect: (p) => {
          const s = info(p);
          change(p, s);
          return s;
        },
      }),
    );
  assert.throws(() =>
    verifyOwnedPath(path, 'file', { inspect: info, canonical: () => '/tmp/tool' }),
  );
  // The actual candidate checkout is not the approved installed root tree.
  assert.throws(() => createTrustedHomeCommands());
});

test('approval binds exact request, project and canonical time window at most 24h', () => {
  const r = request(),
    now = Date.parse('2026-12-01T20:00:00.000Z');
  const a = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    request: r,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  validateApproval(a, r, now);
  for (const change of [
    (a) => {
      a.request.release.target.publishRun = '22' + '1';
    },
    (a) => {
      a.project = 'production';
    },
    (a) => {
      a.expiresAt = new Date(now).toISOString();
    },
    (a) => {
      a.issuedAt = new Date(now + 1).toISOString();
    },
    (a) => {
      a.expiresAt = new Date(now + 86_400_000).toISOString();
    },
    (a) => {
      a.issuedAt = 'invalid';
    },
    (a) => {
      a.extra = true;
    },
  ]) {
    const candidate = structuredClone(a);
    change(candidate);
    assert.throws(() => validateApproval(candidate, r, now));
  }
});

test('exclusive filesystem lock refuses overlapping and stale lock and releases normally', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hst-lock-'));
  const lock = join(parent, 'operation.lock');
  try {
    await withExclusiveHomeLock(lock, async () => {
      assert.equal((await stat(lock)).mode & 0o777, 0o700);
      await assert.rejects(withExclusiveHomeLock(lock, () => assert.fail('overlap')));
    });
    await assert.rejects(stat(lock));
    await assert.rejects(
      withExclusiveHomeLock(lock, async () => {
        throw new Error('operation failure');
      }),
    );
    await assert.rejects(stat(lock));
    await mkdir(lock, { mode: 0o700 });
    await assert.rejects(withExclusiveHomeLock(lock, () => assert.fail('stale')));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('Docker adapter accepts only exact staging commands and rejects dangerous variants', () => {
  const prefix = homeComposePrefix(hostPaths.inputs);
  const start = [
    'up',
    '-d',
    '--no-build',
    '--pull',
    'never',
    '--wait',
    '--wait-timeout',
    '90',
    'api',
  ];
  validateHomeCommand([...prefix, 'config', '--format', 'json'], 'render');
  validateHomeCommand([...prefix, ...start], 'install');
  validateHomeCommand(
    [...prefix, 'run', '--rm', '--no-deps', '--pull', 'never', 'migrate'],
    'install',
  );
  for (const args of [
    [...prefix, 'down', '--volumes'],
    [...prefix, 'up', '-d'],
    [...prefix, ...start, 'migrate'],
    [...prefix, 'run', '--rm', 'api', 'sh'],
    [...prefix, 'exec', 'api', 'sh'],
    ['--host', 'tcp://other:2375', 'pull', '--platform', 'linux/amd64', 'postgres:latest'],
    [...prefix.map((v) => (v === 'ovranto-staging-home' ? 'dev' : v)), ...start],
    [...prefix, 'config', '--format', 'json'],
  ])
    assert.throws(() => validateHomeCommand(args, 'install'));
  assert.throws(() => validateHomeCommand([...prefix, ...start], 'render'));
});

test('environment is exact, canonical digest scoped and rejects context or plugin injection', () => {
  const directory = hostPaths.inputs;
  const env = {
    PATH: '/tmp/untrusted',
    HOME: directory,
    LANG: 'C',
    LC_ALL: 'C',
    STAGING_BOOTSTRAP_PASSWORD: 'a'.repeat(64),
    STAGING_DB_PASSWORD: 'b'.repeat(64),
    STAGING_REDIS_PASSWORD: 'c'.repeat(64),
    STAGING_REDIS_ACL_FILE: join(directory, 'users.acl'),
    STAGING_MAIL_DIR: directory,
    ...Object.fromEntries(
      components.map((c, i) => [
        'STAGING_' + c.toUpperCase() + '_IMAGE',
        artifactIdentity(canonicalRepository).fullStackPrefix +
          c +
          '@sha256:' +
          String(i + 1).repeat(64),
      ]),
    ),
  };
  const result = homeCommandEnvironment(env);
  assert.equal(result.PATH, '/usr/bin:/bin');
  assert.equal(result.HOME, hostPaths.private);
  assert.equal(result.DOCKER_CONFIG, hostPaths.dockerConfig);
  for (const change of [
    (e) => {
      e.DOCKER_HOST = 'tcp://other';
    },
    (e) => {
      e.DOCKER_CONFIG = '/tmp';
    },
    (e) => {
      e.LD_PRELOAD = '/tmp/lib.so';
    },
    (e) => {
      e.STAGING_RUNTIME_IMAGE = 'latest';
    },
    (e) => {
      e.STAGING_RUNTIME_IMAGE = e.STAGING_MIGRATE_IMAGE;
    },
    (e) => {
      e.STAGING_MAIL_DIR = '/tmp';
    },
    (e) => {
      delete e.STAGING_DB_PASSWORD;
    },
  ]) {
    const candidate = { ...env };
    change(candidate);
    assert.throws(() => homeCommandEnvironment(candidate));
  }
});

// Five real Docker Compose subprocesses can exceed the default unit-test timeout on CI.
test(
  'real Compose renders through the exact command and environment allowlists with synthetic private inputs',
  { timeout: 60_000 },
  async () => {
    const parent = await mkdtemp(join(tmpdir(), 'hst-command-render-'));
    try {
      const directory = join(parent, 'inputs');
      const config = join(parent, 'docker-config');
      await createHomeInputs(directory);
      await mkdir(config, { mode: 0o700 });
      await writeFile(join(config, 'config.json'), '{}\n', { mode: 0o600 });
      const images = Object.fromEntries(
        components.map((component, i) => [
          component,
          artifactIdentity(canonicalRepository).fullStackPrefix +
            component +
            '@sha256:' +
            String(i + 1).repeat(64),
        ]),
      );
      let count = 0;
      const context = await loadHomeModel(directory, images, (args, env) => {
        validateHomeCommand(args, 'render', directory);
        count++;
        return execFileSync('/usr/bin/docker', args, {
          env: homeCommandEnvironment(env, directory, config),
          encoding: 'utf8',
          timeout: 30_000,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      });
      assert.equal(count, 5);
      assert.equal(context.model.name, 'ovranto-staging-home');
      assert.equal(context.model.services.api.image, images.runtime);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  },
);

test('lab approval cannot be consumed as home approval or survive altered VM binding', () => {
  const r = request();
  const now = Date.parse('2026-12-06T11:00:00.000Z');
  r.confirmation = 'INSTALL_SIGNED_VM_LAB_ONLY';
  r.lab = {
    uuid: '50450258-8a24-4678-be33-e068a5fa931e',
    bootId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    diskCapacityBytes: 50 * 1024 ** 3,
    syntheticOnly: true,
  };
  const approval = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    request: structuredClone(r),
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  validateApproval(approval, r, now, 'vm-lab');
  assert.throws(() => validateApproval(approval, r, now));
  assert.throws(() =>
    validateApproval(approval, { ...r, lab: { ...r.lab, syntheticOnly: false } }, now, 'vm-lab'),
  );
  assert.throws(() =>
    validateApproval(
      approval,
      { ...r, lab: { ...r.lab, diskCapacityBytes: r.lab.diskCapacityBytes + 512 } },
      now,
      'vm-lab',
    ),
  );
});

test('VPS identity reads only fixed local identity files and rejects malformed observations', () => {
  const machine = 'a'.repeat(32);
  const bootId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const reads = [];
  const observed = observeVpsIdentity((path) => {
    reads.push(path);
    return path === '/etc/machine-id' ? machine + '\n' : bootId + '\n';
  });
  assert.deepEqual(reads, ['/etc/machine-id', '/proc/sys/kernel/random/boot_id']);
  assert.match(observed.machineIdSha256, /^[a-f0-9]{64}$/);
  assert.equal(observed.bootId, bootId);
  assert.ok(!JSON.stringify(observed).includes(machine));
  assert.throws(() => observeVpsIdentity(() => 'invalid'));
  assert.throws(() => createTrustedHomeCommands('vps'));
});

test('VPS approval binds the exact host and cannot be used by other profiles', () => {
  const r = request();
  r.confirmation = 'INSTALL_SIGNED_VPS_STAGING_ONLY';
  r.vps = {
    machineIdSha256: 'a'.repeat(64),
    bootId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    syntheticOnly: true,
  };
  const now = Date.parse('2026-12-01T20:00:00.000Z');
  const approval = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    request: r,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  validateApproval(approval, r, now, 'vps');
  for (const profile of ['home', 'vm-lab'])
    assert.throws(() => validateApproval(approval, r, now, profile));
  for (const change of [
    { bootId: 'cccccccc-cccc-cccc-cccc-cccccccccccc' },
    { machineIdSha256: 'b'.repeat(64) },
    { syntheticOnly: false },
  ]) {
    assert.throws(() =>
      validateApproval(approval, { ...r, vps: { ...r.vps, ...change } }, now, 'vps'),
    );
  }
  assert.throws(() => validateApproval(approval, r, now + 1000, 'vps'));
});
