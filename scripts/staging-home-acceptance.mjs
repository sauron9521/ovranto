// HST07b.6: durable first-install evidence, not boot or public-ingress authority.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  writeFileSync,
  fsyncSync,
  linkSync,
  unlinkSync,
  lstatSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAcceptedHome, validateExistingHome } from './staging-home-lifecycle.mjs';
import { vpsReceiptName } from './staging-vm-install-profile.mjs';
import { validateHomeReleaseRequest } from './staging-home-release.mjs';
import {
  validateIsolationContainers,
  validateIsolationNetwork,
} from './staging-home-isolation.mjs';

const project = 'ovranto-staging-home';
const services = ['postgres', 'redis', 'mailpit', 'api', 'landing', 'web', 'trainer', 'admin'];
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const id = /^[a-f0-9]{64}$/;
const path = '/etc/ovranto/staging-home/local-acceptance.json';

export function projectRuntime(network, containers, volumes) {
  assert.ok(Array.isArray(containers) && containers.length === services.length);
  const projected = {};
  for (const c of containers) {
    const labels = c.Config.Labels;
    const service = labels['com.docker.compose.service'];
    assert.ok(services.includes(service) && !Object.hasOwn(projected, service));
    projected[service] = {
      id: c.Id,
      name: c.Name.slice(1),
      project: labels['com.docker.compose.project'],
      service,
      oneoff: labels['com.docker.compose.oneoff'],
      imageId: c.Image,
      configHash: labels['com.docker.compose.config-hash'],
      imageRef: c.Config.Image,
      networkMode: c.HostConfig.NetworkMode,
      privileged: c.HostConfig.Privileged,
      restartPolicy: c.HostConfig.RestartPolicy.Name,
      status: c.State.Status,
      health: c.State.Health?.Status ?? 'none',
      running: c.State.Running,
    };
  }
  return {
    containers: projected,
    volumes: volumes.map((v) => ({
      name: v.Name,
      project: v.Labels?.['com.docker.compose.project'],
      driver: v.Driver,
      optionsEmpty: Object.keys(v.Options ?? {}).length === 0,
    })),
    network: {
      id: network.Id,
      name: network.Name,
      project: network.Labels?.['com.docker.compose.project'],
      internal: network.Internal,
      driver: network.Driver,
    },
  };
}

export function firewallDigest(output) {
  const parsed = JSON.parse(output);
  assert.ok(Array.isArray(parsed.nftables));
  const rows = parsed.nftables.filter((row) => !row.metainfo);
  assert.equal(
    rows.filter((row) => row.table?.name === 'ovranto_staging_home' && row.table.family === 'inet')
      .length,
    1,
  );
  assert.equal(rows.length, 11);
  // Kernel handles are allocation identities, not policy. Preserve rule
  // order and every other field, including expressions and verdicts.
  const stable = rows.map((row) => {
    const [key] = Object.keys(row);
    assert.ok(['table', 'chain', 'rule'].includes(key) && Object.keys(row).length === 1);
    const value = { ...row[key] };
    delete value.handle;
    return { [key]: value };
  });
  const canonical = (value) =>
    Array.isArray(value)
      ? value.map(canonical)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value;
  return createHash('sha256')
    .update(JSON.stringify(canonical(stable)))
    .digest('hex');
}

export function buildLocalAcceptance(
  summary,
  request,
  observed,
  rulesDigest,
  caddyUid,
  now = new Date(),
) {
  validateHomeReleaseRequest(request);
  exact(summary, ['project', 'sourceSha', 'images', 'rollback']);
  assert.equal(summary.project, project);
  assert.equal(summary.sourceSha, request.target.sourceSha);
  const accepted = {
    project,
    sourceSha: summary.sourceSha,
    images: summary.images,
    networkId: observed.network.id,
    containers: Object.fromEntries(
      services.map((service) => {
        const c = observed.containers[service];
        return [service, { id: c.id, imageId: c.imageId, configHash: c.configHash }];
      }),
    ),
  };
  const record = {
    schemaVersion: 3,
    acceptedAt: now.toISOString(),
    request,
    accepted,
    rollback: summary.rollback,
    firewallSha256: rulesDigest,
    caddyUid,
    scope: 'LOCAL_INSTALL_ONLY',
    ingressEnabled: false,
    bootAuthorized: false,
  };
  validateLocalAcceptance(record, request, observed, rulesDigest, caddyUid);
  return record;
}

export function validateAcceptanceIdentity(record, request, observed, caddyUid) {
  validateHomeReleaseRequest(request);
  exact(record, [
    'schemaVersion',
    'acceptedAt',
    'request',
    'accepted',
    'rollback',
    'firewallSha256',
    'caddyUid',
    'scope',
    'ingressEnabled',
    'bootAuthorized',
  ]);
  assert.equal(record.schemaVersion, 3);
  assert.equal(new Date(record.acceptedAt).toISOString(), record.acceptedAt);
  assert.deepEqual(record.request, request);
  assert.equal(record.scope, 'LOCAL_INSTALL_ONLY');
  assert.equal(record.ingressEnabled, false);
  assert.equal(record.bootAuthorized, false);
  assert.equal(record.accepted.sourceSha, request.target.sourceSha);
  exact(record.rollback, ['runId', 'runAttempt', 'workflowSha']);
  assert.equal(record.rollback.runId, request.rollbackRunId);
  assert.equal(record.rollback.workflowSha, request.rollbackWorkflowSha);
  assert.ok(Number.isSafeInteger(record.rollback.runAttempt) && record.rollback.runAttempt > 0);
  assert.match(record.firewallSha256, id);
  assert.ok(Number.isSafeInteger(caddyUid) && caddyUid > 0 && caddyUid < 4294967295);
  assert.equal(record.caddyUid, caddyUid);
  validateAcceptedHome(record.accepted);
  validateExistingHome(record.accepted, observed);
  return record.accepted;
}

