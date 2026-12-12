import assert from 'node:assert/strict';
export const project = 'ovranto-staging-home';
import { homeAppAddresses, homeIpam } from './staging-home-addresses.mjs';
const dependencies = ['postgres', 'redis', 'mailpit'];
export const appFiles = [
  'compose.prod.yaml',
  'compose.full-stack.yaml',
  'compose.staging.candidate.yaml',
];
export const integrationFiles = [
  ...appFiles,
  'compose.staging.stateful.yaml',
  'compose.staging.mail.yaml',
  'compose.staging.integration.yaml',
];
const logging = { driver: 'local', options: { 'max-size': '10m', 'max-file': '3' } };

// Persistent data ownership is independent of the release digest. A matching
// baseline alone must not permit accidental volume reuse or a changed target.
const persistentMounts = {
  postgres: { source: 'staging-db', target: '/var/lib/postgresql/data' },
  redis: { source: 'staging-redis', target: '/data' },
  api: { source: 'avatars', target: '/app/uploads/avatars' },
};

export function validatePersistentStorage(model) {
  assert.deepEqual(Object.keys(model.volumes).sort(), ['avatars', 'staging-db', 'staging-redis']);
  for (const [name, volume] of Object.entries(model.volumes)) {
    assert.equal(volume.name, project + '_' + name);
    assert.ok(!volume.external && !volume.driver_opts);
    assert.ok(volume.driver === undefined || volume.driver === 'local');
  }
  for (const [name, service] of Object.entries(model.services)) {
    const mounts = (service.volumes ?? []).filter((mount) => mount.type === 'volume');
    if (!Object.hasOwn(persistentMounts, name)) {
      assert.equal(mounts.length, 0);
      continue;
    }
    assert.equal(mounts.length, 1);
    const [mount] = mounts;
    assert.equal(mount.source, persistentMounts[name].source);
    assert.equal(mount.target, persistentMounts[name].target);
    assert.ok(!mount.read_only && !mount.volume?.subpath);
  }
  for (const name of Object.keys(persistentMounts)) assert.ok(Object.hasOwn(model.services, name));
}

export function validateHome(model, baseline) {
  // Only these explicitly enumerated lifecycle/edge changes are allowed.
  const expected = structuredClone(baseline);
  expected['x-home'] = { profiles: ['home-candidate'], restart: 'no', logging };
  for (const [name, service] of Object.entries(expected.services)) {
    if (name === 'migrate') continue;
    service.profiles = ['home-candidate'];
    service.restart = 'no';
    service.logging = logging;
    if (Object.hasOwn(homeAppAddresses, name)) {
      delete service.ports;
      service.networks.default = { ipv4_address: homeAppAddresses[name] };
    }
  }
  expected.networks.default.ipam = { config: [homeIpam] };
  assert.deepEqual(model, expected);
  assert.equal(model.name, project);
  assert.deepEqual(
    Object.keys(model.services).sort(),
    [...Object.keys(homeAppAddresses), ...dependencies, 'migrate'].sort(),
  );
  assert.deepEqual(Object.keys(model.networks), ['default']);
  assert.equal(model.networks.default.name, project + '_default');
  assert.equal(model.networks.default.internal, true);
  assert.ok(!model.networks.default.external);
  validatePersistentStorage(model);
  for (const [name, service] of Object.entries(model.services)) {
    assert.match(service.image, /@sha256:[a-f0-9]{64}$/);
    assert.equal(service.pull_policy, 'never');
    assert.ok(
      !service.build && !service.privileged && !service.container_name && !service.network_mode,
    );
    assert.deepEqual(Object.keys(service.networks), ['default']);
    for (const mount of service.volumes ?? []) {
      assert.ok(mount.type === 'volume' || (mount.type === 'bind' && mount.read_only));
      assert.ok(!String(mount.source).includes('docker.sock'));
    }
    assert.ok(!service.ports?.length);
    if (Object.hasOwn(homeAppAddresses, name))
      assert.deepEqual(service.networks.default, { ipv4_address: homeAppAddresses[name] });
    assert.ok(!Object.hasOwn(service.depends_on ?? {}, 'migrate'));
    if (name === 'migrate') {
      assert.deepEqual(service.profiles, ['ops']);
      assert.equal(service.restart, 'no');
    } else {
      assert.deepEqual(service.profiles, ['home-candidate']);
      assert.equal(service.restart, 'no');
      assert.deepEqual(service.logging, logging);
    }
  }
}

