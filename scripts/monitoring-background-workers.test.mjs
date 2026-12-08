import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'vitest';
import { parse } from 'yaml';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const dashboard = async () =>
  JSON.parse(await read('ops/monitoring/grafana/ovranto-background-workers.json'));

test('worker dashboard uses a distinct UID, importable datasource and target-scoped queries', async () => {
  const d = await dashboard();
  assert.equal(d.uid, 'ovranto-background-workers');
  assert.equal(d.panels.length, 14);
  assert.equal(new Set(d.panels.map((p) => p.id)).size, 14);
  assert.ok(d.__inputs.some((v) => v.name === 'DS_PROMETHEUS' && v.pluginId === 'prometheus'));
  assert.deepEqual(
    d.templating.list.map((v) => v.name),
    ['job', 'instance'],
  );
  assert.equal(d.templating.list[0].multi, false);
  assert.equal(d.templating.list[0].includeAll, false);
  for (const panel of d.panels) {
    assert.equal(panel.datasource.uid, '${DS_PROMETHEUS}');
    assert.equal(panel.fieldConfig.defaults.noValue, 'UNKNOWN');
    assert.equal(panel.fieldConfig.defaults.custom.spanNulls, false);
    for (const target of panel.targets) {
      assert.equal(target.datasource.uid, '${DS_PROMETHEUS}');
      assert.match(target.expr, /job="\$job",instance=~"\$instance"/);
      assert.doesNotMatch(target.expr, /\bsum\s*\(|\bor\s+vector\(|clamp_min/);
      assert.match(target.legendFormat, /\{\{job\}\}.*\{\{instance\}\}/);
    }
  }
  assert.equal(d.panels.find((p) => p.title === 'Worker lifecycle phases').type, 'state-timeline');
  assert.match(
    d.panels.find((p) => p.title === 'Mean settled granted wait').targets[0].expr,
    /rate\(gym_api_notification_worker_admission_requests_total.*\[5m\]\) > 0/,
  );
});

test('all dashboard queries are exercised by the existing offline promtool suite', async () => {
  const d = await dashboard();
  const fixture = parse(await read('ops/monitoring/alerts.test.yml'));
  const queries = fixture.tests.find(
    (t) => t.name === 'all dashboard queries preserve missing observations',
  ).promql_expr_test;
  const expected = d.panels.flatMap((p) =>
    p.targets.map((t) => t.expr.replaceAll('$job', 'api').replaceAll('$instance', '.*')),
  );
  assert.deepEqual(
    queries.map((t) => t.expr),
    expected,
  );
  for (const query of queries) assert.deepEqual(query.exp_samples, []);
  const values = fixture.tests.find(
    (t) =>
      t.name === 'dashboard keeps queue replicas separate and omits zero-denominator mean wait',
  ).promql_expr_test;
  for (const query of values) assert.ok(expected.includes(query.expr));
  assert.equal(values.length, 2);
});

test('worker warnings use explicit failure on an available target, without new performance thresholds', async () => {
  const rules = parse(await read('ops/monitoring/alerts.rules.yml'));
  const group = rules.groups.find((g) => g.name === 'gym-notification-queues');
  for (const [name, kind] of [
    ['Lifecycle', 'lifecycle'],
    ['Admission', 'admission'],
  ]) {
    const rule = group.rules.find(
      (r) => r.alert === 'GymNotificationWorker' + name + 'SnapshotFailed',
    );
    assert.ok(rule);
    assert.equal(rule.for, '2m');
    assert.equal(rule.labels.severity, 'warning');
    assert.match(
      rule.expr,
      new RegExp('gym_api_notification_worker_' + kind + '_snapshot_success == 0'),
    );
    assert.match(rule.expr, /and on\(job, instance\) up == 1/);
  }
  assert.equal(group.rules.length, 9);
  assert.doesNotMatch(
    JSON.stringify(group),
    /worker_heartbeat_age_seconds|worker_admission_pending_age_seconds|worker_admission_saturated/,
  );
});
