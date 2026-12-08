import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import {
  calculateConnectionBudget,
  calculateRoleConnectionBudget,
} from './database-connection-budget.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const example = JSON.parse(read('ops/database/connection-budget.example.json'));

test('counts every process allowance and a dedicated lock per API replica', () => {
  assert.deepEqual(calculateConnectionBudget(example), {
    usable: 97,
    apiConnections: 10,
    lockConnections: 1,
    fixed: 20,
    required: 31,
    remaining: 66,
    maximumBudgetedReplicas: 7,
    fits: true,
  });
  const two = calculateConnectionBudget({ ...example, apiReplicas: 2 });
  assert.equal(two.required, 42);
  assert.equal(two.lockConnections, 2);
});
test('uses the most restrictive server, role or database limit and rejects overcommit', () => {
  const r = calculateConnectionBudget({
    ...example,
    roleConnectionLimit: 40,
    databaseConnectionLimit: 30,
  });
  assert.equal(r.usable, 30);
  assert.equal(r.remaining, -1);
  assert.equal(r.fits, false);
  assert.equal(r.maximumBudgetedReplicas, 0);
  const exact = calculateConnectionBudget({ ...example, roleConnectionLimit: 31 });
  assert.equal(exact.remaining, 0);
  assert.equal(exact.fits, true);
  assert.equal(
    calculateConnectionBudget({ ...example, providerReserved: 10, otherConnections: 5 }).remaining,
    51,
  );
});
test('rejects incomplete or unsafe inputs; reservations are never implicitly zero', () => {
  for (const invalid of [
    { ...example, apiPoolMax: 51 },
    { ...example, apiReplicas: 0 },
    { ...example, apiPoolMax: '10' },
    { ...example, headroom: 0 },
    { ...example, migrationConnections: 0 },
    { ...example, maintenanceConnections: 0 },
    { ...example, roleConnectionLimit: -2 },
    { ...example, maxConnections: 3 },
    { ...example, providerReserved: 100 },
    { ...example, otherConnections: 1.2 },
    { ...example, extra: 1 },
    Object.fromEntries(Object.entries(example).filter(([key]) => key !== 'workerConnections')),
  ])
    assert.throws(() => calculateConnectionBudget(invalid));
});
test('local rehearsal observes aggregate counts only and uses actual server limits', () => {
  const script = read('scripts/full-stack-connection-budget.mjs');
  assert.match(script, /current_setting\('max_connections'\)/);
  assert.match(script, /rolconnlimit/);
  assert.match(script, /datconnlimit/);
  assert.match(script, /pg_stat_activity/);
  assert.match(script, /backend_type='client backend'/);
  assert.doesNotMatch(script, /client_addr|query_start|pg_stat_activity\.query/);
  assert.match(
    read('scripts/full-stack-rehearsal.mjs'),
    /probeConnectionBudget\(\{ project, output, config \}\)/,
  );
});

const roleExample = JSON.parse(read('ops/database/role-connection-budget.example.json'));

test('budgets independent API and worker pools and overlapping combined process', () => {
  const result = calculateRoleConnectionBudget(roleExample);
  assert.equal(result.usable, 97);
  assert.deepEqual(result.steady.roles.api, {
    replicas: 2,
    poolConnections: 20,
    lockConnections: 2,
  });
  assert.deepEqual(result.steady.roles.worker, {
    replicas: 1,
    poolConnections: 5,
    lockConnections: 0,
  });
  assert.equal(result.overlap.total, 11);
  assert.equal(result.fixed, 15);
  assert.equal(result.steadyRequired, 42);
  assert.equal(result.steadyRemaining, 55);
  assert.equal(result.peakRequired, 53);
  assert.equal(result.peakRemaining, 44);
  assert.equal(result.fits, true);
});

test('counts overlapping API and worker pools at their own old pool sizes', () => {
  const result = calculateRoleConnectionBudget({
    ...roleExample,
    overlap: {
      combined: { replicas: 0, poolMax: 10 },
      api: { replicas: 1, poolMax: 6 },
      worker: { replicas: 2, poolMax: 4 },
    },
  });
  assert.equal(result.overlap.poolConnections, 14);
  assert.equal(result.overlap.lockConnections, 1);
  assert.equal(result.peakRequired, 57);
});

