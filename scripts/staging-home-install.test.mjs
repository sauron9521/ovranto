import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { identity, components, publisher } from './full-stack-release.mjs';
import {
  canonicalRepository,
  legacyRepository,
  repositoryId,
  artifactIdentity,
} from './repository-identity.mjs';
import { loadHomeModel } from './staging-home-model.mjs';
import { installHomeCandidate } from './staging-home-install.mjs';

vi.mock('./staging-home-model.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  loadHomeModel: vi.fn(),
}));

const project = 'ovranto-staging-home';
function fixture() {
  const release = (repository, digit, run) => ({
    currentRepository: canonicalRepository,
    artifactRepository: repository,
    sourceSha: digit.repeat(40),
    releaseRunId: String(run),
    publishSha: (digit === 'a' ? 'c' : 'd').repeat(40),
    publishRun: String(run + 1),
  });
  const request = {
    confirmation: 'INSTALL_SIGNED_HOME_STAGING',
    directory: '/etc/ovranto/staging-home/inputs',
    release: {
      project,
      confirmation: 'PREPARE_SIGNED_HOME_STAGING',
      previous: release(legacyRepository, 'a', 11),
      target: release(canonicalRepository, 'b', 21),
      rollbackRunId: '31',
      rollbackWorkflowSha: 'e'.repeat(40),
    },
  };
  const r = request.release;
  const refs = (release, start) =>
    Object.fromEntries(
      components.map((c, i) => [
        c,
        artifactIdentity(release.artifactRepository).fullStackPrefix +
          c +
          '@sha256:' +
          (i + start).toString(16).repeat(64),
      ]),
    );
  const images = refs(r.target, 7);
  const run = {
    id: 31,
    run_attempt: 1,
    head_sha: r.rollbackWorkflowSha,
    head_branch: 'main',
    event: 'workflow_dispatch',
    path: '.github/workflows/staging-integrated-rollback.yml',
    status: 'completed',
    conclusion: 'success',
    repository: { id: repositoryId, full_name: canonicalRepository },
  };
  const comparison = {
    status: 'ahead',
    base_commit: { sha: r.previous.sourceSha },
    merge_base_commit: { sha: r.previous.sourceSha },
    ahead_by: 1,
    behind_by: 0,
  };
  const mount = { target: '/srv', source: '/dev/test', fstype: 'ext4', 'maj:min': '259:8' };
  const inventory = {
    dockerActive: 'active',
    dockerEnabled: 'enabled',
    dockerRoot: '/srv/docker',
    canonicalDockerRoot: '/srv/docker',
    srvMount: mount,
    dockerMount: mount,
    stagingMount: mount,
    freeBytes: 80 * 1024 ** 3,
    ports: [],
    existingCidrs: [],
    containers: [],
    volumes: [],
    networks: [],
    labeled: { containers: [], volumes: [], networks: [] },
  };
  const context = {
    prefix: ['--host', 'unix:///var/run/docker.sock', 'compose', '--project-name', project],
    environment: { LANG: 'C' },
    model: {
      services: Object.fromEntries(
        ['postgres', 'redis', 'mailpit'].map((s, i) => [
          s,
          { image: s + '@sha256:' + String(i + 1).repeat(64) },
        ]),
      ),
    },
  };
  const events = [],
    commands = [],
    receipt = [];
  vi.mocked(loadHomeModel).mockImplementation(async (directory, actual) => {
    assert.equal(directory, request.directory);
    assert.deepEqual(actual, images);
    events.push('render');
    return structuredClone(context);
  });
  const adapters = {
    async withLock(fn) {
      events.push('lock');
      return fn();
    },
    async verifyOwnerApproval() {
      events.push('owner');
    },
    async verifyTrustedPaths() {
      events.push('paths');
    },
    async closeIngress() {
      events.push('close');
    },
    async inventory() {
      events.push('inventory');
      return structuredClone(inventory);
    },
    async verifyRecovery() {
      events.push('recovery');
    },
    verifyRelease() {
      return {
        execute(command, args) {
          assert.equal(command, 'gh');
          return JSON.stringify(args[1].includes('/actions/runs/') ? run : comparison);
        },
        async collectRollbackBinding() {
          events.push('rollback');
          return {
            runId: r.rollbackRunId,
            runAttempt: 1,
            workflowSha: r.rollbackWorkflowSha,
            previous: r.previous,
            target: r.target,
          };
        },
        async verify(release) {
          const prev = release.sourceSha === r.previous.sourceSha;
          events.push(prev ? 'verify-previous' : 'verify-target');
          const source = identity(
            release.artifactRepository,
            release.sourceSha,
            release.releaseRunId,
          );
          return {
            source,
            receipt: {
              source,
              publication: {
                commit: release.publishSha,
                runId: release.publishRun,
                workflow: publisher,
                ref: 'refs/heads/main',
              },
              images: Object.fromEntries(
                Object.entries(refs(release, prev ? 1 : 7)).map(([k, ref]) => [k, { ref }]),
              ),
            },
          };
        },
      };
    },
    render() {
      assert.fail('mock renderer called');
    },
    async docker(args) {
      commands.push(args);
      events.push('docker');
    },
    async prepareIsolation() {
      events.push('prepare-isolation');
    },
    async assertIsolation() {
      events.push('isolation');
    },
    async probeApi() {
      events.push('api-probe');
    },
    async probeWeb() {
      events.push('web-probe');
    },
    async recordAcceptance(record) {
      receipt.push(record);
      events.push('record');
    },
  };
  return {
    request,
    inventory,
    context,
    events,
    commands,
    receipt,
    adapters,
    run: () => installHomeCandidate(request, adapters),
  };
}
test('first install binds signed pair, renders, isolates, migrates once and leaves ingress closed', async () => {
  const f = fixture();
  const result = await f.run();
  assert.deepEqual(
    f.commands.slice(0, 3).map((a) => a.slice(2, 5)),
    Array(3).fill(['pull', '--platform', 'linux/amd64']),
  );
  const compose = f.commands.slice(3).map((a) => a.slice(f.context.prefix.length));
  assert.equal(compose.length, 4);
  assert.deepEqual(compose[0].slice(-3), ['postgres', 'redis', 'mailpit']);
  assert.deepEqual(compose[1], ['run', '--rm', '--no-deps', '--pull', 'never', 'migrate']);
  assert.equal(compose[2].at(-1), 'api');
  assert.deepEqual(compose[3].slice(-4), ['landing', 'web', 'trainer', 'admin']);
  assert.ok(f.events.indexOf('prepare-isolation') < f.events.indexOf('isolation'));
  assert.ok(f.events.indexOf('verify-target') < f.events.indexOf('docker'));
  assert.equal(f.events.at(-1), 'record');
  assert.equal(f.receipt.length, 1);
  assert.equal(result.ingressEnabled, false);
  assert.equal(result.automaticRollback, false);
  assert.equal(result.automaticRestore, false);
});
test('rejects missing confirmation or adapters before operations', async () => {
  const f = fixture();
  f.request.confirmation = 'NO';
  await assert.rejects(f.run());
  assert.deepEqual(f.events, []);
  const g = fixture();
  delete g.adapters.verifyOwnerApproval;
  await assert.rejects(g.run());
  assert.deepEqual(g.events, []);
});
test('first-install gate failures cannot create runtime or persist acceptance', async () => {
  for (const stage of [
    'verifyOwnerApproval',
    'verifyTrustedPaths',
    'closeIngress',
    'inventory',
    'verifyRecovery',
    'prepareIsolation',
    'assertIsolation',
    'probeApi',
    'probeWeb',
  ]) {
    const f = fixture();
    f.adapters[stage] = async () => {
      throw new Error('blocked');
    };
    await assert.rejects(f.run());
    assert.deepEqual(f.receipt, []);
    if (
      [
        'verifyOwnerApproval',
        'verifyTrustedPaths',
        'closeIngress',
        'inventory',
        'verifyRecovery',
      ].includes(stage)
    )
      assert.deepEqual(f.commands, []);
    assert.ok(!f.commands.some((a) => a.includes('down') || a.includes('--volumes')));
  }
});
test('migration failure stops before API, never auto-cleans or records success', async () => {
  const f = fixture();
  const original = f.adapters.docker;
  f.adapters.docker = async (args) => {
    await original(args);
    if (args.includes('migrate')) throw new Error('migration failed');
  };
  await assert.rejects(f.run());
  assert.equal(f.commands.at(-1).at(-1), 'migrate');
  assert.ok(!f.events.includes('api-probe'));
  assert.deepEqual(f.receipt, []);
});
test('effective model drift stops before mutations beyond verified image caching', async () => {
  const f = fixture();
  let calls = 0;
  vi.mocked(loadHomeModel).mockImplementation(async () => {
    const context = structuredClone(f.context);
    if (++calls > 1) context.environment.LANG = 'changed';
    return context;
  });
  await assert.rejects(f.run());
  assert.equal(f.commands.length, 3);
  assert.deepEqual(f.receipt, []);
});

