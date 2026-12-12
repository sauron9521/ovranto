import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'vitest';
import { hostPaths } from './staging-home-executor.mjs';
import { validatePersistentStorage } from './staging-home-model.mjs';
import { checkVpsStorageInputs } from './staging-vps-storage.mjs';

function inputsFixture() {
  const calls = [];
  const adapters = {
    uid: 0,
    code: hostPaths.code,
    verifyPath: (path, kind) => calls.push([path, kind]),
    inspect: () => ({ mode: 0o700 }),
    checkInputs: async (path) => calls.push([path, 'validate']),
  };
  return { calls, adapters };
}

test('VPS input readiness verifies exact private paths and delegates content checks without authorization', async () => {
  const { calls, adapters } = inputsFixture();
  assert.deepEqual(await checkVpsStorageInputs(adapters), {
    inputsReady: true,
    deploymentAuthorized: false,
  });
  assert.deepEqual(calls, [
    [hostPaths.code, 'directory'],
    [hostPaths.private, 'directory'],
    [hostPaths.inputs, 'directory'],
    ...['.env.staging', '.env.bootstrap', 'users.acl', 'smtp.crt', 'smtp.key', 'smtp.auth'].map(
      (name) => [hostPaths.inputs + '/' + name, 'file'],
    ),
    [hostPaths.inputs, 'validate'],
  ]);
});

test('VPS input readiness fails closed before validation on untrusted code, owner, path or mode', async () => {
  for (const overrides of [
    { uid: 1000 },
    { code: '/tmp/checkout' },
    { inspect: () => ({ mode: 0o755 }) },
    {
      verifyPath: () => {
        throw new Error('untrusted path');
      },
    },
  ]) {
    const { adapters } = inputsFixture();
    let validated = false;
    await assert.rejects(
      checkVpsStorageInputs({
        ...adapters,
        ...overrides,
        checkInputs: async () => {
          validated = true;
        },
      }),
    );
    assert.equal(validated, false);
  }
  const { adapters } = inputsFixture();
  await assert.rejects(
    checkVpsStorageInputs({
      ...adapters,
      checkInputs: async () => {
        throw new Error('invalid inputs');
      },
    }),
  );
});

test('VPS input CLI rejects uninstalled checkout and unsupported arguments with fixed output', () => {
  for (const args of [['check-inputs'], ['init-candidate']]) {
    assert.throws(
      () =>
        execFileSync(process.execPath, ['scripts/staging-vps-storage.mjs', ...args], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      (error) => {
        assert.equal(error.status, 1);
        assert.equal(error.stdout, '');
        assert.equal(
          error.stderr,
          'VPS private staging inputs rejected; no deployment authorized.\n',
        );
        return true;
      },
    );
  }
});

function storageFixture() {
  const mount = (source, target) => ({ type: 'volume', source, target });
  return {
    volumes: Object.fromEntries(
      ['avatars', 'staging-db', 'staging-redis'].map((name) => [
        name,
        { name: 'ovranto-staging-home_' + name },
      ]),
    ),
    services: {
      postgres: { volumes: [mount('staging-db', '/var/lib/postgresql/data')] },
      redis: { volumes: [mount('staging-redis', '/data')] },
      api: { volumes: [mount('avatars', '/app/uploads/avatars')] },
      migrate: {},
      mailpit: {},
      web: {},
    },
  };
}

test('persistent volume contract keeps only the three dedicated writable mounts', () => {
  validatePersistentStorage(storageFixture());
  for (const mutate of [
    (m) => {
      m.volumes.avatars.external = true;
    },
    (m) => {
      m.volumes.avatars.name = 'production_avatars';
    },
    (m) => {
      m.volumes.avatars.driver = 'remote';
    },
    (m) => {
      m.volumes.avatars.driver_opts = { device: '/host' };
    },
    (m) => {
      m.services.api.volumes[0].source = 'staging-db';
    },
    (m) => {
      m.services.postgres.volumes[0].target = '/tmp';
    },
    (m) => {
      m.services.redis.volumes[0].read_only = true;
    },
    (m) => {
      m.services.redis.volumes[0].volume = { subpath: 'other' };
    },
    (m) => {
      m.services.web.volumes = m.services.api.volumes;
    },
    (m) => {
      delete m.services.postgres;
    },
    (m) => {
      m.services.api.volumes = [];
    },
  ]) {
    const model = storageFixture();
    mutate(model);
    assert.throws(() => validatePersistentStorage(model));
  }
});
