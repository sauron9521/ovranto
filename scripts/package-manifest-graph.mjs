// PKG02b: bounded read-only graph of enumerated GHCR manifests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packages } from './package-inventory.mjs';
import { assertRepositoryContext, canonicalRepository } from './repository-identity.mjs';

const digestPattern = /^sha256:[a-f0-9]{64}$/;
const indexTypes = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
];
const manifestTypes = [
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
];
const accept = [...indexTypes, ...manifestTypes].join(', ');
const maxBody = 1024 * 1024;
const prefix = 'ghcr.io/sauron9521/';

function descriptor(value) {
  assert.match(value?.digest ?? '', digestPattern);
  assert.ok(Number.isSafeInteger(value.size) && value.size >= 0);
  assert.ok(typeof value.mediaType === 'string' && value.mediaType.length > 0);
  return value.digest;
}

export function inspectManifest(bytes, digest, contentType) {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxBody);
  assert.match(digest, digestPattern);
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), digest);
  const body = JSON.parse(bytes.toString('utf8'));
  assert.equal(body.schemaVersion, 2);
  const mediaType = body.mediaType ?? contentType;
  assert.ok([...indexTypes, ...manifestTypes].includes(mediaType));
  assert.equal(contentType, mediaType);
  const edges = [];
  const blobs = [];
  if (indexTypes.includes(mediaType)) {
    assert.ok(Array.isArray(body.manifests) && body.manifests.length <= 256);
    for (const child of body.manifests) {
      edges.push({ kind: 'index-child', digest: descriptor(child) });
      const subject = child.annotations?.['vnd.docker.reference.digest'];
      if (subject !== undefined) {
        assert.match(subject, digestPattern);
        edges.push({ kind: 'index-reference', digest: subject });
      }
    }
  } else {
    blobs.push(descriptor(body.config));
    assert.ok(Array.isArray(body.layers) && body.layers.length <= 256);
    for (const layer of body.layers) blobs.push(descriptor(layer));
  }
  if (body.subject !== undefined) {
    edges.push({ kind: 'subject', digest: descriptor(body.subject) });
  }
  return { mediaType, edges, blobs };
}

export function reviewManifestGraph(inventory, inspected) {
  const nodes = new Map();
  const links = [];
  const unresolved = [];
  for (const pkg of inventory.packages) {
    assert.ok(packages.includes(pkg.name));
    for (const version of pkg.versions ?? []) {
      assert.match(version.digest, digestPattern);
      assert.equal(version.ref, prefix + pkg.name + '@' + version.digest);
      assert.ok(!nodes.has(version.ref));
      nodes.set(version.ref, { name: pkg.name, ...version });
    }
  }
  const neighbors = new Map([...nodes.keys()].map((ref) => [ref, new Set()]));
  function link(from, to, kind) {
    links.push({ from, to, kind });
    if (!nodes.has(to)) {
      unresolved.push({ from, to, kind });
      return;
    }
    // Conservative connected closure: shared indices and incoming subject edges stay together.
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
  }
  const unread = [];
  for (const [ref, version] of nodes) {
    const record = inspected.get(ref);
    if (!record) unread.push(ref);
    for (const edge of record?.edges ?? []) {
      link(ref, prefix + version.name + '@' + edge.digest, edge.kind);
    }
    for (const tag of version.tags) {
      const match = /^sha256-([a-f0-9]{64})(?:\.[\w.-]+)?$/.exec(tag);
      if (match) link(ref, prefix + version.name + '@sha256:' + match[1], 'digest-tag');
    }
  }
  const roots = inventory.releaseProtection.protectedRefs;
  assert.ok(Array.isArray(roots));
  const missingRoots = roots.filter((ref) => !nodes.has(ref));
  const held = new Set(roots.filter((ref) => nodes.has(ref)));
  const queue = [...held];
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighbors.get(queue[i])) {
      if (held.has(next)) continue;
      held.add(next);
      queue.push(next);
    }
  }
  const unexplained = [...nodes.keys()].filter((ref) => !held.has(ref));
  return {
    versionCount: nodes.size,
    inspectedCount: nodes.size - unread.length,
    protectedConnectedRefs: [...held].sort(),
    unexplainedRefs: unexplained.sort(),
    unread,
    missingRoots,
    unresolved,
    links,
    manifestGraphMatched:
      inventory.inventoryComplete &&
      inventory.releaseProtection.registryMatched &&
      unread.length === 0 &&
      missingRoots.length === 0 &&
      unresolved.length === 0,
    // This graph is limited to enumerated package versions. Never infer deletion eligibility.
    referrersApiVerified: false,
    blobReachabilityVerified: false,
    liveConsumersVerified: false,
    deletionAuthorized: false,
  };
}