// Fixed persistent model from validated inputs; no mutation or temporary secrets.
// Imported by the first-install planner as well as the render-only fixture.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHomeInputs } from './staging-home-inputs.mjs';
import { readPrivateStagingEnv } from './staging-env-preflight.mjs';
import { validateFullStackDigests, fullStackServices } from './full-stack-digest-identity.mjs';
import { canonicalRepository } from './repository-identity.mjs';
import { validateStagingDigestModel } from './staging-digest-fixture.mjs';
import { checkIntegration } from './staging-integration-fixture.mjs';
import { readFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [...integrationFiles, 'compose.staging.home.yaml'];
const profiles = ['home-candidate', 'ops'];

export function homeComposePrefix(directory, selected = files, enabled = profiles) {
  return [
    '--host',
    'unix:///var/run/docker.sock',
    'compose',
    '--project-name',
    project,
    '--env-file',
    join(directory, '.env.staging'),
    ...selected.flatMap((file) => ['-f', join(root, 'infra/docker', file)]),
    ...enabled.flatMap((profile) => ['--profile', profile]),
  ];
}

// A default adapter exists for rendering only. All output stays in memory.
// Never use this with sudo from a user-writable checkout.
function renderOnly(args, environment) {
  assert.deepEqual(args.slice(-3), ['config', '--format', 'json']);
  return execFileSync('/usr/bin/docker', args, {
    cwd: root,
    env: environment,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export async function loadHomeModel(directory, images, execute = renderOnly) {
  validateFullStackDigests(images, canonicalRepository);
  await checkHomeInputs(directory);
  const values = await readPrivateStagingEnv(directory);
  const bootstrap = (await readFile(join(directory, '.env.bootstrap'), 'utf8')).match(
    /^STAGING_BOOTSTRAP_PASSWORD=([a-f0-9]{64})\n$/,
  )?.[1];
  assert.ok(bootstrap);
  const environment = {
    PATH: '/usr/bin:/bin',
    HOME: directory,
    LANG: 'C',
    LC_ALL: 'C',
    STAGING_BOOTSTRAP_PASSWORD: bootstrap,
    STAGING_DB_PASSWORD: new URL(values.DATABASE_URL).password,
    STAGING_REDIS_PASSWORD: new URL(values.REDIS_URL).password,
    STAGING_REDIS_ACL_FILE: join(directory, 'users.acl'),
    STAGING_MAIL_DIR: directory,
    ...Object.fromEntries(
      Object.entries(images).map(([key, ref]) => ['STAGING_' + key.toUpperCase() + '_IMAGE', ref]),
    ),
  };
  const render = (selected, enabled) =>
    JSON.parse(
      execute(
        [...homeComposePrefix(directory, selected, enabled), 'config', '--format', 'json'],
        environment,
      ),
    );
  const app = render(appFiles, ['staging-candidate', 'ops']);
  validateStagingDigestModel(app, project, images, values, canonicalRepository);
  const state = render(['compose.staging.stateful.yaml'], ['stateful-candidate']);
  const mail = render(['compose.staging.mail.yaml'], ['mail-candidate']);
  const baseline = render(integrationFiles, [
    'staging-candidate',
    'ops',
    'stateful-candidate',
    'mail-candidate',
  ]);
  checkIntegration(baseline, app, state, mail, project, values, join(directory, 'smtp.crt'));
  const model = render(files, profiles);
  validateHome(model, baseline);
  for (const [service, component] of Object.entries(fullStackServices))
    assert.equal(model.services[service].image, images[component]);
  // Secret-bearing in-memory result for trusted callers only. Never serialize
  // it into logs or receipts. Revalidate under the exclusive host lock.
  return { model, environment, prefix: homeComposePrefix(directory) };
}
