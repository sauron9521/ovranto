import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';

test('VPS worker candidate remains hard-blocked, static, bounded and dependent on Guardian', () => {
  const unit = readFileSync(
    new URL('../infra/services/ovranto-vps-connector.service', import.meta.url),
    'utf8',
  );
  assert.match(
    unit,
    /^Requisite=ovranto-vps-connector-guardian.service ovranto-vps-private-edge.service docker.service$/m,
  );
  assert.match(
    unit,
    /^After=ovranto-vps-connector-guardian.service ovranto-vps-private-edge.service docker.service$/m,
  );
  assert.match(unit, /^BindsTo=ovranto-vps-connector-guardian.service$/m);
  assert.match(
    unit,
    /^PartOf=ovranto-vps-connector-guardian.service ovranto-vps-private-edge.service docker.service$/m,
  );
  assert.match(unit, /^ExecStartPre=\/usr\/bin\/false$/m);
  assert.match(unit, /^ExecStartPre=\+.*staging-vps-worker-gate.mjs worker-gate$/m);
  assert.ok(unit.indexOf('ExecStartPre=/usr/bin/false') < unit.indexOf('ExecStartPre=+'));
  assert.match(unit, /^User=ovranto-tunnel$/m);
  assert.match(unit, /^RuntimeMaxSec=780$/m);
  assert.match(unit, /^Restart=no$/m);
  assert.match(unit, /^IPAddressDeny=any$/m);
  assert.match(unit, /^KillMode=control-group$/m);
  assert.doesNotMatch(unit, /^\[Install\]|^Wants=/m);
});
test('worker gate refuses untrusted checkout and arbitrary arguments', () => {
  for (const args of [['worker-gate'], ['worker-gate', '/tmp/approval'], ['start']]) {
    const result = spawnSync(process.execPath, ['scripts/staging-vps-worker-gate.mjs', ...args], {
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'VPS worker admission rejected; inspect state manually.\n');
  }
});
