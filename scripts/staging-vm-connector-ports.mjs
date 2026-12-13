// Independent UID/port boundary. Never edits the accepted application firewall.
import assert from 'node:assert/strict';
export const connectorTable = 'ovranto_vm_connector';
export const vpsConnectorTable = 'ovranto_vps_connector';
function assertConnectorTable(table) {
  assert.ok([connectorTable, vpsConnectorTable].includes(table));
}
export function connectorPortRules(uid, edgeIps, egressIps, table = connectorTable) {
  assertConnectorTable(table);
  assert.ok(Number.isSafeInteger(uid) && uid > 0 && uid < 4294967295);
  const ips = egressIps.map((ip) => {
    assert.match(ip, /^\d{1,3}(\.\d{1,3}){3}\/32$/);
    return ip.slice(0, -3);
  });
  assert.equal(new Set(ips).size, ips.length);
  assert.equal(new Set(edgeIps).size, edgeIps.length);
  assert.ok(edgeIps.length > 0 && edgeIps.every((ip) => ips.includes(ip)));
  const dns = ['127.0.0.53', '127.0.0.54'];
  assert.ok(dns.every((ip) => ips.includes(ip)));
  const https = ips.filter((ip) => !dns.includes(ip) && !edgeIps.includes(ip));
  assert.ok(https.length > 0);
  const set = (values) => '{ ' + values.join(', ') + ' }';
  const match = `meta skuid ${uid}`;
  return `create table inet ${table}\nadd chain inet ${table} output_guard { type filter hook output priority -5; policy accept; }\nadd rule inet ${table} output_guard ${match} ip daddr ${set(dns)} udp dport 53 counter accept\nadd rule inet ${table} output_guard ${match} ip daddr ${set(dns)} tcp dport 53 counter accept\nadd rule inet ${table} output_guard ${match} ip daddr ${set(edgeIps)} tcp dport 7844 counter accept\nadd rule inet ${table} output_guard ${match} ip daddr ${set(edgeIps)} udp dport 7844 counter accept\nadd rule inet ${table} output_guard ${match} ip daddr ${set(https)} tcp dport 443 counter accept\nadd rule inet ${table} output_guard ${match} counter reject\n`;
}
// Rule handles and packet counts are not policy. Everything else is retained.
export function connectorTableSnapshot(output, table = connectorTable) {
  assertConnectorTable(table);
  const { nftables } = JSON.parse(output);
  assert.ok(Array.isArray(nftables));
  const rows = nftables.filter((row) => !row.metainfo);
  assert.equal(rows.length, 8);
  assert.equal(rows[0].table?.family, 'inet');
  assert.equal(rows[0].table?.name, table);
  assert.equal(rows[1].chain?.name, 'output_guard');
  assert.equal(rows[1].chain?.table, table);
  assert.equal(rows[1].chain?.hook, 'output');
  assert.equal(rows[1].chain?.policy, 'accept');
  const rules = rows.slice(2);
  for (const row of rules) {
    assert.equal(row.rule?.table, table);
    assert.equal(row.rule?.chain, 'output_guard');
  }
  const counter = rules.at(-1).rule.expr.find((e) => e.counter)?.counter;
  assert.ok(Number.isSafeInteger(counter?.packets) && counter.packets >= 0);
  const stable = structuredClone(rows);
  for (const row of stable) {
    const item = Object.values(row)[0];
    delete item.handle;
    for (const e of item.expr ?? []) {
      if (Object.hasOwn(e, 'counter')) e.counter = null;
    }
  }
  return { policy: JSON.stringify(stable), rejectedPackets: counter.packets };
}
