// PKG03: release-level retention review only. Never authorize deletion.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertRepositoryContext, canonicalRepository } from './repository-identity.mjs';

export const retentionPolicy = Object.freeze({ fullStackMinimum: 5, minimumAgeDays: 30 });
const day = 24 * 60 * 60 * 1000;

export function reviewRetention(inventory, graph, now = Date.now()) {
  assert.ok(Number.isFinite(now));
  assert.equal(inventory.inventoryComplete, true);
  assert.equal(inventory.signedPairVerified, true);
  assert.equal(inventory.releaseProtection.registryMatched, true);
  assert.equal(graph.manifestGraphMatched, true);
  assert.equal(graph.deletionAuthorized, false);
  assert.deepEqual(graph.unread, []);
  assert.deepEqual(graph.unresolved, []);
  assert.deepEqual(graph.missingRoots, []);

  const versions = new Map();
  for (const pkg of inventory.packages) {
    assert.equal(pkg.status, 'OK');
    for (const version of pkg.versions) {
      assert.ok(!versions.has(version.ref));
      const time = Date.parse(version.createdAt);
      assert.ok(Number.isFinite(time) && time <= now);
      versions.set(version.ref, time);
    }
  }
  assert.equal(graph.versionCount, versions.size);
  assert.equal(graph.inspectedCount, versions.size);
  const neighbors = new Map([...versions.keys()].map((ref) => [ref, new Set()]));
  for (const { from, to } of graph.links) {
    assert.ok(neighbors.has(from) && neighbors.has(to));
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
  }

  const releases = inventory.releaseProtection.releases;
  assert.ok(Array.isArray(releases) && releases.length > 0);
  const keys = new Set();
  const allRoots = new Set();
  const commissioning = new Set(inventory.protectedRefs);
  const groups = releases.map(({ key, roots }) => {
    assert.match(key, /^(ovranto|gym-platform)\/(api|full-stack)\/sha-[a-f0-9]{40}-run-[0-9]+$/);
    assert.ok(!keys.has(key));
    keys.add(key);
    const [era, profile] = key.split('/');
    assert.equal(roots.length, profile === 'full-stack' ? 6 : 2);
    const rootRefs = roots.map((root) => root.ref);
    for (const ref of rootRefs) {
      assert.ok(versions.has(ref) && !allRoots.has(ref));
      allRoots.add(ref);
    }
    const connected = new Set(rootRefs);
    const queue = [...connected];
    for (let i = 0; i < queue.length; i++) {
      for (const next of neighbors.get(queue[i])) {
        if (connected.has(next)) continue;
        connected.add(next);
        queue.push(next);
      }
    }
    const created = Math.max(...rootRefs.map((ref) => versions.get(ref)));
    return {
      key,
      era,
      profile,
      newestRootCreatedAt: new Date(created).toISOString(),
      ageDays: Math.floor((now - created) / day),
      commissioning: rootRefs.some((ref) => commissioning.has(ref)),
      rootRefs,
      connectedRefs: [...connected].sort(),
    };
  });
  assert.deepEqual([...allRoots].sort(), [...inventory.releaseProtection.protectedRefs].sort());
  assert.ok([...commissioning].every((ref) => allRoots.has(ref)));
  const connectedUnion = new Set(groups.flatMap((group) => group.connectedRefs));
  assert.deepEqual([...connectedUnion].sort(), [...graph.protectedConnectedRefs].sort());
  const unexplained = [...versions.keys()].filter((ref) => !connectedUnion.has(ref));
  assert.deepEqual(unexplained.sort(), [...graph.unexplainedRefs].sort());

  const fullStack = groups
    .filter((group) => group.profile === 'full-stack')
    .sort((a, b) => b.newestRootCreatedAt.localeCompare(a.newestRootCreatedAt));
  // Keep ties at the retention boundary, rather than inventing an ordering.
  const cutoff = fullStack[retentionPolicy.fullStackMinimum - 1]?.newestRootCreatedAt;
  const references = new Map();
  for (const group of groups) {
    for (const ref of group.connectedRefs) {
      references.set(ref, (references.get(ref) ?? 0) + 1);
    }
  }
  const decisions = groups.map((group) => {
    const reasons = ['REGISTERED_ROOT_HOLD'];
    if (group.commissioning) reasons.push('SIGNED_COMMISSIONING_PAIR');
    if (group.profile === 'full-stack' && (!cutoff || group.newestRootCreatedAt >= cutoff)) {
      reasons.push('LATEST_FULL_STACK_WINDOW');
    }
    if (group.ageDays < retentionPolicy.minimumAgeDays) reasons.push('MINIMUM_AGE_WINDOW');
    const retirementReview = [];
    if (group.era === 'gym-platform') retirementReview.push('LEGACY_NAMESPACE');
    if (group.profile === 'api') retirementReview.push('API_ONLY_PUBLICATION');
    if (
      group.ageDays >= retentionPolicy.minimumAgeDays &&
      !reasons.includes('LATEST_FULL_STACK_WINDOW') &&
      !group.commissioning
    ) {
      retirementReview.push('OUTSIDE_BASELINE_RETENTION');
    }
    return {
      ...group,
      sharedVersionCount: group.connectedRefs.filter((ref) => references.get(ref) > 1).length,
      reasons,
      retirementReview,
      disposition: 'HOLD',
    };
  });
  return {
    schemaVersion: 1,
    generatedAt: new Date(now).toISOString(),
    policy: retentionPolicy,
    releaseCount: decisions.length,
    protectedVersionCount: connectedUnion.size,
    unexplainedRefs: unexplained,
    releases: decisions,
    referrersApiVerified: false,
    blobReachabilityVerified: false,
    liveConsumersVerified: false,
    deletionAuthorized: false,
    eligibleDeletionCount: 0,
  };
}

function main() {
  assert.equal(assertRepositoryContext(process.env), canonicalRepository);
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(
    process.env.GITHUB_WORKFLOW_REF,
    canonicalRepository + '/.github/workflows/package-inventory.yml@refs/heads/main',
  );
  const inventory = JSON.parse(readFileSync('package-inventory.json', 'utf8'));
  const graph = JSON.parse(readFileSync('package-manifest-graph.json', 'utf8'));
  assert.equal(inventory.repository, canonicalRepository);
  const report = reviewRetention(inventory, graph);
  writeFileSync('package-retention-review.json', JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      releaseCount: report.releaseCount,
      protectedVersionCount: report.protectedVersionCount,
      retirementReviewCount: report.releases.filter((group) => group.retirementReview.length > 0)
        .length,
      eligibleDeletionCount: report.eligibleDeletionCount,
      deletionAuthorized: false,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    console.error('Retention review unavailable; cleanup remains blocked.');
    process.exitCode = 1;
  }
}
