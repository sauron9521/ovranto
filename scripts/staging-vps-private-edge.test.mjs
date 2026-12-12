import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';
import { homeAppAddresses } from './staging-home-addresses.mjs';

test('VPS origin candidate is manual, private, bounded and does not activate Docker or connector', () => {
  const unit = readFileSync(
    new URL('../infra/services/ovranto-vps-private-edge.service', import.meta.url),
    'utf8',
  );
  assert.match(unit, /^Requisite=docker[.]service$/m);
  assert.match(unit, /^PartOf=docker[.]service$/m);
  assert.doesNotMatch(unit, /^\[Install\]|^Wants=|^Requires=|^BindsTo=|^ExecReload=/m);
  assert.match(unit, /^User=caddy$/m);
  assert.match(unit, /^RuntimeDirectoryMode=0700$/m);
  assert.match(unit, /^StateDirectoryMode=0700$/m);
  assert.match(unit, /^RuntimeMaxSec=3600$/m);
  assert.match(unit, /^Restart=no$/m);
  assert.match(unit, /^ExecStartPre=\+.*staging-vps-private-edge[.]mjs authorize-local$/m);
  assert.match(unit, /^IPAddressDeny=any$/m);
  assert.equal(
    unit.match(/^IPAddressAllow=(.*)$/m)[1],
    Object.values(homeAppAddresses)
      .map((ip) => ip + '/32')
      .join(' '),
  );
  assert.doesNotMatch(unit, /cloudflared|LoadCredential|setfacl/);
});

test('VPS private origin rejects uninstalled code and arbitrary arguments', () => {
  for (const args of [['authorize-local'], ['authorize-local', '/tmp/approval'], ['start']]) {
    const r = spawnSync(process.execPath, ['scripts/staging-vps-private-edge.mjs', ...args], {
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'VPS private origin startup rejected; inspect manually.\n');
  }
});
