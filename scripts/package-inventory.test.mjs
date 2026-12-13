import { describe, expect, it } from 'vitest';
import {
  classifyVersions,
  collectInventory,
  packages,
  projectVersions,
} from './package-inventory.mjs';

const name = 'ovranto-full-stack-runtime';
const now = Date.parse('2026-12-13T00:00:00Z');
const digest = (n) => 'sha256:' + n.repeat(64);
const version = (id, n, tags = [], date = '2026-10-01T00:00:00Z') => ({
  id,
  name: digest(n),
  created_at: date,
  updated_at: date,
  metadata: { package_type: 'container', container: { tags } },
});
const ref = (n) => 'ghcr.io/sauron9521/' + name + '@' + digest(n);

describe('PKG01 read-only package inventory', () => {
  it('includes only the 16 OVRANTO package names, not the standalone API repository', () => {
    expect(packages).toHaveLength(16);
    expect(new Set(packages).size).toBe(16);
    expect(packages).not.toContain('gym-api-nestjs');
    expect(packages).not.toContain('gym-api-nestjs-migrate');
  });

  it('projects every page and never treats an untagged version as disposable', () => {
    const versions = projectVersions(name, [
      [version(1, 'a', ['sha-release'])],
      [version(2, 'b'), version(3, 'c', ['sha256-' + 'a'.repeat(64) + '.sig'])],
    ]);
    const reviews = classifyVersions(name, versions, new Set([ref('a')]), now).map((v) => v.review);
    expect(reviews).toEqual([
      'KEEP_SIGNED_PAIR',
      'HOLD_POSSIBLE_OCI_DEPENDENCY',
      'HOLD_POSSIBLE_OCI_DEPENDENCY',
    ]);
  });

  it('rejects invalid and duplicate version data', () => {
    expect(() => projectVersions(name, {})).toThrow();
    expect(() => projectVersions(name, [[version(1, 'a'), version(1, 'b')]])).toThrow();
    expect(() => projectVersions(name, [[version(1, 'a'), version(2, 'a')]])).toThrow();
    expect(() =>
      projectVersions(name, [[version(1, 'a', ['latest']), version(2, 'b', ['latest'])]]),
    ).toThrow();
    expect(() => projectVersions(name, [[version(1, 'x')]])).toThrow();
    expect(() => projectVersions('gym-api-nestjs', [[]])).toThrow();
  });

  it('never reports authorization even for an old tagged version', () => {
    const report = collectInventory(
      (packageName) => (packageName === name ? [[version(1, 'a', ['old'])]] : [[]]),
      new Set(),
      now,
    );
    expect(report.inventoryComplete).toBe(true);
    expect(report.packages.find((p) => p.name === name).versions[0].review).toBe('REVIEW_AGE');
    expect(report.deletionAuthorized).toBe(false);
  });

  it('marks incomplete API reads and missing protected digests separately', () => {
    const report = collectInventory(
      (packageName) => {
        if (packageName === name) throw new Error('403');
        return [[]];
      },
      new Set([ref('a')]),
      now,
    );
    expect(report.packages.find((p) => p.name === name)).toEqual({
      name,
      status: 'INVENTORY_UNAVAILABLE',
    });
    expect(report.missingProtected).toEqual([ref('a')]);
    expect(report.inventoryComplete).toBe(false);
    expect(report.deletionAuthorized).toBe(false);
  });
});
