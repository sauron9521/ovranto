// Validate actual kernel policy, not just a snapshot taken after insertion.
import assert from 'node:assert/strict';
import { connectorPortRules, connectorTable } from './staging-vm-connector-ports.mjs';
const exact = (x, keys) => assert.deepEqual(Object.keys(x).sort(), [...keys].sort());
const match = (left, right) => ({ match: { op: '==', left, right } });
const address = () => ({ payload: { protocol: 'ip', field: 'daddr' } });
export function verifyConnectorPortPolicy(output, uid, edgeIps, egressIps) {
  connectorPortRules(uid, edgeIps, egressIps);
  const rows = JSON.parse(output).nftables.filter((row) => !Object.hasOwn(row, 'metainfo'));
  assert.equal(rows.length, 8);
  function object(row, key) {
    exact(row, [key]);
    const value = { ...row[key] };
    assert.ok(Number.isSafeInteger(value.handle) && value.handle > 0);
    delete value.handle;
    return value;
  }
  assert.deepEqual(object(rows[0], 'table'), { family: 'inet', name: connectorTable });
  assert.deepEqual(object(rows[1], 'chain'), {
    family: 'inet',
    table: connectorTable,
    name: 'output_guard',
    type: 'filter',
    hook: 'output',
    prio: -5,
    policy: 'accept',
  });
  const dns = ['127.0.0.53', '127.0.0.54'];
  const https = egressIps
    .map((x) => x.slice(0, -3))
    .filter((ip) => !dns.includes(ip) && !edgeIps.includes(ip));
  const expected = [
    [dns, 'udp', 53],
    [dns, 'tcp', 53],
    [edgeIps, 'tcp', 7844],
    [edgeIps, 'udp', 7844],
    [https, 'tcp', 443],
    null,
  ];
  for (const [i, rule] of rows.slice(2).entries()) {
    const v = object(rule, 'rule');
    exact(v, ['family', 'table', 'chain', 'expr']);
    assert.equal(v.family, 'inet');
    assert.equal(v.table, connectorTable);
    assert.equal(v.chain, 'output_guard');
    const spec = expected[i],
      expr = v.expr;
    assert.ok(Array.isArray(expr));
    assert.equal(expr.length, spec ? 5 : 3);
    assert.deepEqual(expr[0], match({ meta: { key: 'skuid' } }, uid));
    if (spec) {
      const [ips, protocol, port] = spec;
      exact(expr[1], ['match']);
      const a = expr[1].match;
      exact(a, ['op', 'left', 'right']);
      assert.ok(['==', 'in'].includes(a.op));
      assert.deepEqual(a.left, address());
      exact(a.right, ['set']);
      assert.ok(Array.isArray(a.right.set));
      assert.deepEqual([...a.right.set].sort(), [...ips].sort());
      assert.deepEqual(expr[2], match({ payload: { protocol, field: 'dport' } }, port));
      assert.deepEqual(expr[4], { accept: null });
    } else {
      exact(expr[2], ['reject']);
      if (expr[2].reject !== null) {
        const reject = expr[2].reject;
        exact(reject, ['type', 'expr']);
        assert.equal(reject.type, 'icmpx');
        // Linux UAPI enum nft_reject_inet_code: PORT_UNREACH = 1.
        // nftables 1.0.9 with -nn serializes this exact value numerically.
        assert.ok(reject.expr === 'port-unreachable' || reject.expr === 1);
      }
    }
    const counter = expr[spec ? 3 : 1];
    exact(counter, ['counter']);
    exact(counter.counter, ['packets', 'bytes']);
    for (const n of Object.values(counter.counter)) assert.ok(Number.isSafeInteger(n) && n >= 0);
  }
}
