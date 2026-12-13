// VPS06b.3: injected, bounded guardian lifecycle. No live adapter or CLI.
import assert from 'node:assert/strict';
import { auditVpsConnectorAdmission } from './staging-vps-edge-policy.mjs';

export const pilotMaxMs = 780_000;
const auditIntervalMs = 20_000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const required = [
  'collectAdmission',
  'get',
  'observeReplicas',
  'assertLocal',
  'consumeAndRecord',
  'checkPortPolicy',
  'applyPortPolicy',
  'verifyPortPolicy',
  'grantDirectory',
  'grantSocket',
  'verifyResources',
  'startWorker',
  'observeWorker',
  'stopWorker',
  'assertWorkerStopped',
  'revokeSocket',
  'revokeDirectory',
  'removePortPolicy',
  'finalize',
  'wait',
  'stopRequested',
];

// The trusted adapter must serialize admission and consumption under the
// operation lock, publish durable ownership BEFORE returning from
// consumeAndRecord, and perform only exact owned-resource transitions.
// Cleanup adapters must be idempotent for partially completed transitions.
// No adapter may infer ownership from the presence of a socket or table.
export async function runVpsGuardianSession(
  adapters,
  { clock = Date.now, monotonic = () => performance.now() } = {},
) {
  for (const name of required) assert.equal(typeof adapters?.[name], 'function');
  const initial = await adapters.collectAdmission('launch');
  assert.equal(initial.phase, 'launch');
  assert.equal(initial.connectorId, undefined);
  const approval = structuredClone(initial.approval);
  const context = structuredClone(initial.context);
  const wallDeadline = Math.min(Date.parse(approval.leaseUntil), clock() + pilotMaxMs);
  const monotonicDeadline = monotonic() + pilotMaxMs;
  let state;
  let failed = false;
  let cleanupFailed = false;
  let reason = 'deadline';

  const alive = () => clock() < wallDeadline && monotonic() < monotonicDeadline;
  const checkpoint = () => {
    assert.ok(alive(), 'Pilot deadline reached');
    assert.equal(adapters.stopRequested(), false);
  };
  const audit = async (phase, connectorId) => {
    checkpoint();
    const input = await adapters.collectAdmission(phase, connectorId);
    assert.equal(input.phase, phase);
    assert.equal(input.connectorId, connectorId);
    assert.deepEqual(input.approval, approval);
    assert.deepEqual(input.context, context);
    await adapters.assertLocal(state, phase, connectorId);
    const result = await auditVpsConnectorAdmission(input, {
      get: async (...args) => {
        await local(phase, connectorId);
        const result = await adapters.get(...args);
        await local(phase, connectorId);
        return result;
      },
      observeReplicas: async (...args) => {
        await local(phase, connectorId);
        const result = await adapters.observeReplicas(...args);
        await local(phase, connectorId);
        return result;
      },
      clock,
    });
    assert.equal(result.activationAuthorized, false);
    await adapters.assertLocal(state, phase, connectorId);
    checkpoint();
  };
  const local = async (phase, connectorId) => {
    checkpoint();
    await adapters.assertLocal(state, phase, connectorId);
    checkpoint();
  };

  try {
    await audit('launch');
    // Atomic approval consumption and durable cleanup ownership are an
    // adapter boundary. A failed transaction must not authorize mutations.
    state = await adapters.consumeAndRecord(approval, context, wallDeadline);
    assert.ok(state && typeof state === 'object');
    await local('launch');
    await adapters.checkPortPolicy(state);
    await local('launch');
    await adapters.applyPortPolicy(state);
    await adapters.verifyPortPolicy(state);
    await local('launch');
    await adapters.grantDirectory(state);
    await local('launch');
    await adapters.grantSocket(state);
    await adapters.verifyResources(state);
    // Re-audit immediately before launch, after all preparation.
    await audit('launch');
    await adapters.verifyResources(state);
    await local('launch');
    assert.ok(clock() < Date.parse(approval.launchUntil));
    await adapters.startWorker(state);
    const connectorId = await adapters.observeWorker(state);
    assert.match(connectorId, uuid);
    await audit('monitor', connectorId);
    let nextAudit = monotonic() + auditIntervalMs;
    while (alive() && !adapters.stopRequested()) {
      await local('monitor', connectorId);
      assert.equal(await adapters.observeWorker(state), connectorId);
      await adapters.verifyResources(state);
      if (monotonic() >= nextAudit) {
        await audit('monitor', connectorId);
        nextAudit = monotonic() + auditIntervalMs;
      }
      await adapters.wait(Math.min(1000, Math.max(0, wallDeadline - clock())));
    }
    if (adapters.stopRequested()) reason = 'requested';
  } catch {
    failed = true;
    reason = 'rejected';
  } finally {
    if (state) {
      try {
        // Never remove the egress policy while a worker may still be
        // alive. A failure leaves durable ownership for manual recovery.
        await adapters.stopWorker(state);
        await adapters.assertWorkerStopped(state);
        await adapters.revokeSocket(state);
        await adapters.revokeDirectory(state);
        await adapters.removePortPolicy(state);
        await adapters.finalize(state);
      } catch {
        cleanupFailed = true;
      }
    }
  }
  if (cleanupFailed) throw new Error('VPS guardian cleanup incomplete; manual recovery required');
  if (failed) throw new Error('VPS guardian session rejected; inspect state before retry');
  return { reason, workerStopped: true, ingressAuthorized: false };
}
