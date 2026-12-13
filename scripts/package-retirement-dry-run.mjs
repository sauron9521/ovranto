// PKG04a: blocked retirement dry-run, with no registry mutation path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { reviewRetention } from './package-retention-review.mjs';
import { packages } from './package-inventory.mjs';
import { assertRepositoryContext, canonicalRepository } from './repository-identity.mjs';

const evidenceGates = Object.freeze([
  'OWNER_RETIREMENT_APPROVAL_REQUIRED',
  'INDEPENDENT_EVIDENCE_READBACK_REQUIRED',
  'LIVE_CONSUMER_RECONCILIATION_REQUIRED',
  'OCI_REFERRERS_AND_BLOBS_REQUIRED',
  'PROTECTION_REGISTRY_CHANGE_REQUIRED',
  'SIGNED_RELEASE_AND_ROLLBACK_REVIEW_REQUIRED',
]);

export function buildDryRun(inputs) {
  const { inventory, graph, retention } = inputs;
  assert.equal(inventory.repository, canonicalRepository);
  assert.equal(inventory.deletionAuthorized, false);
  assert.equal(retention.deletionAuthorized, false);
  assert.equal(retention.eligibleDeletionCount, 0);
  const now = Date.parse(retention.generatedAt);
  assert.ok(Number.isFinite(now) && Date.parse(inventory.generatedAt) <= now);
  assert.deepEqual(retention, reviewRetention(inventory, graph, now));

  const versions = new Map();
  const seenPackages = new Set();
  for (const pkg of inventory.packages) {
    assert.ok(packages.includes(pkg.name) && !seenPackages.has(pkg.name));
    seenPackages.add(pkg.name);
    const ids = new Set();
    for (const version of pkg.versions) {
      assert.ok(Number.isSafeInteger(version.id) && version.id > 0 && !ids.has(version.id));
      ids.add(version.id);
      assert.match(version.digest, /^sha256:[a-f0-9]{64}$/);
      assert.equal(version.ref, 'ghcr.io/sauron9521/' + pkg.name + '@' + version.digest);
      assert.ok(!versions.has(version.ref));
      versions.set(version.ref, {
        package: pkg.name,
        versionId: version.id,
        digest: version.digest,
        tags: version.tags,
        ref: version.ref,
      });
    }
  }
  assert.equal(seenPackages.size, packages.length);

  const reviewGroups = retention.releases.filter((group) => group.retirementReview.length > 0);
  const reviewedRefs = new Set(reviewGroups.flatMap((group) => group.connectedRefs));
  const groups = reviewGroups.map((group) => {
    const blockers = [...evidenceGates, ...group.reasons];
    if (group.profile === 'api') blockers.push('API_ONLY_WORKFLOW_RETIREMENT_REQUIRED');
    if (group.era === 'gym-platform') blockers.push('LEGACY_CROSS_ERA_RETIREMENT_REQUIRED');
    if (group.sharedVersionCount > 0) blockers.push('SHARED_MANIFEST_CLOSURE');
    return {
      release: group.key,
      reviewReasons: group.retirementReview,
      blockers,
      versions: group.connectedRefs.map((ref) => {
        assert.ok(versions.has(ref));
        const otherReleases = retention.releases
          .filter((other) => other.key !== group.key && other.connectedRefs.includes(ref))
          .map((other) => other.key);
        return { ...versions.get(ref), otherReleases, disposition: 'HOLD' };
      }),
      disposition: 'BLOCKED_REVIEW_ONLY',
    };
  });
  return {
    schemaVersion: 1,
    sourceGeneratedAt: retention.generatedAt,
    mode: 'READ_ONLY_BLOCKED_DRY_RUN',
    reviewedReleaseCount: groups.length,
    reviewedVersionCount: reviewedRefs.size,
    inventoryVersionCount: versions.size,
    retainedVersionCount: versions.size,
    unexplainedRefs: retention.unexplainedRefs,
    groups,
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
  const files = {
    inventory: 'package-inventory.json',
    graph: 'package-manifest-graph.json',
    retention: 'package-retention-review.json',
  };
  const inputs = {};
  const sourceSha256 = {};
  for (const [key, path] of Object.entries(files)) {
    const bytes = readFileSync(path);
    inputs[key] = JSON.parse(bytes.toString('utf8'));
    sourceSha256[path] = createHash('sha256').update(bytes).digest('hex');
  }
  const plan = buildDryRun(inputs);
  writeFileSync(
    'package-retirement-dry-run.json',
    JSON.stringify({ ...plan, sourceSha256 }, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      reviewedReleaseCount: plan.reviewedReleaseCount,
      reviewedVersionCount: plan.reviewedVersionCount,
      retainedVersionCount: plan.retainedVersionCount,
      eligibleDeletionCount: 0,
      deletionAuthorized: false,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    console.error('Retirement dry-run unavailable; all versions remain held.');
    process.exitCode = 1;
  }
}
