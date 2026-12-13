// PKG02a: conservative release roots, not signature or deletion evidence.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const components = ['runtime', 'migrate', 'landing', 'web', 'trainer', 'admin'];
const tagPattern = /^sha-[a-f0-9]{40}-run-[1-9][0-9]{0,15}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;

export function loadReleaseRegistry() {
  const url = new URL('../infra/release/package-protection.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

export function releaseRoots(registry) {
  assert.equal(registry.schemaVersion, 1);
  assert.match(registry.inventoryRunId, /^[1-9][0-9]{0,15}$/);
  assert.match(registry.inventoryArtifactId, /^[1-9][0-9]{0,15}$/);
  assert.match(registry.inventoryArchiveSha256, /^[a-f0-9]{64}$/);
  assert.ok(Array.isArray(registry.releases) && registry.releases.length > 0);
  const keys = new Set();
  const refs = new Set();
  return registry.releases.map((release) => {
    const { era, profile, sourceSha, releaseRunId, images } = release;
    assert.ok(['gym-platform', 'ovranto'].includes(era));
    assert.ok(['api', 'full-stack'].includes(profile));
    assert.match(sourceSha, /^[a-f0-9]{40}$/);
    assert.match(releaseRunId, /^[1-9][0-9]{0,15}$/);
    const tag = 'sha-' + sourceSha + '-run-' + releaseRunId;
    const key = [era, profile, tag].join('/');
    assert.ok(!keys.has(key));
    keys.add(key);
    const expected = profile === 'api' ? components.slice(0, 2) : components;
    assert.deepEqual(Object.keys(images).sort(), [...expected].sort());
    const roots = expected.map((component) => {
      const name =
        profile === 'full-stack'
          ? era + '-full-stack-' + component
          : era + (component === 'migrate' ? '-migrate' : '');
      const digest = images[component];
      assert.match(digest, digestPattern);
      const ref = 'ghcr.io/sauron9521/' + name + '@' + digest;
      assert.ok(!refs.has(ref), 'Duplicate registered release root');
      refs.add(ref);
      return { name, ref, tag };
    });
    return { key, roots };
  });
}

export function reviewReleaseRegistry(registry, inventory, signedRefs) {
  const releases = releaseRoots(registry);
  const roots = releases.flatMap((release) => release.roots);
  const expected = new Set(roots.map((root) => root.ref));
  const observed = new Map();
  const observedTags = new Map();
  const unknownReleaseTags = [];
  for (const pkg of inventory.packages) {
    for (const version of pkg.versions ?? []) {
      observed.set(version.ref, version);
      for (const tag of version.tags) {
        const key = pkg.name + ':' + tag;
        assert.ok(!observedTags.has(key));
        observedTags.set(key, version.ref);
        const registered = roots.some((root) => root.name === pkg.name && root.tag === tag);
        if (tagPattern.test(tag) && !registered) {
          unknownReleaseTags.push({ name: pkg.name, tag, ref: version.ref });
        }
      }
    }
  }
  const missingRoots = [];
  const tagDrift = [];
  for (const root of roots) {
    if (!observed.has(root.ref)) missingRoots.push(root.ref);
    const actual = observedTags.get(root.name + ':' + root.tag) ?? null;
    if (actual !== root.ref) tagDrift.push({ ...root, actual });
  }
  const missingSignedRoots = [...signedRefs].filter((ref) => !expected.has(ref));
  const protectedRefs = [...new Set([...expected, ...signedRefs])].sort();
  return {
    releaseCount: releases.length,
    registeredRootCount: roots.length,
    releases,
    protectedRefs,
    missingRoots,
    tagDrift,
    unknownReleaseTags,
    missingSignedRoots,
    registryMatched:
      inventory.inventoryComplete &&
      missingRoots.length === 0 &&
      tagDrift.length === 0 &&
      unknownReleaseTags.length === 0 &&
      missingSignedRoots.length === 0,
    deletionAuthorized: false,
  };
}
