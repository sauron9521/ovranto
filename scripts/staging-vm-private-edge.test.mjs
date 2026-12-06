import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { homeAppAddresses } from './staging-home-addresses.mjs';

test('VM private edge is manual, non-root, bounded and does not start Docker or publish a TCP edge', () => {
  const unit = readFileSync(
    new URL('../infra/services/ovranto-vm-lab-private-edge.service', import.meta.url),
    'utf8',
  );
  assert.match(unit, /^Requisite=docker\.service$/m);
  assert.doesNotMatch(unit, /^\[Install\]|^WantedBy=|^Requires=|^Wants=|^BindsTo=|^ExecReload=/m);
  assert.match(unit, /^User=caddy$/m);
  assert.match(unit, /^Restart=no$/m);
  assert.match(unit, /^RuntimeMaxSec=3600$/m);
  assert.match(unit, /^RuntimeDirectory=ovranto-staging-home-edge$/m);
  assert.match(unit, /^RuntimeDirectoryMode=0700$/m);
  assert.match(unit, /^StateDirectoryMode=0700$/m);
  assert.match(
    unit,
    /^ExecStartPre=\+\/usr\/local\/bin\/node .*staging-vm-private-edge\.mjs authorize-local$/m,
  );
  assert.match(unit, /^IPAddressDeny=any$/m);
  assert.equal(
    unit.match(/^IPAddressAllow=(.*)$/m)[1],
    Object.values(homeAppAddresses)
      .map((ip) => ip + '/32')
      .join(' '),
  );
  const config = readFileSync(
    new URL('../infra/proxy/Caddyfile.staging-home', import.meta.url),
    'utf8',
  );
  assert.match(config, /default_bind unix\/\/run\/ovranto-staging-home-edge\/origin\.sock\|0200/);
});
