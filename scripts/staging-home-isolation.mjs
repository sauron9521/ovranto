// HST07b.4: guarded first-install network/firewall integration.
// No standalone CLI, host activation, global ruleset edits or automatic cleanup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  homeAppAddresses,
  homeSubnet,
  homeGateway,
  homeDynamicRange,
} from './staging-home-addresses.mjs';
import { homeFilterCandidate } from './staging-home-filter.mjs';

const project = 'ovranto-staging-home';
const networkName = project + '_default';
const table = 'ovranto_staging_home';
const dependencies = ['postgres', 'redis', 'mailpit'];
const allowedServices = [...dependencies, 'api', 'landing', 'web', 'trainer', 'admin'];
const id = /^[a-f0-9]{64}$/;
export const dependencyCreate = Object.freeze([
  'create',
  '--no-build',
  '--pull',
  'never',
  '--no-recreate',
  ...dependencies,
]);
const sorted = (array) => [...array].sort();

export function validateIsolationNetwork(network, links, allowedIds) {
  assert.equal(network.Name, networkName);
  assert.match(network.Id, id);
  assert.equal(network.Driver, 'bridge');
  assert.equal(network.Scope, 'local');
  assert.equal(network.Internal, true);
  assert.equal(network.Ingress, false);
  assert.equal(network.EnableIPv6, false);
  assert.deepEqual(network.IPAM.Config, [
    { Subnet: homeSubnet, Gateway: homeGateway, IPRange: homeDynamicRange },
  ]);
  assert.equal(network.Labels?.['com.docker.compose.project'], project);
  assert.equal(network.Labels?.['com.docker.compose.network'], 'default');
  assert.deepEqual(network.Options ?? {}, {});
  const bridge = 'br-' + network.Id.slice(0, 12);
  assert.ok(Array.isArray(links) && links.length === 1);
  assert.equal(links[0].ifname, bridge);
  assert.equal(links[0].linkinfo?.info_kind, 'bridge');
  assert.ok(Number.isSafeInteger(links[0].ifindex) && links[0].ifindex > 0);
  for (const containerId of Object.keys(network.Containers ?? {})) {
    assert.match(containerId, id);
    assert.ok(allowedIds.has(containerId), 'Unexpected staging network member');
  }
  return { networkId: network.Id, bridge, ifindex: links[0].ifindex };
}

export function validateIsolationContainers(
  containers,
  model,
  { initial = false, networkId } = {},
) {
  assert.ok(Array.isArray(containers));
  const services = new Set();
  const ids = new Set();
  for (const container of containers) {
    const labels = container.Config?.Labels;
    const service = labels?.['com.docker.compose.service'];
    assert.ok((initial ? dependencies : allowedServices).includes(service));
    assert.equal(labels['com.docker.compose.project'], project);
    assert.equal(labels['com.docker.compose.oneoff']?.toLowerCase(), 'false');
    assert.equal(container.Name, '/' + project + '-' + service + '-1');
    assert.match(container.Id, id);
    assert.ok(!services.has(service) && !ids.has(container.Id));
    services.add(service);
    ids.add(container.Id);
    assert.equal(container.Config.Image, model.services[service].image);
    assert.equal(container.HostConfig.Privileged, false);
    assert.equal(container.HostConfig.NetworkMode, networkName);
    const attached = container.NetworkSettings.Networks ?? {};
    // Docker may defer the endpoint until the first start.
    if (!container.State.Running && Object.keys(attached).length === 0) {
      assert.equal(container.State.Status, 'created');
    } else {
      assert.deepEqual(Object.keys(attached), [networkName]);
      assert.ok(
        attached[networkName].NetworkID === networkId ||
          (!container.State.Running && attached[networkName].NetworkID === ''),
      );
    }
    assert.deepEqual(container.HostConfig.PortBindings ?? {}, {});
    assert.notEqual(container.HostConfig.PublishAllPorts, true);
    assert.ok(
      Object.values(container.NetworkSettings.Ports ?? {}).every(
        (binding) => binding === null || (Array.isArray(binding) && binding.length === 0),
      ),
    );
    assert.equal(container.HostConfig.RestartPolicy.Name, 'no');
    if (Object.hasOwn(homeAppAddresses, service)) {
      const endpoint = attached[networkName];
      assert.equal(endpoint?.IPAMConfig?.IPv4Address, homeAppAddresses[service]);
      if (container.State.Running) assert.equal(endpoint.IPAddress, homeAppAddresses[service]);
    }
    if (initial) {
      assert.equal(container.State.Status, 'created');
      assert.equal(container.State.Running, false);
    }
  }
  assert.ok(dependencies.every((service) => services.has(service)));
  if (initial) assert.equal(services.size, dependencies.length);
  return ids;
}

