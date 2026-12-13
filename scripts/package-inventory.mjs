// PKG01: read-only GHCR metadata and signed rollback reference inventory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { collectSignedRollbackEvidence } from './staging-home-rollback-evidence.mjs';
import { assertRepositoryContext, canonicalRepository } from './repository-identity.mjs';
import { loadReleaseRegistry, reviewReleaseRegistry } from './package-release-protection.mjs';

const components = ['runtime', 'migrate', 'landing', 'web', 'trainer', 'admin'];
export const packages = Object.freeze(
  ['ovranto', 'gym-platform'].flatMap((name) => [
    ...components.map((component) => name + '-full-stack-' + component),
    name,
    name + '-migrate',
  ]),
);

// Reviewed commissioning pair, not an exhaustive inventory of deployed consumers.
// Changes to this snapshot require a new reviewed source/evidence binding.
const release = (sourceSha, releaseRunId, publishSha, publishRun) => ({
  currentRepository: canonicalRepository,
  artifactRepository: canonicalRepository,
  sourceSha,
  releaseRunId,
  publishSha,
  publishRun,
});
export const commissioning = {
  project: 'ovranto-staging-home',
  confirmation: 'PREPARE_SIGNED_HOME_STAGING',
  previous: release(
    '17ebc0248d1a1a5fb3c232e0beefa5693e5908e1',
    '47536844985',
    '17ebc0248d1a1a5fb3c232e0beefa5693e5908e1',
    '47537621235',
  ),
  target: release(
    '18b48f43e92e40984eb599e21149dc9ed21224b5',
    '49081996662',
    '418a56852f6b2ab94944cf25234c9a9bd76c5ced',
    '49089033142',
  ),
  rollbackRunId: '49089908465',
  rollbackWorkflowSha: '9557d74eaceab1bb2d44fd2b6806c75ebddf9aa3',
};

const owner = 'sauron9521';
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const tagPattern = /^[\w][\w.-]{0,127}$/;

export function projectVersions(name, pages) {
  assert.ok(packages.includes(name), 'Package outside reviewed scope');
  assert.ok(Array.isArray(pages) && pages.length > 0 && pages.every(Array.isArray));
  const ids = new Set();
  const digests = new Set();
  const tags = new Set();
  return pages.flat().map((version) => {
    const { id, name: digest, created_at, updated_at, metadata } = version;
    assert.ok(Number.isSafeInteger(id) && id > 0 && !ids.has(id));
    assert.equal(typeof digest, 'string');
    assert.match(digest, digestPattern);
    assert.ok(!digests.has(digest));
    assert.ok(typeof created_at === 'string' && Number.isFinite(Date.parse(created_at)));
    assert.ok(typeof updated_at === 'string' && Number.isFinite(Date.parse(updated_at)));
    assert.equal(metadata?.package_type, 'container');
    const versionTags = metadata.container?.tags;
    assert.ok(Array.isArray(versionTags));
    for (const tag of versionTags) {
      assert.equal(typeof tag, 'string');
      assert.match(tag, tagPattern);
      assert.ok(!tags.has(tag), 'Duplicate tag in package inventory');
      tags.add(tag);
    }
    ids.add(id);
    digests.add(digest);
    return {
      id,
      digest,
      createdAt: created_at,
      updatedAt: updated_at,
      tags: [...versionTags].sort(),
    };
  });
}

export function classifyVersions(name, versions, protectedRefs, now) {
  assert.ok(packages.includes(name));
  assert.ok(Number.isFinite(now));
  const prefix = 'ghcr.io/' + owner + '/' + name + '@';
  return versions.map((version) => {
    const ref = prefix + version.digest;
    let review = 'REVIEW_OTHER';
    if (protectedRefs.has(ref)) review = 'KEEP_SIGNED_PAIR';
    else if (
      version.tags.length === 0 ||
      version.tags.some((tag) => /^sha256-[a-f0-9]{64}(?:\.|$)/.test(tag))
    ) {
      // Untagged children and OCI signature/SBOM/referrer-like tags are unresolved.
      review = 'HOLD_POSSIBLE_OCI_DEPENDENCY';
    } else if (name.startsWith('gym-platform')) review = 'REVIEW_LEGACY';
    else if (Date.parse(version.createdAt) < now - 30 * 24 * 60 * 60 * 1000) {
      review = 'REVIEW_AGE';
    }
    return { ...version, ref, review };
  });
}

