import { describe, expect, it } from 'vitest';
import { buildDryRun } from './package-retirement-dry-run.mjs';
import { reviewRetention } from './package-retention-review.mjs';
import { packages } from './package-inventory.mjs';
import { canonicalRepository } from './repository-identity.mjs';

const now = Date.parse('2026-12-13T12:00:00Z');
function fixture(shared = false) {
  const releases = [];
  const versions = new Map(packages.map((name) => [name, []]));
  for (let i = 0; i < 2; i++) {
    const era = i === 0 ? 'gym-platform' : 'ovranto';
    const roots = [];
    for (const name of [era, era + '-migrate']) {
      const digest = 'sha256:' + (i === 0 ? 'a' : 'b').repeat(64);
      const ref = 'ghcr.io/sauron9521/' + name + '@' + digest;
      const createdAt = new Date(now - 45 * 86400000).toISOString();
      versions.get(name).push({ id: 1, digest, ref, createdAt, tags: [] });
      roots.push({ ref });
    }
    releases.push({ key: era + '/api/sha-' + 'a'.repeat(40) + '-run-' + (i + 1), roots });
  }
  const refs = releases.flatMap((release) => release.roots.map((root) => root.ref));
  const inventory = {
    repository: canonicalRepository,
    generatedAt: new Date(now - 1000).toISOString(),
    deletionAuthorized: false,
    inventoryComplete: true,
    signedPairVerified: true,
    protectedRefs: releases[1].roots.map((root) => root.ref),
    releaseProtection: { registryMatched: true, protectedRefs: refs, releases },
    packages: [...versions].map(([name, records]) => ({ name, status: 'OK', versions: records })),
  };
  const graph = {
    manifestGraphMatched: true,
    deletionAuthorized: false,
    versionCount: refs.length,
    inspectedCount: refs.length,
    protectedConnectedRefs: refs,
    unexplainedRefs: [],
    unread: [],
    unresolved: [],
    missingRoots: [],
    links: shared ? [{ from: refs[0], to: refs[2], kind: 'subject' }] : [],
  };
  return { inventory, graph, retention: reviewRetention(inventory, graph, now) };
}

describe('PKG04a blocked retirement dry-run', () => {
  it('enumerates exact review IDs without granting deletion eligibility', () => {
    const result = buildDryRun(fixture());
    expect(result.reviewedReleaseCount).toBe(2);
    expect(result.reviewedVersionCount).toBe(4);
    expect(result.retainedVersionCount).toBe(4);
    expect(result.eligibleDeletionCount).toBe(0);
    expect(result.deletionAuthorized).toBe(false);
    expect(result.groups[0].blockers).toContain('LEGACY_CROSS_ERA_RETIREMENT_REQUIRED');
    expect(result.groups[1].blockers).toContain('SIGNED_COMMISSIONING_PAIR');
    for (const group of result.groups) {
      expect(group.versions.every((version) => version.disposition === 'HOLD')).toBe(true);
      expect(group.versions.every((version) => version.versionId === 1)).toBe(true);
    }
  });

  it('deduplicates shared versions and exposes their other release holds', () => {
    const result = buildDryRun(fixture(true));
    expect(result.reviewedVersionCount).toBe(4);
    expect(result.groups[0].blockers).toContain('SHARED_MANIFEST_CLOSURE');
    expect(result.groups[0].versions.some((version) => version.otherReleases.length)).toBe(true);
  });

  it('rejects forged retention decisions and incomplete graph reports', () => {
    const input = fixture();
    input.retention.releases[0].reasons = [];
    expect(() => buildDryRun(input)).toThrow();
    const other = fixture();
    other.graph.manifestGraphMatched = false;
    expect(() => buildDryRun(other)).toThrow();
  });

  it('rejects duplicate IDs and packages outside the reviewed scope', () => {
    const input = fixture();
    const pkg = input.inventory.packages.find((item) => item.versions.length > 0);
    pkg.versions[0].id = 0;
    expect(() => buildDryRun(input)).toThrow();
    const other = fixture();
    other.inventory.packages[0].name = 'gym-api-nestjs';
    expect(() => buildDryRun(other)).toThrow();
    const recovery = fixture();
    recovery.inventory.packages[0].name = 'ovranto-postgres-recovery';
    expect(() => buildDryRun(recovery)).toThrow();
  });
});