async function boundedBody(response) {
  assert.equal(response.status, 200);
  assert.ok(response.body);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      assert.ok(total <= maxBody);
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}

export function registryReader(actor, token, fetchFn = fetch) {
  assert.match(actor ?? '', /^[a-zA-Z0-9-]{1,39}$/);
  assert.ok(typeof token === 'string' && token.length > 0);
  const tokens = new Map();
  const get = (url, headers) =>
    fetchFn(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  async function bearer(name) {
    const url = new URL('https://ghcr.io/token');
    url.searchParams.set('scope', 'repository:sauron9521/' + name + ':pull');
    const auth = 'Basic ' + Buffer.from(actor + ':' + token).toString('base64');
    const body = await boundedBody(await get(url, { authorization: auth }));
    const parsed = JSON.parse(body.toString('utf8'));
    assert.ok(typeof parsed.token === 'string' && parsed.token.length > 0);
    return parsed.token;
  }
  return async (name, digest) => {
    assert.ok(packages.includes(name));
    assert.match(digest, digestPattern);
    if (!tokens.has(name)) tokens.set(name, bearer(name));
    const scoped = await tokens.get(name);
    const url = new URL('https://ghcr.io/v2/sauron9521/' + name + '/manifests/' + digest);
    const response = await get(url, { authorization: 'Bearer ' + scoped, accept });
    const bytes = await boundedBody(response);
    const type = response.headers.get('content-type')?.split(';')[0].trim();
    return inspectManifest(bytes, digest, type);
  };
}

async function main() {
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
  assert.equal(inventory.repository, canonicalRepository);
  assert.ok(inventory.signedPairVerified && inventory.releaseProtection.registryMatched);
  const tasks = inventory.packages.flatMap((pkg) =>
    (pkg.versions ?? []).map((version) => ({ name: pkg.name, ...version })),
  );
  assert.ok(tasks.length > 0 && tasks.length <= 1000);
  const read = registryReader(process.env.GITHUB_ACTOR, process.env.GH_TOKEN);
  const inspected = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < tasks.length) {
        const task = tasks[next++];
        try {
          inspected.set(task.ref, await read(task.name, task.digest));
        } catch {
          // Do not emit registry responses, token values, or credential-bearing errors.
        }
      }
    }),
  );
  const graph = reviewManifestGraph(inventory, inspected);
  writeFileSync(
    'package-manifest-graph.json',
    JSON.stringify({ schemaVersion: 1, ...graph }, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      versionCount: graph.versionCount,
      inspectedCount: graph.inspectedCount,
      protectedConnectedCount: graph.protectedConnectedRefs.length,
      unexplainedCount: graph.unexplainedRefs.length,
      unresolvedCount: graph.unresolved.length,
      manifestGraphMatched: graph.manifestGraphMatched,
      deletionAuthorized: false,
    }),
  );
  if (!graph.manifestGraphMatched) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch {
    console.error('Package manifest graph unavailable; cleanup remains blocked.');
    process.exitCode = 1;
  }
}
