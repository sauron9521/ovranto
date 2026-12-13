import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  inspectManifest,
  registryReader,
  reviewManifestGraph,
} from './package-manifest-graph.mjs';

const name = 'ovranto-full-stack-runtime';
const digest = (n) => 'sha256:' + n.repeat(64);
const ref = (n) => 'ghcr.io/sauron9521/' + name + '@' + digest(n);
const image = 'application/vnd.oci.image.manifest.v1+json';
const index = 'application/vnd.oci.image.index.v1+json';
const descriptor = (n) => ({ digest: digest(n), mediaType: image, size: 10 });
const version = (n, tags = []) => ({ digest: digest(n), ref: ref(n), tags });

function fixture(versions) {
  return {
    inventoryComplete: true,
    releaseProtection: { registryMatched: true, protectedRefs: [ref('a')] },
    packages: [{ name, versions }],
  };
}

function raw(body) {
  const bytes = Buffer.from(JSON.stringify(body));
  return { bytes, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') };
}

describe('PKG02b enumerated manifest graph', () => {
  it('validates exact manifest bytes and records child descriptors', () => {
    const data = raw({ schemaVersion: 2, mediaType: index, manifests: [descriptor('a')] });
    const result = inspectManifest(data.bytes, data.digest, index);
    expect(result.edges).toEqual([{ kind: 'index-child', digest: digest('a') }]);
    expect(() => inspectManifest(data.bytes, digest('b'), index)).toThrow();
    expect(() => inspectManifest(data.bytes, data.digest, image)).toThrow();
  });

  it('records subject relationships without claiming blob verification', () => {
    const data = raw({
      schemaVersion: 2,
      mediaType: image,
      config: descriptor('b'),
      layers: [descriptor('c')],
      subject: descriptor('a'),
    });
    const result = inspectManifest(data.bytes, data.digest, image);
    expect(result.edges).toEqual([{ kind: 'subject', digest: digest('a') }]);
    expect(result.blobs).toEqual([digest('b'), digest('c')]);
  });

  it('protects incoming subjects, digest-tagged indices and their children', () => {
    const versions = [
      version('a', ['release']),
      version('b', ['sha256-' + 'a'.repeat(64)]),
      version('c'),
      version('d'),
      version('e'),
    ];
    const records = new Map([
      [ref('a'), { edges: [] }],
      [ref('b'), { edges: [{ kind: 'index-child', digest: digest('c') }] }],
      [ref('c'), { edges: [] }],
      [ref('d'), { edges: [{ kind: 'subject', digest: digest('a') }] }],
      [ref('e'), { edges: [] }],
    ]);
    const graph = reviewManifestGraph(fixture(versions), records);
    expect(graph.protectedConnectedRefs).toEqual(['a', 'b', 'c', 'd'].map(ref));
    expect(graph.unexplainedRefs).toEqual([ref('e')]);
    expect(graph.manifestGraphMatched).toBe(true);
    expect(graph.deletionAuthorized).toBe(false);
    expect(graph.referrersApiVerified).toBe(false);
  });

  it('fails closed for unread manifests and missing graph targets', () => {
    const records = new Map([
      [ref('a'), { edges: [{ kind: 'index-child', digest: digest('c') }] }],
    ]);
    const graph = reviewManifestGraph(fixture([version('a'), version('b')]), records);
    expect(graph.unread).toEqual([ref('b')]);
    expect(graph.unresolved).toHaveLength(1);
    expect(graph.manifestGraphMatched).toBe(false);
    expect(graph.deletionAuthorized).toBe(false);
  });

  it('rejects out-of-scope registry reads before making a request', async () => {
    const read = registryReader('owner', 'synthetic', () => {
      throw new Error('unexpected request');
    });
    await expect(read('gym-api-nestjs', digest('a'))).rejects.toThrow();
  });
});
