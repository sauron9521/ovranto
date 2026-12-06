import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  connectorPortRules,
  connectorTableSnapshot,
  connectorTable,
} from './staging-vm-connector-ports.mjs';
import { edgeIps, egressIps, verifyBpfAttachment } from './staging-vm-connector-egress.mjs';
test('isolates the dedicated UID by exact address and destination port, no other UID or table affected', () => {
  const rules = connectorPortRules(995, edgeIps, egressIps);
  assert.match(rules, /^create table inet ovranto_vm_connector\n/);
  const lines = rules.split('\n').filter((l) => l.startsWith('add rule'));
  assert.equal(lines.length, 6);
  assert.ok(lines.every((l) => l.includes('meta skuid 995')));
  assert.match(lines[0], /udp dport 53 counter accept$/);
  assert.match(lines[1], /tcp dport 53 counter accept$/);
  assert.match(lines[2], /tcp dport 7844 counter accept$/);
  assert.match(lines[3], /udp dport 7844 counter accept$/);
  assert.match(lines[4], /tcp dport 443 counter accept$/);
  assert.match(lines[5], /meta skuid 995 counter reject$/);
  assert.ok(!rules.includes('172.30.240.'));
  assert.ok(!rules.includes('flush'));
  for (const uid of [0, -1, 1.5, '995', 4294967295])
    assert.throws(() => connectorPortRules(uid, edgeIps, egressIps));
  assert.throws(() => connectorPortRules(995, ['10.0.0.1'], egressIps));
});
test('retains policy and rule order while comparing reject counters independently', () => {
  const rows = [
    { table: { name: connectorTable, family: 'inet', handle: 1 } },
    {
      chain: {
        name: 'output_guard',
        table: connectorTable,
        hook: 'output',
        policy: 'accept',
        handle: 2,
      },
    },
    ...Array.from({ length: 6 }, (_, i) => ({
      rule: {
        table: connectorTable,
        chain: 'output_guard',
        handle: i + 3,
        expr: [{ counter: { packets: i, bytes: 10 } }, { [i === 5 ? 'reject' : 'accept']: null }],
      },
    })),
  ];
  const take = () => connectorTableSnapshot(JSON.stringify({ nftables: rows }));
  const before = take();
  rows.at(-1).rule.expr[0].counter.packets += 2;
  rows.at(-1).rule.handle += 20;
  assert.equal(take().policy, before.policy);
  assert.equal(take().rejectedPackets, before.rejectedPackets + 2);
  rows.at(-1).rule.expr[1] = { accept: null };
  assert.notEqual(take().policy, before.policy);
  rows.pop();
  assert.throws(take);
});

test('requires actual ingress and egress BPF program attachments', () => {
  const programs = [
    { id: 1, attach_type: 'cgroup_inet_ingress' },
    { id: 2, attach_type: 'cgroup_inet_egress' },
  ];
  verifyBpfAttachment(JSON.stringify(programs));
  assert.throws(() => verifyBpfAttachment(JSON.stringify(programs.slice(0, 1))));
  assert.throws(() =>
    verifyBpfAttachment(JSON.stringify([{ ...programs[0], id: 0 }, programs[1]])),
  );
});
