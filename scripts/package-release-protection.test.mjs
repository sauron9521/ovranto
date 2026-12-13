import { describe, expect, it } from 'vitest';
import {
  loadReleaseRegistry,
  releaseRoots,
  reviewReleaseRegistry,
} from './package-release-protection.mjs';

const registry = loadReleaseRegistry();
const releases = releaseRoots(registry);
const roots = releases.flatMap((release) => release.roots);

function fixture() {
  const groups = new Map();
  for (const root of roots) {
    if (!groups.has(root.name)) groups.set(root.name, []);
    groups.get(root.name).push({ ref: root.ref, tags: [root.tag] });
  }
  return {
    inventoryComplete: true,
    packages: [...groups].map(([name, versions]) => ({ name, versions })),
  };
}

describe('PKG02a release root registry', () => {
  it('retains eight complete release groups and 36 exact roots', () => {
    expect(releases).toHaveLength(8);
    expect(roots).toHaveLength(36);
    const result = reviewReleaseRegistry(registry, fixture(), new Set());
    expect(result.registryMatched).toBe(true);
    expect(result.protectedRefs).toHaveLength(36);
    expect(result.deletionAuthorized).toBe(false);
  });

  it('rejects incomplete groups and duplicate release identities', () => {
    const incomplete = structuredClone(registry);
    delete incomplete.releases[0].images.migrate;
    expect(() => releaseRoots(incomplete)).toThrow();
    const duplicate = structuredClone(registry);
    duplicate.releases.push(duplicate.releases[0]);
    expect(() => releaseRoots(duplicate)).toThrow();
  });

  it('retains a missing digest in the protected set and blocks matching', () => {
    const inventory = fixture();
    const removed = inventory.packages[0].versions.shift();
    const result = reviewReleaseRegistry(registry, inventory, new Set());
    expect(result.registryMatched).toBe(false);
    expect(result.missingRoots).toContain(removed.ref);
    expect(result.protectedRefs).toContain(removed.ref);
  });

  it('detects a moved tag without unprotecting the old digest', () => {
    const inventory = fixture();
    const versions = inventory.packages[0].versions;
    const tag = versions[0].tags.pop();
    versions[1].tags.push(tag);
    const result = reviewReleaseRegistry(registry, inventory, new Set());
    expect(result.registryMatched).toBe(false);
    expect(result.tagDrift).toHaveLength(1);
    expect(result.protectedRefs).toContain(versions[0].ref);
  });

  it('requires review of new release tags and signed refs outside the registry', () => {
    const inventory = fixture();
    inventory.packages[0].versions[0].tags.push('sha-' + 'a'.repeat(40) + '-run-1');
    const ref = 'ghcr.io/sauron9521/ovranto@sha256:' + 'b'.repeat(64);
    const result = reviewReleaseRegistry(registry, inventory, new Set([ref]));
    expect(result.registryMatched).toBe(false);
    expect(result.unknownReleaseTags).toHaveLength(1);
    expect(result.missingSignedRoots).toEqual([ref]);
    expect(result.protectedRefs).toContain(ref);
  });

  it('does not treat an incomplete package inventory as a matched registry', () => {
    const inventory = fixture();
    inventory.inventoryComplete = false;
    expect(reviewReleaseRegistry(registry, inventory, new Set()).registryMatched).toBe(false);
  });
});