export function collectInventory(readPages, protectedRefs, now = Date.now()) {
  const results = [];
  for (const name of packages) {
    try {
      const versions = projectVersions(name, readPages(name));
      results.push({
        name,
        status: 'OK',
        versions: classifyVersions(name, versions, protectedRefs, now),
      });
    } catch {
      // Permission, pagination, or schema errors must never look like zero versions.
      results.push({ name, status: 'INVENTORY_UNAVAILABLE' });
    }
  }
  const observed = new Set(
    results.flatMap((result) => (result.versions ?? []).map((version) => version.ref)),
  );
  const missingProtected = [...protectedRefs].filter((ref) => !observed.has(ref)).sort();
  return {
    packages: results,
    missingProtected,
    inventoryComplete:
      results.every((result) => result.status === 'OK') && missingProtected.length === 0,
    deletionAuthorized: false,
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
  const execute = (command, args, cwd) => {
    assert.equal(command, 'gh');
    return execFileSync(command, args, {
      cwd,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  };
  const readPages = (name) =>
    JSON.parse(
      execute('gh', [
        'api',
        '--method',
        'GET',
        '--paginate',
        '--slurp',
        'users/' + owner + '/packages/container/' + name + '/versions?per_page=100',
      ]),
    );
  let evidence;
  try {
    const run = JSON.parse(
      execute('gh', [
        'api',
        'repos/' + canonicalRepository + '/actions/runs/' + commissioning.rollbackRunId,
      ]),
    );
    evidence = collectSignedRollbackEvidence(run, commissioning, execute);
  } catch {
    console.error('Signed commissioning evidence unavailable; cleanup not authorized.');
  }
  const protectedRefs = new Set(
    evidence
      ? [...Object.values(evidence.images.previous), ...Object.values(evidence.images.target)]
      : [],
  );
  const inventory = collectInventory(readPages, protectedRefs);
  const releaseProtection = reviewReleaseRegistry(loadReleaseRegistry(), inventory, protectedRefs);
  const registered = new Set(releaseProtection.protectedRefs);
  for (const pkg of inventory.packages) {
    for (const version of pkg.versions ?? []) {
      if (version.review !== 'KEEP_SIGNED_PAIR' && registered.has(version.ref)) {
        version.review = 'KEEP_REGISTERED_ROOT';
      }
    }
  }
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    repository: canonicalRepository,
    signedPairVerified: Boolean(evidence),
    rollbackRunId: commissioning.rollbackRunId,
    protectedRefs: [...protectedRefs].sort(),
    ...inventory,
    releaseProtection,
    // Metadata is not proof of OCI reachability or current live deployment usage.
    dependencyGraphVerified: false,
    liveConsumersVerified: false,
  };
  writeFileSync('package-inventory.json', JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      packageCount: packages.length,
      available: inventory.packages.filter((result) => result.status === 'OK').length,
      versionCount: inventory.packages.reduce(
        (sum, result) => sum + (result.versions?.length ?? 0),
        0,
      ),
      protectedCount: protectedRefs.size,
      missingProtected: inventory.missingProtected.length,
      registeredReleaseCount: releaseProtection.releaseCount,
      registeredRootCount: releaseProtection.registeredRootCount,
      registryMatched: releaseProtection.registryMatched,
      signedPairVerified: report.signedPairVerified,
      inventoryComplete: inventory.inventoryComplete,
      deletionAuthorized: false,
    }),
  );
  if (
    !report.signedPairVerified ||
    !inventory.inventoryComplete ||
    !releaseProtection.registryMatched
  ) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
