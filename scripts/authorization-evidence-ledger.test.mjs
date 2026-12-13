import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('authorization evidence ledger reconciles every contract alias and excluded metrics route', () => {
  const ledger = read('docs/api/authorization-evidence-ledger.md');
  const contract = JSON.parse(read('apps/api/openapi/openapi.json'));
  const expected = new Map(
    Object.entries(contract.paths).flatMap(([path, operations]) =>
      Object.entries(operations).map(([method, op]) => [
        method.toUpperCase() + ' ' + path,
        op.operationId,
      ]),
    ),
  );
  expected.set('GET /internal/metrics', 'excluded');
  const sources = new Map();
  const sourceSection = ledger.split('## Evidence sources')[1].split('## Method/path ledger')[0];
  for (const match of sourceSection.matchAll(/^- \*\*([a-z-]+)\*\*: (.+)$/gm)) {
    const paths = [...match[2].matchAll(/`([^`]+)`/g)].map((entry) => entry[1]);
    assert(paths.length > 0, match[1]);
    for (const path of paths) assert(existsSync(new URL('apps/api/test/' + path, root)), path);
    assert(!sources.has(match[1]), match[1]);
    sources.set(match[1], paths);
  }
  const actual = new Map();
  const used = new Set();
  let rows = 0;
  for (const line of ledger
    .split('\n')
    .filter((line) => /^\|\s*`(?:GET|POST|PATCH|DELETE|PUT) /.test(line))) {
    const [neutral, alias, operation, group, level] = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replace(/^`|`$/g, ''));
    assert(sources.has(group), group);
    used.add(group);
    assert(['dual-suite', 'selected-rehearsal', 'baseline-reference'].includes(level), level);
    assert(!actual.has(neutral), neutral);
    actual.set(neutral, operation);
    if (alias !== '—') {
      const [method, path] = neutral.split(' ');
      assert.equal(alias, method + ' /v1' + path);
      assert(!actual.has(alias), alias);
      actual.set(alias, operation + '_v1');
    }
    rows++;
  }
  assert.equal(rows, 143);
  assert.equal(expected.size, 283);
  assert.deepEqual(actual, expected);
  assert.deepEqual(used, new Set(sources.keys()));
});