test('stage diagnostics identify failed dependency without exposing adapter exceptions', async () => {
  const f = fixture();
  const stages = [];
  const original = f.adapters.docker;
  f.adapters.docker = async (args) => {
    await original(args);
    if (args.at(-1).startsWith('redis@')) throw new Error('synthetic-private-value');
  };
  await assert.rejects(installHomeCandidate(f.request, f.adapters, (stage) => stages.push(stage)));
  assert.equal(stages.at(-1), 'pull-redis');
  assert.ok(stages.includes('verify-release-pair'));
  assert.ok(stages.includes('render-home-model'));
  assert.ok(!stages.join(' ').includes('synthetic-private-value'));
  assert.ok(!stages.includes('prepare-isolation'));
  assert.deepEqual(f.receipt, []);
});

test('lab install requires explicit profile and retains recovery, migration and isolation gates', async () => {
  const f = fixture();
  f.request.confirmation = 'INSTALL_SIGNED_VM_LAB_ONLY';
  f.request.lab = {
    uuid: '50450258-8a24-4678-be33-e068a5fa931e',
    bootId: 'a'.repeat(8) + '-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    diskCapacityBytes: 50 * 1024 ** 3,
    syntheticOnly: true,
  };
  const mount = { target: '/', source: '/dev/test', fstype: 'ext4', 'maj:min': '259:8' };
  Object.assign(f.inventory, {
    dockerRoot: '/var/lib/docker',
    canonicalDockerRoot: '/var/lib/docker',
    srvMount: mount,
    dockerMount: mount,
    stagingMount: mount,
    freeBytes: 34 * 1024 ** 3,
    networks: ['bridge', 'host', 'none'],
  });
  await assert.rejects(f.run());
  assert.deepEqual(f.events, []);
  const result = await installHomeCandidate(f.request, f.adapters, () => {}, 'vm-lab');
  assert.equal(result.ingressEnabled, false);
  assert.equal(f.commands.filter((a) => a.includes('migrate')).length, 1);
  assert.ok(f.events.indexOf('recovery') < f.events.indexOf('prepare-isolation'));
  assert.equal(f.receipt.length, 1);
});

