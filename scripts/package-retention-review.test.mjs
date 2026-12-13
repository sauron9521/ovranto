import { describe, expect, it } from 'vitest';
import { reviewRetention } from './package-retention-review.mjs';

const now = Date.parse('2026-12-13T00:00:00Z');
function fixture() {
  const releases = [];
  const versions = [];
  const links = [];
  for (let i = 0; i < 7; i++) {
    const profile = i === 6 ? 'api' : 'full-stack';
    const era = i === 0 || i === 6 ? 'gym-platform' : 'ovranto';
    const roots = [];
    for (let j = 0; j < (profile === 'api' ? 2 : 6); j++) {
      const ref = 'root-' + i + '-' + j;
      const child = ref + '-child';
      roots.push({ ref });
      const createdAt = new Date(now - (50 - i * 8) * 86400000).toISOString();
      versions.push({ ref, createdAt }, { ref: child, createdAt });
      links.push({ from: ref, to: child, kind: 'index-child' });
    }
    releases.push({ key: era + '/' + profile + '/sha-' + 'a'.repeat(40) + '-run-' + i, roots });
  }
  return {
    inventory: {
      inventoryComplete: true,
      signedPairVerified: true,
      protectedRefs: releases[0].roots.map((root) => root.ref),
      releaseProtection: {
        registryMatched: true,
        protectedRefs: releases.flatMap((release) => release.roots.map((root) => root.ref)),
        releases,
      },
      packages: [{ status: 'OK', versions }],
    },
    graph: {
      manifestGraphMatched: true,
      deletionAuthorized: false,
      versionCount: versions.length,
      inspectedCount: versions.length,
      protectedConnectedRefs: versions.map((version) => version.ref),
      unexplainedRefs: [],
      unread: [],
      unresolved: [],
      missingRoots: [],
      links,
    },
  };
}

describe('PKG03 release retention review', () => {
  it('keeps commissioning even outside the latest five and never authorizes deletion', () => {
    const { inventory, graph } = fixture();
    const report = reviewRetention(inventory, graph, now);
    expect(
      report.releases.filter((group) => group.reasons.includes('LATEST_FULL_STACK_WINDOW')),
    ).toHaveLength(5);
    expect(report.releases[0].reasons).toContain('SIGNED_COMMISSIONING_PAIR');
    expect(report.releases[0].reasons).not.toContain('LATEST_FULL_STACK_WINDOW');
    expect(report.releases.every((group) => group.disposition === 'HOLD')).toBe(true);
    expect(report.eligibleDeletionCount).toBe(0);
    expect(report.deletionAuthorized).toBe(false);
  });

  it('identifies legacy and API-only review without treating them as deletion candidates', () => {
    const { inventory, graph } = fixture();
    const report = reviewRetention(inventory, graph, now);
    expect(report.releases[6].retirementReview).toContain('API_ONLY_PUBLICATION');
    expect(report.releases[6].retirementReview).toContain('LEGACY_NAMESPACE');
    expect(report.releases[6].disposition).toBe('HOLD');
  });

  it('identifies shared dependency closure', () => {
    const { inventory, graph } = fixture();
    graph.links.push({ from: 'root-0-0', to: 'root-1-0', kind: 'subject' });
    const report = reviewRetention(inventory, graph, now);
    expect(report.releases[0].sharedVersionCount).toBeGreaterThan(0);
    expect(report.releases[1].sharedVersionCount).toBeGreaterThan(0);
  });

  it('rejects incomplete or inconsistent evidence', () => {
    const { inventory, graph } = fixture();
    expect(() => reviewRetention(inventory, { ...graph, inspectedCount: 0 }, now)).toThrow();
    expect(() => reviewRetention(inventory, { ...graph, unresolved: [{}] }, now)).toThrow();
    expect(() =>
      reviewRetention({ ...inventory, signedPairVerified: false }, graph, now),
    ).toThrow();
    graph.protectedConnectedRefs.pop();
    expect(() => reviewRetention(inventory, graph, now)).toThrow();
  });
});
