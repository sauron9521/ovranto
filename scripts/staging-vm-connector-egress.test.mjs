import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  egressIps,
  probeCommands,
  sandboxArgs,
  verifyCandidateUnit,
} from './staging-vm-connector-egress.mjs';
const unit = readFileSync(
  new URL('../infra/services/ovranto-vm-lab-connector.service', import.meta.url),
  'utf8',
);
test('candidate service is deliberately non-activatable, manually bounded and uses systemd credential', () => {
  verifyCandidateUnit(unit);
  for (const changed of [
    unit.replace('ExecStartPre=/usr/bin/false', 'ExecStartPre=/usr/bin/true'),
    unit.replace('RuntimeMaxSec=900', 'RuntimeMaxSec=infinity'),
    unit.replace('IPAddressDeny=any', 'IPAddressDeny=none'),
    unit + '\n[Install]\nWantedBy=multi-user.target\n',
    unit.replace('127.0.0.53/32', '127.0.0.0/8'),
    unit + '\nExecStartPost=/usr/bin/true\n',
    unit + '\nEnvironmentFile=/tmp/other\n',
    unit + '\n[Service]\nUser=root\n',
    unit + '\nLoadCredential=other:/tmp/other\n',
    unit.replace('Type=exec', 'Type=simple'),
    unit.replace('TimeoutStopSec=15s', 'TimeoutStopSec=infinity'),
    unit.replace('PartOf=', 'Wants='),
    unit.replace('ExecStartPre=/usr/bin/false', 'ExecStartPre=/usr/bin/false\\\n# comment\n true'),
    unit.replace('ExecStartPre=', ' ExecStartPre='),
    unit.replace('ExecStartPre=', 'ExecStartPre=\r'),
  ])
    assert.throws(() => verifyCandidateUnit(changed));
});
test('egress preflight samples fixed destinations in matching sandbox without secret or tunnel invocation', () => {
  const probes = probeCommands('fixture');
  assert.equal(probes.length, 6);
  assert.equal(egressIps.length, 30);
  assert.equal(new Set(egressIps).size, 30);
  assert.equal(probes.filter((p) => p.denial).length, 2);
  for (const p of probes) {
    const a = sandboxArgs(p.args);
    assert.ok(a.includes('--property=IPAddressDeny=any'));
    assert.ok(a.includes('--property=IPAddressAllow=' + egressIps.join(' ')));
    assert.ok(a.includes('--property=CapabilityBoundingSet='));
    assert.ok(a.includes('--property=User=ovranto-tunnel'));
    assert.ok(!a.some((s) => s.includes('token') || s.includes('cloudflared')));
  }
  for (const name of ['', 'https://fixture', 'fixture/other', 'fixture.example'])
    assert.throws(() => probeCommands(name));
});