function vpsFixture() {
  const f = fixture();
  const binding = {
    machineIdSha256: 'a'.repeat(64),
    bootId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  };
  f.request.confirmation = 'INSTALL_SIGNED_VPS_STAGING_ONLY';
  f.request.vps = { ...binding, syntheticOnly: true };
  const mount = { target: '/', source: '/dev/test', fstype: 'ext4', 'maj:min': '259:8' };
  Object.assign(f.inventory, {
    dockerRoot: '/var/lib/docker',
    canonicalDockerRoot: '/var/lib/docker',
    srvMount: mount,
    dockerMount: mount,
    stagingMount: mount,
    networks: ['bridge', 'host', 'none'],
    host: {
      platform: 'linux',
      architecture: 'x64',
      osId: 'ubuntu',
      osVersion: '24.04',
      cpus: 6,
      memoryBytes: 12 * 1024 ** 3,
    },
  });
  const vpsReceipt = [];
  Object.assign(f.adapters, {
    async observeVpsIdentity() {
      f.events.push('vps-identity');
      return { ...binding };
    },
    async verifyVpsInputs(directory) {
      assert.equal(directory, f.request.directory);
      f.events.push('vps-inputs');
    },
    async recordVpsAcceptance(record) {
      vpsReceipt.push(record);
      f.events.push('vps-record');
    },
  });
  return {
    ...f,
    binding,
    vpsReceipt,
    runVps: () => installHomeCandidate(f.request, f.adapters, () => {}, 'vps'),
  };
}

