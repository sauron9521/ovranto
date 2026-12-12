// Explicit operator-authorized local resume; no automatic boot or ingress.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  fsyncSync,
  readFileSync,
  lstatSync,
  linkSync,
  unlinkSync,
  readdirSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  firewallDigest,
  projectRuntime,
  readLocalAcceptance,
  validateAcceptanceIdentity,
  writeLocalAcceptance,
} from './staging-home-acceptance.mjs';
import {
  createTrustedIsolationCommands,
  validateIsolationContainers,
  validateIsolationNetwork,
} from './staging-home-isolation.mjs';
import { homeFilterCandidate } from './staging-home-filter.mjs';
import { runHomeLifecycle, existingContainerCommand } from './staging-home-lifecycle.mjs';
import {
  verifyTrustedHomePaths,
  verifyOwnedPath,
  hostPaths,
  withExclusiveHomeLock,
  homeCommandEnvironment,
  validateHomeCommand,
} from './staging-home-executor.mjs';
import { verifyHomeRecoveryReview } from './staging-home-recovery-gate.mjs';
import { loadHomeModel, project } from './staging-home-model.mjs';
import { createHomeHealth } from './staging-home-health.mjs';
import { checkTrustedVpsBoot, checkTrustedVpsRecovery } from './staging-vps-boot-guardian.mjs';
import { checkVpsStorageInputs } from './staging-vps-storage.mjs';
import {
  verifyVmLabCapacity,
  labHostObservationName,
  labReceiptName,
} from './staging-vm-install-profile.mjs';
import {
  validateVmLabReceipt,
  validateVmLabLifecycleApproval,
  vmLabApprovalName,
  prepareVmLabFirewall,
  vmLabFirewallPreparation,
  validateVmLabFirewallPreparation,
} from './staging-vm-lifecycle-policy.mjs';

const table = 'ovranto_staging_home';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const exact = (o, keys) => assert.deepEqual(Object.keys(o).sort(), [...keys].sort());
export const receiptDigest = (record) =>
  createHash('sha256').update(JSON.stringify(record)).digest('hex');

export function validateResumeApproval(approval, record, bootId, now = Date.now()) {
  exact(approval, [
    'schemaVersion',
    'project',
    'confirmation',
    'receiptSha256',
    'bootId',
    'approvalId',
    'issuedAt',
    'expiresAt',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, project);
  assert.equal(approval.confirmation, 'RESUME_ACCEPTED_LOCAL_STAGING');
  assert.equal(approval.receiptSha256, receiptDigest(record));
  assert.match(bootId, uuid);
  assert.equal(approval.bootId, bootId);
  assert.match(approval.approvalId, uuid);
  const issued = Date.parse(approval.issuedAt),
    expires = Date.parse(approval.expiresAt);
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= 3_600_000);
}

export function inspectResumeRuntime(record, commands) {
  const network = commands.network(),
    containers = commands.containers(),
    volumes = commands.volumes();
  const observed = projectRuntime(network, containers, volumes);
  validateAcceptanceIdentity(record, record.request, observed, commands.caddyUid());
  const model = {
    services: Object.fromEntries(
      Object.entries(observed.containers).map(([name, c]) => [name, { image: c.imageRef }]),
    ),
  };
  const ids = validateIsolationContainers(containers, model, { networkId: network.Id });
  const identity = validateIsolationNetwork(
    network,
    commands.links('br-' + network.Id.slice(0, 12)),
    ids,
  );
  for (const c of containers.filter((c) => c.State.Running))
    assert.ok(Object.hasOwn(network.Containers ?? {}, c.Id));
  return { observed, identity };
}

// A missing table is restored at most once, only before any container
// starts. Existing drift is never overwritten or flushed. Compare the
// restored policy against durable acceptance before allowing start.
export function createResumeIsolation(
  record,
  commands,
  inspect,
  assertClosed,
  { allowRestore = true } = {},
) {
  let prepared;
  let attempted = false;
  return {
    async check() {
      assertClosed();
      const current = inspect();
      if (prepared) assert.deepEqual(current.identity, prepared);
      const present = commands.listTables().some((t) => t.family === 'inet' && t.name === table);
      if (!present) {
        assert.ok(allowRestore, 'VM lab firewall must be prepared offline');
        assert.equal(attempted, false, 'Firewall disappeared during resume');
        assert.ok(
          Object.values(current.observed.containers).every((c) => !c.running),
          'Refusing firewall restore with running containers',
        );
        attempted = true;
        const rules =
          'create table inet ' +
          table +
          '\n' +
          homeFilterCandidate({ caddyUid: record.caddyUid, networkId: record.accepted.networkId });
        commands.checkRules(rules);
        assertClosed();
        assert.deepEqual(inspect(), current);
        assert.ok(!commands.listTables().some((t) => t.family === 'inet' && t.name === table));
        commands.applyRules(rules);
      }
      assert.equal(
        firewallDigest(commands.readRules()),
        record.firewallSha256,
        'Firewall policy differs from accepted receipt',
      );
      assert.deepEqual(inspect().identity, current.identity);
      assertClosed();
      prepared = current.identity;
      attempted = true;
    },
  };
}