test('single combined topology preserves the existing per-HTTP-process pool and lock rule', () => {
  const zero = { replicas: 0, poolMax: 10 };
  const result = calculateRoleConnectionBudget({
    ...roleExample,
    steady: { combined: { replicas: 1, poolMax: 10 }, api: zero, worker: zero },
    overlap: { combined: zero, api: zero, worker: zero },
  });
  assert.equal(result.steadyRequired, 26);
  assert.equal(result.peakRequired, 26);
  assert.equal(result.steady.lockConnections, 1);
});

test('rejects peak overcommit even if steady topology fits, with explicit server reservations', () => {
  const result = calculateRoleConnectionBudget({
    ...roleExample,
    roleConnectionLimit: 49,
    databaseConnectionLimit: 50,
    reservedConnections: 2,
    providerReserved: 5,
    otherConnections: 1,
  });
  assert.equal(result.usable, 49);
  assert.equal(result.steadyRemaining, 6);
  assert.equal(result.peakRemaining, -5);
  assert.equal(result.fits, false);
  assert.equal(
    calculateRoleConnectionBudget({ ...roleExample, roleConnectionLimit: 53 }).fits,
    true,
  );
  assert.equal(
    calculateRoleConnectionBudget({ ...roleExample, databaseConnectionLimit: 52 }).fits,
    false,
  );
  assert.equal(calculateRoleConnectionBudget({ ...roleExample, providerReserved: 45 }).fits, false);
});

test('requires complete explicit role and overlap counts, no mixed steady ownership or implicit reserve', () => {
  const steady = roleExample.steady;
  const overlap = roleExample.overlap;
  for (const invalid of [
    { ...roleExample, version: 3 },
    { ...roleExample, overlap: undefined },
    { ...roleExample, overlap: { api: overlap.api, worker: overlap.worker } },
    { ...roleExample, overlap: { ...overlap, worker: { replicas: -1, poolMax: 5 } } },
    { ...roleExample, overlap: { ...overlap, api: { replicas: 0, poolMax: 0 } } },
    { ...roleExample, steady: { ...steady, combined: { replicas: 1, poolMax: 10 } } },
    { ...roleExample, steady: { ...steady, api: { replicas: 0, poolMax: 10 } } },
    { ...roleExample, steady: { ...steady, worker: { replicas: 1, poolMax: 51 } } },
    { ...roleExample, steady: { ...steady, worker: { replicas: '1', poolMax: 5 } } },
    { ...roleExample, migrationConnections: 0 },
    { ...roleExample, headroom: 0 },
    { ...roleExample, roleConnectionLimit: -2 },
    { ...roleExample, providerReserved: 100 },
    { ...roleExample, workerConnections: 5 },
    { ...roleExample, steady: { ...steady, worker: { ...steady.worker, url: 'private' } } },
  ])
    assert.throws(() => calculateRoleConnectionBudget(invalid));
});

test('CLI preserves legacy output and refuses over-budget or malformed v2 plans without raw input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-budget-'));
  const run = (input) => {
    const path = join(dir, 'plan.json');
    writeFileSync(path, JSON.stringify(input));
    return spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./database-connection-budget.mjs', import.meta.url)), path],
      { encoding: 'utf8' },
    );
  };
  try {
    const legacy = run(example);
    assert.equal(legacy.status, 0);
    assert.deepEqual(JSON.parse(legacy.stdout), calculateConnectionBudget(example));
    const good = run(roleExample);
    assert.equal(good.status, 0);
    assert.deepEqual(JSON.parse(good.stdout), calculateRoleConnectionBudget(roleExample));
    const exceeded = run({ ...roleExample, roleConnectionLimit: 52 });
    assert.equal(exceeded.status, 1);
    assert.equal(JSON.parse(exceeded.stdout).fits, false);
    const invalid = run({ ...roleExample, unexpected: 'private-input' });
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, '');
    assert.equal(invalid.stderr.trim(), 'Invalid or incomplete connection budget');
    assert.doesNotMatch(invalid.stderr, /private-input/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
