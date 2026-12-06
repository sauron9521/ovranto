import assert from 'node:assert/strict';
import { test } from 'vitest';
import { connectorTable } from './staging-vm-connector-ports.mjs';
import { edgeIps, egressIps } from './staging-vm-connector-egress.mjs';
import { verifyConnectorPortPolicy } from './staging-vm-live-connector-policy.mjs';
const match = (left, right) => ({ match: { op: '==', left, right } });
function rows() {
  const dns = ['127.0.0.53', '127.0.0.54'];
  const https = egressIps
    .map((x) => x.slice(0, -3))
    .filter((ip) => !dns.includes(ip) && !edgeIps.includes(ip));
  const specs = [
    [dns, 'udp', 53],
    [dns, 'tcp', 53],
    [edgeIps, 'tcp', 7844],
    [edgeIps, 'udp', 7844],
    [https, 'tcp', 443],
    null,
  ];
  return [
    { metainfo: { json_schema_version: 1 } },
    { table: { family: 'inet', name: connectorTable, handle: 1 } },
    {
      chain: {
        family: 'inet',
        table: connectorTable,
        name: 'output_guard',
        type: 'filter',
        hook: 'output',
        prio: -5,
        policy: 'accept',
        handle: 2,
      },
    },
    ...specs.map((spec, i) => ({
      rule: {
        family: 'inet',
        table: connectorTable,
        chain: 'output_guard',
        handle: i + 3,
        expr: [
          match({ meta: { key: 'skuid' } }, 995),
          ...(spec
            ? [
                match({ payload: { protocol: 'ip', field: 'daddr' } }, { set: [...spec[0]] }),
                match({ payload: { protocol: spec[1], field: 'dport' } }, spec[2]),
              ]
            : []),
          { counter: { packets: i, bytes: 0 } },
          spec ? { accept: null } : { reject: null },
        ],
      },
    })),
  ];
}
const verify = (r) =>
  verifyConnectorPortPolicy(JSON.stringify({ nftables: r }), 995, edgeIps, egressIps);
test('checks exact six UID, address, protocol, port and verdict rules; accepts counter changes and set order', () => {
  const r = rows();
  verify(r);
  r[3].rule.expr[1].match.right.set.reverse();
  r[3].rule.expr[1].match.op = 'in';
  r[3].rule.expr[3].counter.packets++;
  r[8].rule.expr[2].reject = { type: 'icmpx', expr: 'port-unreachable' };
  verify(r);
});
test('refuses substituted table, priority, UID, destination, protocol, port, order, verdict or added rule', () => {
  for (const mutate of [
    (r) => (r[1].table.name = 'other'),
    (r) => (r[2].chain.prio = 0),
    (r) => (r[2].chain.policy = 'drop'),
    (r) => (r[3].rule.expr[0].match.right = 0),
    (r) => r[3].rule.expr[1].match.right.set.push('8.8.8.8'),
    (r) => (r[3].rule.expr[1].match.op = '!='),
    (r) => (r[3].rule.expr[2].match.left.payload.protocol = 'tcp'),
    (r) => (r[3].rule.expr[2].match.right = 443),
    (r) => ([r[3], r[4]] = [r[4], r[3]]),
    (r) => (r[8].rule.expr[2] = { accept: null }),
    (r) => r[3].rule.expr.push({ accept: null }),
    (r) => r.push(r[8]),
    (r) => r.pop(),
  ]) {
    const r = rows();
    mutate(r);
    assert.throws(() => verify(r));
  }
});

test('accepts the observed nftables 1.0.9 numeric ICMPX port-unreachable encoding only', () => {
  const r = rows();
  r[8].rule.expr[2].reject = { type: 'icmpx', expr: 1 };
  verify(r);
  for (const expr of [0, 2, 3, 4, -1, '1', 'host-unreachable', null, true]) {
    r[8].rule.expr[2].reject = { type: 'icmpx', expr };
    assert.throws(() => verify(r));
  }
  for (const reject of [
    { type: 'icmp', expr: 1 },
    { type: 'tcp reset', expr: 1 },
    { type: 'icmpx', expr: 1, extra: true },
  ]) {
    r[8].rule.expr[2].reject = reject;
    assert.throws(() => verify(r));
  }
});