function readApproval(path) {
  verifyOwnedPath(path, 'file');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    assert.ok(
      st.isFile() &&
        st.uid === 0 &&
        st.nlink === 1 &&
        (st.mode & 0o7777) === 0o600 &&
        st.size > 0 &&
        st.size <= 8192,
    );
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

function assertMissing(path) {
  try {
    lstatSync(path);
    throw new Error('Ingress path exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Only the candidate socket is supported. Operator must close the reviewed
// edge before resume; this program never stops shared cloudflared or Caddy.
function assertClosed() {
  verifyTrustedHomePaths();
  // Refuse even an existing edge directory, including a symlink.
  assertMissing('/run/ovranto-staging-home-edge');
}

// The boot guard itself remains a separately installed, manual owner control.
const bootMarker = '/run/ovranto-vm-lab/docker-boot-approved';
const bootIdPath = '/proc/sys/kernel/random/boot_id';
function systemctl(unit, property) {
  verifyOwnedPath('/usr/bin/systemctl', 'executable');
  return execFileSync('/usr/bin/systemctl', ['show', '--property=' + property, '--value', unit], {
    encoding: 'utf8',
    timeout: 10000,
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
  }).trim();
}
function vmIdentity() {
  verifyOwnedPath('/usr/bin/systemd-detect-virt', 'executable');
  const sectors = Number(readFileSync('/sys/class/block/vda/size', 'utf8').trim());
  assert.ok(Number.isSafeInteger(sectors) && sectors > 0);
  return {
    uuid: readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    bootId: readFileSync(bootIdPath, 'utf8').trim(),
    diskCapacityBytes: sectors * 512,
    virtualization: execFileSync('/usr/bin/systemd-detect-virt', [], {
      encoding: 'utf8',
      timeout: 10000,
      env: { PATH: '/usr/bin:/bin' },
    }).trim(),
  };
}
function assertLabClosed() {
  assertClosed();
  assertMissing(join(hostPaths.private, 'local-acceptance.json'));
  for (const name of [
    'vm-lab-connector-active.json',
    'vm-lab-connector-firewall.json',
    'vm-lab-connector-approved.json',
    'vm-lab-live-connector-approved.json',
    'vm-lab-live-connector-active.json',
    'vm-lab-live-connector-firewall.json',
    'vm-lab-live-connector-worker-started.json',
    'vm-lab-live-connector-worker-ready.json',
  ])
    assertMissing(join(hostPaths.private, name));
  assert.equal(systemctl('caddy.service', 'LoadState'), 'masked');
  assert.equal(systemctl('caddy.service', 'ActiveState'), 'inactive');
}
function consumeApproval(approvalPath, consumed) {
  linkSync(approvalPath, consumed);
  unlinkSync(approvalPath);
  const directory = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

export async function resumeTrustedHome() {
  return operateTrustedRuntime('home', 'resume');
}

export async function operateTrustedVmLab(action) {
  assert.ok(['prepare-boot', 'resume', 'maintenance'].includes(action));
  return operateTrustedRuntime('vm-lab', action);
}

export async function resumeTrustedVps() {
  return operateTrustedRuntime('vps', 'resume');
}

async function operateTrustedRuntime(profile, action) {
  verifyTrustedHomePaths();
  const isLab = profile === 'vm-lab';
  const isVps = profile === 'vps';
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    let authorized = false;
    const vps = isVps ? checkTrustedVpsBoot() : undefined;
    const identity = isLab ? vmIdentity() : undefined;
    const lab = isLab
      ? readLocalAcceptance(join(hostPaths.private, labReceiptName), verifyOwnedPath)
      : undefined;
    const record = isVps
      ? vps.record
      : isLab
        ? validateVmLabReceipt(lab, identity)
        : readLocalAcceptance(join(hostPaths.private, 'local-acceptance.json'), verifyOwnedPath);
    const closed = isLab ? assertLabClosed : assertClosed;
    closed();
    const bootId = readFileSync(bootIdPath, 'utf8').trim();
    const approvalPath = join(
      hostPaths.private,
      isLab ? vmLabApprovalName : 'resume-approved.json',
    );
    const approval = isVps ? undefined : readApproval(approvalPath);
    if (isLab) validateVmLabLifecycleApproval(approval, lab, identity, action);
    else if (!isVps) validateResumeApproval(approval, record, bootId);
    const guard = () => {
      assert.ok(authorized);
      verifyTrustedHomePaths();
      closed();
      if (isVps) {
        checkTrustedVpsBoot(vps);
        assert.equal(systemctl('docker.service', 'ActiveState'), 'active');
      }
      if (isLab) {
        assert.deepEqual(vmIdentity(), identity);
        assert.ok(Date.now() < Date.parse(approval.expiresAt));
        if (action !== 'prepare-boot') assertLiveBoot();
      }
    };
    const assertOffline = () => {
      guard();
      assert.equal(systemctl('docker.service', 'ActiveState'), 'inactive');
      assert.equal(systemctl('docker.socket', 'ActiveState'), 'inactive');
      assertMissing(bootMarker);
      assert.equal(systemctl('containerd.service', 'ActiveState'), 'active');
      verifyOwnedPath('/usr/bin/ctr', 'executable');
      assert.equal(
        execFileSync(
          '/usr/bin/ctr',
          [
            '--address',
            '/run/containerd/containerd.sock',
            '--namespace',
            'moby',
            'tasks',
            'list',
            '--quiet',
          ],
          {
            encoding: 'utf8',
            timeout: 10000,
            maxBuffer: 1024 * 1024,
            env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        ).trim(),
        '',
      );
    };
    const assertLiveBoot = () => {
      assert.equal(systemctl('docker.service', 'ActiveState'), 'active');
      verifyOwnedPath(bootMarker, 'file');
      assert.equal(lstatSync(bootMarker).mode & 0o7777, 0o600);
      assert.equal(readFileSync(bootMarker, 'utf8').trim(), bootId);
    };
    const verifyCapacity = () => {
      for (const binary of [
        '/usr/bin/findmnt',
        '/usr/bin/lsblk',
        '/usr/bin/systemctl',
        '/usr/bin/systemd-detect-virt',
      ])
        verifyOwnedPath(binary, 'executable');
      for (const directory of [
        '/srv',
        '/srv/ovranto/staging',
        '/var/lib/docker',
        '/var/lib/containerd',
      ])
        verifyOwnedPath(directory, 'directory');
      const host = readLocalAcceptance(
        join(hostPaths.private, labHostObservationName),
        verifyOwnedPath,
      );
      verifyVmLabCapacity({ ...lab.lab, bootId }, host);
    };
    const preparationPath = isLab
      ? join(hostPaths.private, 'vm-lab-firewall-prepared-' + identity.bootId + '.json')
      : undefined;
    if (isLab && action !== 'prepare-boot') {
      assertLiveBoot();
      if (identity.bootId !== lab.lab.bootId) {
        const preparation = readLocalAcceptance(preparationPath, verifyOwnedPath);
        validateVmLabFirewallPreparation(preparation, lab, identity);
      }
      if (action === 'resume') verifyCapacity();
    }
    if (!isVps && action !== 'maintenance')
      verifyHomeRecoveryReview(record.request, {
        guard: verifyTrustedHomePaths,
        verifyPath: verifyOwnedPath,
        privateDirectory: hostPaths.private,
      });
    if (isVps) {
      checkTrustedVpsRecovery(vps);
      await checkVpsStorageInputs();
      checkTrustedVpsBoot(vps);
    } else {
      const consumed = join(
        hostPaths.private,
        (isLab ? 'vm-lab-lifecycle-consumed-' : 'resume-consumed-') + approval.approvalId + '.json',
      );
      consumeApproval(approvalPath, consumed);
    }
    authorized = true;
    const commands = createTrustedIsolationCommands({
      guard: isLab && action === 'prepare-boot' ? assertOffline : guard,
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    if (isLab && action === 'prepare-boot') {
      assertMissing(preparationPath);
      prepareVmLabFirewall(record, commands, assertOffline);
      assertOffline();
      writeLocalAcceptance(preparationPath, vmLabFirewallPreparation(lab, identity));
      return {
        firewallPrepared: true,
        dockerStarted: false,
        ingressEnabled: false,
        bootAuthorized: false,
      };
    }
    const inspect = () => inspectResumeRuntime(record, commands);
    const isolation = createResumeIsolation(record, commands, inspect, closed, {
      allowRestore: !isLab && !isVps,
    });
    const docker = (args, env, mode) => {
      guard();
      const config = join(hostPaths.dockerConfig, 'config.json');
      verifyOwnedPath(config, 'file');
      assert.equal(readFileSync(config, 'utf8'), '{}\n');
      assert.deepEqual(readdirSync(hostPaths.dockerConfig), ['config.json']);
      if (mode === 'existing') {
        assert.ok(
          Object.values(record.accepted.containers).some((c) =>
            isDeepStrictEqual(
              args,
              existingContainerCommand(action === 'maintenance' ? 'stop' : 'start', c.id),
            ),
          ),
        );
      } else validateHomeCommand(args, mode);
      try {
        return execFileSync('/usr/bin/docker', args, {
          cwd: hostPaths.code,
          env,
          encoding: 'utf8',
          timeout: mode === 'probe' ? 30_000 : 60_000,
          maxBuffer: 16 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        throw new Error('Trusted resume Docker command rejected or failed');
      }
    };
    const env = {
      PATH: '/usr/bin:/bin',
      LANG: 'C',
      LC_ALL: 'C',
      HOME: hostPaths.private,
      DOCKER_CONFIG: hostPaths.dockerConfig,
    };
    // No Compose mutation. Reuse exact signed-model render and health probes.
    const context = await loadHomeModel(hostPaths.inputs, record.accepted.images, (args, values) =>
      docker(args, homeCommandEnvironment(values), 'render'),
    );
    const health = createHomeHealth({
      guard: async () => {
        guard();
        await isolation.check();
      },
      execute: (args, values) => docker(args, homeCommandEnvironment(values), 'probe'),
      prefix: context.prefix,
      environment: context.environment,
    });
    if (isLab || isVps) {
      // Dedicated hosts only; reject unrelated containers, volumes or networks.
      const acceptedIds = Object.values(record.accepted.containers)
        .map((c) => c.id)
        .sort();
      const list = (args) => {
        guard();
        assert.equal(readFileSync(join(hostPaths.dockerConfig, 'config.json'), 'utf8'), '{}\n');
        assert.deepEqual(readdirSync(hostPaths.dockerConfig), ['config.json']);
        return execFileSync('/usr/bin/docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
          cwd: hostPaths.code,
          env,
          encoding: 'utf8',
          timeout: 30000,
          maxBuffer: 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
          .trim()
          .split('\n')
          .filter(Boolean)
          .sort();
      };
      assert.deepEqual(list(['ps', '-aq', '--no-trunc']), acceptedIds);
      assert.deepEqual(
        list(['volume', 'ls', '-q']),
        ['avatars', 'staging-db', 'staging-redis'].map((v) => project + '_' + v).sort(),
      );
      assert.deepEqual(
        list(['network', 'ls', '--format', '{{.Name}}']),
        ['bridge', 'host', 'none', project + '_default'].sort(),
      );
      await isolation.check();
    }
    return runHomeLifecycle(
      { project, action, confirmation: 'OPERATE_ACCEPTED_HOME_RUNTIME' },
      record.accepted,
      {
        withLock: (callback) => callback(), // already inside the sole trusted lock
        verifyAcceptance: async (accepted) => {
          guard();
          assert.deepEqual(accepted, record.accepted);
          inspect();
        },
        inspect: () => inspect().observed,
        closeIngress: closed,
        assertIsolation: () => isolation.check(),
        executeDocker: async (args) => {
          await isolation.check();
          if (isVps) checkTrustedVpsRecovery(vps, guard);
          if (isLab) {
            assertLiveBoot();
            if (action === 'resume') verifyCapacity();
          }
          return docker(args, env, 'existing');
        },
        waitHealthy: async (id) => {
          assert.match(id, /^[a-f0-9]{64}$/);
          const end = Date.now() + 90_000;
          while (Date.now() < end) {
            await isolation.check();
            const item = Object.values(inspect().observed.containers).find((c) => c.id === id);
            assert.ok(item?.running && item.health !== 'unhealthy');
            if (item.health === 'healthy') return;
            await delay(1000);
          }
          throw new Error('Accepted container readiness timeout');
        },
        probeRuntime: async () => {
          if (isLab) verifyCapacity();
          await health.probeApi();
          await health.probeWeb();
          health.assertComplete();
          await isolation.check();
          if (isVps) checkTrustedVpsRecovery(vps, guard);
        },
      },
    );
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...extra] = process.argv.slice(2);
    assert.equal(extra.length, 0);
    if (command === 'resume-local') {
      await resumeTrustedHome();
      process.stdout.write('Accepted local resume PASS; ingress remains closed.\n');
    } else if (command === 'resume-vps') {
      await resumeTrustedVps();
      process.stdout.write('Accepted VPS resume PASS; ingress remains closed.\n');
    } else {
      const action = {
        'prepare-vm-boot': 'prepare-boot',
        'resume-vm-lab': 'resume',
        'maintenance-vm-lab': 'maintenance',
      }[command];
      await operateTrustedVmLab(action);
      process.stdout.write(
        'Accepted VM lab ' +
          action +
          ' PASS; no automatic boot, migration or ingress authorization.\n',
      );
    }
  } catch {
    process.stderr.write(
      'Accepted local resume rejected; inspect state manually; no ingress authorization.\n',
    );
    process.exitCode = 1;
  }
}