function snapshot(output) {
  const parsed = JSON.parse(output);
  assert.ok(Array.isArray(parsed.nftables));
  const rows = parsed.nftables.filter((entry) => !entry.metainfo);
  assert.equal(
    rows.filter((entry) => entry.table?.name === table && entry.table.family === 'inet').length,
    1,
  );
  const chains = rows.filter((entry) => entry.chain).map((entry) => entry.chain.name);
  assert.deepEqual(sorted(chains), sorted(['output_guard', 'input_guard', 'forwarded']));
  assert.equal(rows.length, 11);
  assert.equal(rows.filter((entry) => entry.rule).length, 7);
  for (const entry of rows.filter((row) => row.chain || row.rule)) {
    const value = entry.chain ?? entry.rule;
    assert.equal(value.family, 'inet');
    assert.equal(value.table, table);
  }
  const expected = {
    output_guard: ['output', 0],
    input_guard: ['input', -10],
    forwarded: ['forward', -10],
  };
  for (const { chain } of rows.filter((row) => row.chain)) {
    assert.equal(chain.type, 'filter');
    assert.equal(chain.policy, 'accept');
    assert.deepEqual([chain.hook, chain.prio], expected[chain.name]);
  }
  assert.deepEqual(
    sorted(rows.filter((entry) => entry.rule).map((entry) => entry.rule.chain)),
    sorted([
      'output_guard',
      'output_guard',
      'output_guard',
      'output_guard',
      'input_guard',
      'forwarded',
      'forwarded',
    ]),
  );
  return rows;
}

// Trusted caller supplies narrow read-only inspectors, an exact dependency
// create operation and nft transactions. This adapter never opens ingress.
export function createHomeIsolation(adapters) {
  for (const key of [
    'createDependencies',
    'network',
    'links',
    'containers',
    'caddyUid',
    'listTables',
    'checkRules',
    'applyRules',
    'readRules',
  ])
    assert.equal(typeof adapters[key], 'function');
  let accepted;
  let model;
  let attempted = false;
  const inspect = async (initial = false) => {
    const network = await adapters.network();
    const containers = await adapters.containers();
    const ids = validateIsolationContainers(containers, model, { initial, networkId: network.Id });
    for (const container of containers.filter((c) => c.State.Running)) {
      assert.ok(Object.hasOwn(network.Containers ?? {}, container.Id));
    }
    const identity = validateIsolationNetwork(
      network,
      await adapters.links('br-' + network.Id.slice(0, 12)),
      ids,
    );
    return {
      ...identity,
      dependencyIds: sorted(
        containers
          .filter((c) => dependencies.includes(c.Config.Labels['com.docker.compose.service']))
          .map((c) => c.Id),
      ),
    };
  };
  return {
    async prepare(value) {
      assert.equal(attempted, false);
      attempted = true;
      model = value;
      const tables = await adapters.listTables();
      assert.ok(
        !tables.some((t) => t.family === 'inet' && t.name === table),
        'Existing staging firewall table requires review',
      );
      const caddyUid = await adapters.caddyUid();
      // Check tool availability and syntax before creating any resources.
      await adapters.checkRules(
        'create table inet ' +
          table +
          '\n' +
          homeFilterCandidate({ caddyUid, networkId: '0'.repeat(64) }),
      );
      await adapters.createDependencies();
      const identity = await inspect(true);
      const rules =
        'create table inet ' +
        table +
        '\n' +
        homeFilterCandidate({ caddyUid, networkId: identity.networkId });
      await adapters.checkRules(rules);
      await adapters.applyRules(rules);
      const state = snapshot(await adapters.readRules());
      accepted = { identity, caddyUid, state };
      try {
        await this.check();
      } catch (error) {
        accepted = undefined;
        throw error;
      }
    },
    async check() {
      assert.ok(accepted, 'Isolation is not prepared');
      assert.ok(
        isDeepStrictEqual(await inspect(), accepted.identity),
        'Staging network identity drift',
      );
      assert.equal(await adapters.caddyUid(), accepted.caddyUid);
      assert.ok(
        isDeepStrictEqual(snapshot(await adapters.readRules()), accepted.state),
        'Staging firewall drift',
      );
    },
  };
}

