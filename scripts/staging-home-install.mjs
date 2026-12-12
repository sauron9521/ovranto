// First-install orchestration, no default mutation adapter or live CLI.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { loadHomeModel, project } from './staging-home-model.mjs';
import { prepareHomeRelease } from './staging-home-release.mjs';
import {
  validateCandidateInstallProfile,
  verifyVpsHostBinding,
} from './staging-vm-install-profile.mjs';
import { validateHomeHostInventory } from './staging-home-host.mjs';

const dependencies = ['postgres', 'redis', 'mailpit'];
const web = ['landing', 'web', 'trainer', 'admin'];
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

// Explicit owner confirmation is necessary but not sufficient. Every
// privileged boundary must be implemented by a separately trusted caller.
export async function installHomeCandidate(
  request,
  adapters,
  onStage = () => {},
  profile = 'home',
) {
  onStage('validate-request');
  validateCandidateInstallProfile(request, profile);
  const vps = profile === 'vps';
  if (vps) {
    assert.equal(typeof adapters?.observeVpsIdentity, 'function');
    assert.equal(typeof adapters?.verifyVpsInputs, 'function');
    assert.equal(typeof adapters?.recordVpsAcceptance, 'function');
  }
  const binding = vps ? structuredClone(request.vps) : undefined;
  const verifyTarget = async () => {
    if (!vps) return;
    onStage('vps-host-binding');
    verifyVpsHostBinding(binding, await adapters.observeVpsIdentity());
    await adapters.verifyVpsInputs(request.directory);
  };
  for (const key of [
    'withLock',
    'verifyOwnerApproval',
    'verifyTrustedPaths',
    'closeIngress',
    'inventory',
    'verifyRecovery',
    'verifyRelease',
    'render',
    'docker',
    'prepareIsolation',
    'assertIsolation',
    'probeApi',
    'probeWeb',
    ...(vps ? [] : ['recordAcceptance']),
  ]) {
    assert.equal(typeof adapters?.[key], 'function');
  }
  onStage('acquire-lock');
  return adapters.withLock(async () => {
    await verifyTarget();
    onStage('owner-approval');
    await adapters.verifyOwnerApproval(request);
    await verifyTarget();
    onStage('trusted-paths');
    await adapters.verifyTrustedPaths(request.directory);
    onStage('local-ingress-closed');
    await adapters.closeIngress();
    onStage('initial-host-inventory');
    validateHomeHostInventory(await adapters.inventory(), profile);
    // The first-install recovery gate includes an independent isolated
    // restore drill and a fresh empty-target check, not a fabricated backup.
    onStage('recovery-review');
    await adapters.verifyRecovery(request.release);
    await verifyTarget();
    onStage('signed-release-adapter');
    const plan = await prepareHomeRelease(
      request.release,
      adapters.verifyRelease(request.release),
      onStage,
    );
    onStage('signed-release-plan');
    assert.equal(plan.project, project);
    assert.equal(plan.deploymentAuthorized, false);
    assert.equal(plan.pair.target.sourceSha, request.release.target.sourceSha);
    onStage('render-home-model');
    const context = await loadHomeModel(
      request.directory,
      plan.pair.target.images,
      adapters.render,
    );
    const check = async () => {
      await verifyTarget();
      await adapters.verifyTrustedPaths(request.directory);
      const current = await loadHomeModel(
        request.directory,
        plan.pair.target.images,
        adapters.render,
      );
      assert.ok(isDeepStrictEqual(current, context), 'Effective home model drift');
    };
    const docker = (args) =>
      adapters.docker(['--host', 'unix:///var/run/docker.sock', ...args], context.environment);
    const compose = async (stage, ...args) => {
      onStage(stage + '-model-check');
      await check();
      onStage(stage + '-isolation-check');
      await adapters.assertIsolation();
      await verifyTarget();
      onStage(stage);
      await adapters.docker([...context.prefix, ...args], context.environment);
    };
    // Pull only reviewed dependency digests; application images have already
    // been pulled and inspected by the existing signed verifier.
    for (const service of dependencies) {
      await verifyTarget();
      onStage('pull-' + service);
      await docker(['pull', '--platform', 'linux/amd64', context.model.services[service].image]);
    }
    onStage('post-pull-model-check');
    await check();
    // Recheck absence before creating the dedicated network. The trusted
    // adapter establishes the actual bridge and firewall without app ports.
    onStage('post-pull-host-inventory');
    validateHomeHostInventory(await adapters.inventory(), profile);
    await verifyTarget();
    onStage('prepare-isolation');
    await adapters.prepareIsolation(context.prefix, context.model, context.environment);
    await compose('start-dependencies', ...up(...dependencies));
    await compose('migrate', 'run', '--rm', '--no-deps', '--pull', 'never', 'migrate');
    await compose('start-api', ...up('api'));
    onStage('probe-api');
    await adapters.probeApi();
    await compose('start-web', ...up(...web));
    onStage('probe-web');
    await adapters.probeWeb();
    onStage('final-model-check');
    await check();
    onStage('final-isolation-check');
    await adapters.assertIsolation();
    // Only trusted projected evidence may be persisted; never raw config.
    onStage('record-acceptance');
    await verifyTarget();
    const summary = {
      project,
      sourceSha: plan.pair.target.sourceSha,
      images: plan.pair.target.images,
      rollback: plan.rollback,
    };
    if (vps) {
      // A VPS acceptance must never be written as an ordinary home receipt.
      await adapters.recordVpsAcceptance({
        profile: 'vps',
        binding,
        summary,
        homeLifecycleAuthorized: false,
        ingressAuthorized: false,
      });
    } else {
      await adapters.recordAcceptance(summary);
    }
    return {
      project,
      sourceSha: plan.pair.target.sourceSha,
      localInstallCompleted: true,
      ingressEnabled: false,
      automaticRollback: false,
      automaticRestore: false,
    };
    // No finally/down/cleanup: preserve state and stop on failure.
  });
}