test('VPS orchestration retains signed release, recovery, migration and separate acceptance', async () => {
  const f = vpsFixture();
  await assert.rejects(f.run());
  assert.deepEqual(f.events, []);
  const result = await f.runVps();
  assert.equal(result.ingressEnabled, false);
  assert.equal(result.automaticRestore, false);
  assert.equal(f.commands.filter((a) => a.includes('migrate')).length, 1);
  assert.ok(f.events.indexOf('vps-inputs') < f.events.indexOf('owner'));
  assert.ok(f.events.indexOf('recovery') < f.events.indexOf('prepare-isolation'));
  assert.ok(f.events.indexOf('verify-target') < f.events.indexOf('docker'));
  assert.deepEqual(f.receipt, []);
  assert.equal(f.vpsReceipt.length, 1);
  assert.equal(f.vpsReceipt[0].profile, 'vps');
  assert.deepEqual(f.vpsReceipt[0].binding, f.request.vps);
  assert.equal(f.vpsReceipt[0].homeLifecycleAuthorized, false);
  assert.equal(f.vpsReceipt[0].ingressAuthorized, false);
});

test('VPS requires explicit identity, input and receipt adapters and refuses host drift', async () => {
  for (const name of ['observeVpsIdentity', 'verifyVpsInputs', 'recordVpsAcceptance']) {
    const f = vpsFixture();
    delete f.adapters[name];
    await assert.rejects(f.runVps());
    assert.deepEqual(f.events, []);
  }
  const f = vpsFixture();
  f.adapters.observeVpsIdentity = async () => ({ ...f.binding, bootId: 'changed' });
  await assert.rejects(f.runVps());
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.vpsReceipt, []);
  const g = vpsFixture();
  g.adapters.verifyVpsInputs = async () => {
    throw new Error('invalid private inputs');
  };
  await assert.rejects(g.runVps());
  assert.deepEqual(g.commands, []);
  assert.deepEqual(g.vpsReceipt, []);
  const h = vpsFixture();
  const original = h.adapters.docker;
  h.adapters.docker = async (args) => {
    await original(args);
    if (args.includes('migrate'))
      h.adapters.observeVpsIdentity = async () => ({ ...h.binding, bootId: 'changed' });
  };
  await assert.rejects(h.runVps());
  assert.equal(h.commands.at(-1).at(-1), 'migrate');
  assert.deepEqual(h.vpsReceipt, []);
  assert.deepEqual(h.receipt, []);
});

test('VPS orchestration rejects insufficient resources, recovery and migration failures', async () => {
  for (const stage of ['inventory', 'verifyRecovery', 'docker']) {
    const f = vpsFixture();
    if (stage === 'inventory') f.inventory.host.memoryBytes = 1;
    else if (stage === 'verifyRecovery')
      f.adapters.verifyRecovery = async () => {
        throw new Error('missing recovery');
      };
    else {
      const original = f.adapters.docker;
      f.adapters.docker = async (args) => {
        await original(args);
        if (args.includes('migrate')) throw new Error('migration failure');
      };
    }
    await assert.rejects(f.runVps());
    assert.deepEqual(f.vpsReceipt, []);
    assert.deepEqual(f.receipt, []);
    if (stage !== 'docker') assert.deepEqual(f.commands, []);
    else assert.equal(f.commands.at(-1).at(-1), 'migrate');
  }
});