// All live operations use fixed absolute binaries, no inherited environment,
// no shell and no arbitrary nft command interface. Only this table is created.
export function createTrustedIsolationCommands({ guard, verifyPath, paths }) {
  const binaries = {
    docker: '/usr/bin/docker',
    ip: '/usr/bin/ip',
    id: '/usr/bin/id',
    nft: '/usr/sbin/nft',
  };
  const env = {
    PATH: '/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    HOME: paths.private,
    DOCKER_CONFIG: paths.dockerConfig,
  };
  const run = (command, args) => {
    try {
      guard();
      verifyPath(binaries[command], 'executable');
      verifyPath(join(paths.dockerConfig, 'config.json'), 'file');
      assert.equal(lstatSync(join(paths.dockerConfig, 'config.json')).mode & 0o7777, 0o600);
      assert.equal(readFileSync(join(paths.dockerConfig, 'config.json'), 'utf8'), '{}\n');
      assert.deepEqual(readdirSync(paths.dockerConfig), ['config.json']);
      return execFileSync(binaries[command], args, {
        env,
        cwd: paths.code,
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch {
      throw new Error('Trusted staging isolation command failed');
    }
  };
  // Ubuntu nftables 1.0.9 rejects Node's stdin pipe as a non-regular file.
  // Stage only the generated rules under the already verified private root.
  const nftRules = (rules, check) => {
    let directory;
    try {
      guard();
      verifyPath(paths.private, 'directory');
      assert.equal(lstatSync(paths.private).mode & 0o7777, 0o700);
      directory = mkdtempSync(join(paths.private, 'nft-rules-'));
      verifyPath(directory, 'directory');
      assert.equal(lstatSync(directory).mode & 0o7777, 0o700);
      const file = join(directory, 'rules.nft');
      writeFileSync(file, rules, { flag: 'wx', mode: 0o600 });
      verifyPath(file, 'file');
      assert.equal(lstatSync(file).mode & 0o7777, 0o600);
      return run('nft', [...(check ? ['--check'] : []), '--file', file]);
    } catch {
      throw new Error('Trusted staging isolation command failed');
    } finally {
      if (directory) rmSync(directory, { recursive: true, force: true });
    }
  };
  const docker = (...args) => run('docker', ['--host', 'unix:///var/run/docker.sock', ...args]);
  const list = (text) => text.split('\n').filter(Boolean);
  return {
    network: () => {
      const result = JSON.parse(docker('network', 'inspect', networkName));
      assert.equal(result.length, 1);
      return result[0];
    },
    links: (bridge) => {
      assert.match(bridge, /^br-[a-f0-9]{12}$/);
      return JSON.parse(run('ip', ['-j', '-d', 'link', 'show', 'dev', bridge]));
    },
    containers: () => {
      const ids = list(
        docker(
          'ps',
          '-a',
          '--no-trunc',
          '--filter',
          'label=com.docker.compose.project=' + project,
          '--format',
          '{{.ID}}',
        ),
      );
      assert.ok(ids.length <= allowedServices.length && ids.every((value) => id.test(value)));
      return ids.length ? JSON.parse(docker('container', 'inspect', ...ids)) : [];
    },
    volumes: () => {
      const names = list(
        docker(
          'volume',
          'ls',
          '--filter',
          'label=com.docker.compose.project=' + project,
          '--format',
          '{{.Name}}',
        ),
      );
      assert.deepEqual(
        sorted(names),
        sorted(['avatars', 'staging-db', 'staging-redis'].map((name) => project + '_' + name)),
      );
      return JSON.parse(docker('volume', 'inspect', ...names));
    },
    caddyUid: () => Number(run('id', ['-u', 'caddy'])),
    listTables: () =>
      JSON.parse(run('nft', ['-j', 'list', 'tables']))
        .nftables.filter((row) => row.table)
        .map((row) => row.table),
    checkRules: (rules) => nftRules(rules, true),
    applyRules: (rules) => nftRules(rules, false),
    readRules: () => run('nft', ['-j', '-s', 'list', 'table', 'inet', table]),
  };
}