export function validateLocalAcceptance(record, request, observed, rulesDigest, caddyUid) {
  validateAcceptanceIdentity(record, request, observed, caddyUid);
  assert.equal(record.firewallSha256, rulesDigest);
  for (const c of Object.values(observed.containers)) {
    assert.equal(c.running, true);
    assert.equal(c.health, 'healthy');
  }
  return record.accepted;
}

// Recheck live network membership and port bindings as well as receipt identities.
// The projected image references have already been verified against the receipt
// and pinned dependencies.
export function validateRunningAcceptance(
  record,
  network,
  containers,
  volumes,
  links,
  rulesDigest,
  caddyUid,
) {
  const observed = projectRuntime(network, containers, volumes);
  validateLocalAcceptance(record, record.request, observed, rulesDigest, caddyUid);
  const model = {
    services: Object.fromEntries(
      services.map((service) => [service, { image: observed.containers[service].imageRef }]),
    ),
  };
  const ids = validateIsolationContainers(containers, model, { networkId: network.Id });
  validateIsolationNetwork(network, links, ids);
  assert.deepEqual(Object.keys(network.Containers ?? {}).sort(), [...ids].sort());
  return record.accepted;
}

// Durable exclusive publication. A partial write or crash is never an
// authorization. Existing receipt is retained and cannot be overwritten.
export function writeLocalAcceptance(destination, record) {
  const parent = dirname(destination);
  const temp = join(parent, '.local-acceptance-' + randomBytes(12).toString('hex'));
  let fd;
  try {
    fd = openSync(temp, 'wx', 0o600);
    writeFileSync(fd, JSON.stringify(record) + '\n', 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    linkSync(temp, destination);
    unlinkSync(temp);
    const dir = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
    try {
      unlinkSync(temp);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

export function readLocalAcceptance(destination, verifyPath) {
  verifyPath(destination, 'file');
  const fd = openSync(
    destination,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = fstatSync(fd);
    assert.ok(
      st.isFile() &&
        st.uid === 0 &&
        st.nlink === 1 &&
        (st.mode & 0o7777) === 0o600 &&
        st.size > 0 &&
        st.size <= 32768,
    );
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

// Select a profile-specific publication target. A VPS receipt is never
// usable as an unwrapped home receipt, including after reboot.
export function acceptancePublication(record, { lab, vps } = {}) {
  assert.ok(!(lab && vps));
  if (vps) {
    return {
      destination: join(dirname(path), vpsReceiptName),
      record: {
        profile: 'vps',
        binding: vps,
        receipt: record,
        homeLifecycleAuthorized: false,
        ingressAuthorized: false,
      },
    };
  }
  if (lab) {
    return {
      destination: join(dirname(path), 'vm-lab-acceptance.json'),
      record: {
        profile: 'INF09c-bounded-vm',
        lab,
        receipt: record,
        homeLifecycleAuthorized: false,
        ingressAuthorized: false,
      },
    };
  }
  return { destination: path, record };
}

export async function recordLocalAcceptance(
  summary,
  request,
  { guard, verifyPath, health, isolation, inspect, readRules, caddyUid, expectedImages, lab, vps },
) {
  try {
    guard();
    health.assertComplete();
    await isolation.check();
    assert.deepEqual(summary.images, expectedImages);
    verifyPath(dirname(path), 'directory');
    assert.equal(lstatSync(dirname(path)).mode & 0o7777, 0o700);
    const observed = await inspect();
    const digest = firewallDigest(await readRules());
    const record = buildLocalAcceptance(summary, request, observed, digest, await caddyUid());
    await isolation.check();
    guard();
    const publication = acceptancePublication(record, { lab, vps });
    writeLocalAcceptance(publication.destination, publication.record);
  } catch {
    throw new Error('Local acceptance recording failed; no boot or ingress authorized');
  }
}

// Explicit read-only systemd check. It verifies the accepted *running*
// runtime only, never restores a firewall or starts a container.
async function main() {
  const { verifyTrustedHomePaths, verifyOwnedPath, hostPaths } =
    await import('./staging-home-executor.mjs');
  const { createTrustedIsolationCommands } = await import('./staging-home-isolation.mjs');
  assert.deepEqual(process.argv.slice(2), ['check-running']);
  verifyTrustedHomePaths();
  const record = readLocalAcceptance(path, verifyOwnedPath);
  const commands = createTrustedIsolationCommands({
    guard: verifyTrustedHomePaths,
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
  const network = commands.network();
  validateRunningAcceptance(
    record,
    network,
    commands.containers(),
    commands.volumes(),
    commands.links('br-' + network.Id.slice(0, 12)),
    firewallDigest(commands.readRules()),
    commands.caddyUid(),
  );
  process.stdout.write('Accepted local runtime check PASS; no boot or ingress authorization.\n');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch {
    process.stderr.write('Accepted local runtime check rejected.\n');
    process.exitCode = 1;
  }
}
