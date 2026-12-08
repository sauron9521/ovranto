// Capacity planning, not permission to deploy or increase replica count.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const capacityKeys = [
  'maxConnections',
  'superuserReserved',
  'reservedConnections',
  'providerReserved',
  'roleConnectionLimit',
  'databaseConnectionLimit',
  'otherConnections',
  'migrationConnections',
  'maintenanceConnections',
  'headroom',
];
const keys = [...capacityKeys, 'apiReplicas', 'apiPoolMax', 'workerConnections'];

function bounded(value, min, max, name) {
  assert.ok(Number.isSafeInteger(value) && value >= min && value <= max, 'Invalid ' + name);
  return value;
}

function usableCapacity(input) {
  for (const key of capacityKeys) {
    const unlimited = key === 'roleConnectionLimit' || key === 'databaseConnectionLimit';
    bounded(input[key], unlimited ? -1 : 0, 1000000, key);
  }
  bounded(input.maxConnections, 1, 1000000, 'maxConnections');
  for (const key of ['migrationConnections', 'maintenanceConnections', 'headroom']) {
    bounded(input[key], 1, 1000000, key);
  }
  const serverUsable =
    input.maxConnections -
    input.superuserReserved -
    input.reservedConnections -
    input.providerReserved;
  assert.ok(serverUsable > 0, 'No usable server capacity');
  return Math.min(
    serverUsable,
    ...[input.roleConnectionLimit, input.databaseConnectionLimit].filter((n) => n !== -1),
  );
}

export function calculateConnectionBudget(input) {
  assert.deepEqual(Object.keys(input).sort(), [...keys].sort(), 'Exact budget fields required');
  const usable = usableCapacity(input);
  bounded(input.apiReplicas, 1, 1000, 'apiReplicas');
  bounded(input.apiPoolMax, 1, 50, 'apiPoolMax');
  bounded(input.workerConnections, 0, 1000000, 'workerConnections');
  const perReplica = input.apiPoolMax + 1; // Dedicated session advisory lock outside Prisma pool.
  const apiConnections = input.apiReplicas * input.apiPoolMax;
  const lockConnections = input.apiReplicas;
  const fixed =
    input.otherConnections +
    input.migrationConnections +
    input.workerConnections +
    input.maintenanceConnections +
    input.headroom;
  const required = apiConnections + lockConnections + fixed;
  const remaining = usable - required;
  return {
    usable,
    apiConnections,
    lockConnections,
    fixed,
    required,
    remaining,
    maximumBudgetedReplicas: Math.max(0, Math.floor((usable - fixed) / perReplica)),
    fits: remaining >= 0,
  };
}

// Explicit role topology for capacity planning only. Legacy plans remain valid.
const roles = ['combined', 'api', 'worker'];

function exactFields(value, expected, label) {
  assert.ok(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    'Invalid ' + label,
  );
  assert.deepEqual(
    Object.keys(value).sort(),
    [...expected].sort(),
    'Exact ' + label + ' fields required',
  );
}

function roleConnections(topology) {
  exactFields(topology, roles, 'role topology');
  const result = {};
  for (const role of roles) {
    const group = topology[role];
    exactFields(group, ['replicas', 'poolMax'], 'role ' + role);
    const replicas = bounded(group.replicas, 0, 1000, role + ' replicas');
    const poolMax = bounded(group.poolMax, 1, 50, role + ' poolMax');
    result[role] = {
      replicas,
      poolConnections: replicas * poolMax,
      // Auth cleanup owns a dedicated session outside Prisma in HTTP roles.
      lockConnections: role === 'worker' ? 0 : replicas,
    };
  }
  const poolConnections = Object.values(result).reduce(
    (sum, role) => sum + role.poolConnections,
    0,
  );
  const lockConnections = Object.values(result).reduce(
    (sum, role) => sum + role.lockConnections,
    0,
  );
  return {
    roles: result,
    poolConnections,
    lockConnections,
    total: poolConnections + lockConnections,
  };
}

export function calculateRoleConnectionBudget(input) {
  exactFields(input, ['version', ...capacityKeys, 'steady', 'overlap'], 'role budget');
  assert.equal(input.version, 2, 'Unsupported role budget version');
  const usable = usableCapacity(input);
  const steady = roleConnections(input.steady);
  const overlap = roleConnections(input.overlap);
  assert.ok(
    steady.roles.combined.replicas + steady.roles.api.replicas > 0,
    'Steady HTTP role required',
  );
  assert.ok(
    steady.roles.combined.replicas === 0 ||
      (steady.roles.api.replicas === 0 && steady.roles.worker.replicas === 0),
    'Combined and split steady roles must not coexist',
  );
  const fixed =
    input.otherConnections +
    input.migrationConnections +
    input.maintenanceConnections +
    input.headroom;
  const steadyRequired = steady.total + fixed;
  const peakRequired = steadyRequired + overlap.total;
  return {
    version: 2,
    usable,
    steady,
    overlap,
    fixed,
    steadyRequired,
    steadyRemaining: usable - steadyRequired,
    peakRequired,
    peakRemaining: usable - peakRequired,
    fits: peakRequired <= usable,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(
      process.argv.length,
      3,
      'Usage: node scripts/database-connection-budget.mjs PLAN.json',
    );
    const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const budget =
      input !== null && typeof input === 'object' && Object.hasOwn(input, 'version')
        ? calculateRoleConnectionBudget(input)
        : calculateConnectionBudget(input);
    console.log(JSON.stringify(budget, null, 2));
    if (!budget.fits) process.exitCode = 1;
  } catch {
    console.error('Invalid or incomplete connection budget');
    process.exitCode = 2;
  }
}
