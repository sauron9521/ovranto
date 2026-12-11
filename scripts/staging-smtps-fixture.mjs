// Isolated synthetic SMTP dependency rehearsal; never accepts external endpoints.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pullFixtureImage } from './ci-fixture-image-pull.mjs';
import { makeFixtureEnv } from './staging-env-fixture.mjs';
import { readPrivateStagingEnv } from './staging-env-preflight.mjs';
import { createMailOverlay } from './full-stack-staging-mail.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mailImage =
  'axllent/mailpit@sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e';
const probeImage =
  'python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'ovranto-smtps-'));
  const project = 'ovranto-smtps-' + randomBytes(8).toString('hex');
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C' };
  const path = join(directory, '.env.staging');
  const args = [
    'compose',
    '--project-name',
    project,
    '--env-file',
    path,
    '-f',
    'infra/docker/compose.staging.mail.yaml',
    '--profile',
    'mail-candidate',
  ];
  const docker = (...command) =>
    execFileSync('docker', command, {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const compose = (...command) => docker(...args, ...command);
  let cleanup = false;
  try {
    await writeFile(path, await makeFixtureEnv(), { mode: 0o600, flag: 'wx' });
    const values = await readPrivateStagingEnv(directory);
    const password = new URL(values.SMTP_URL).password;
    const { cert, key } = createMailOverlay(directory);
    const auth = join(directory, 'smtp.auth');
    // Files readable inside the nonroot container; host parent directory is 0700.
    await chmod(key, 0o444);
    await writeFile(auth, 'staging:' + password + '\n', { mode: 0o444, flag: 'wx' });
    env.STAGING_MAIL_DIR = directory;
    const model = JSON.parse(compose('config', '--format', 'json'));
    assert.equal(model.name, project);
    assert.deepEqual(Object.keys(model.services), ['mailpit']);
    assert.deepEqual(Object.keys(model.networks), ['default']);
    assert.equal(model.networks.default.internal, true);
    assert.equal(model.networks.default.name, project + '_default');
    assert.ok(!model.networks.default.external && !model.volumes);
    const service = model.services.mailpit;
    assert.equal(service.image, mailImage);
    assert.equal(service.pull_policy, 'never');
    assert.equal(service.user, '65534:65534');
    assert.ok(service.read_only && !service.privileged && !service.build);
    assert.ok(!service.ports?.length && !service.network_mode && !service.container_name);
    assert.ok(!Object.keys(service.environment ?? {}).length);
    assert.deepEqual(service.command, [
      '--smtp',
      '0.0.0.0:465',
      '--smtp-tls-cert',
      '/certs/smtp.crt',
      '--smtp-tls-key',
      '/certs/smtp.key',
      '--smtp-auth-file',
      '/certs/smtp.auth',
      '--smtp-require-tls',
      '--smtp-disable-rdns',
      '--smtp-allowed-recipients',
      '\\Afixture@example[.]test\\z',
    ]);
    assert.deepEqual(
      service.volumes.map((v) => [v.type, v.source, v.target, v.read_only]),
      [
        ['bind', cert, '/certs/smtp.crt', true],
        ['bind', key, '/certs/smtp.key', true],
        ['bind', auth, '/certs/smtp.auth', true],
      ],
    );
    await pullFixtureImage(mailImage, { docker });
    await pullFixtureImage(probeImage, { docker });
    cleanup = true;
    compose('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '60');
    const network = project + '_default';
    const inspected = JSON.parse(docker('network', 'inspect', network))[0];
    assert.ok(inspected.Internal && inspected.Labels['com.docker.compose.project'] === project);
    env.FIXTURE_SMTP_PASSWORD = password;
    const output = docker(
      'run',
      '--rm',
      '--pull',
      'never',
      '--network',
      network,
      '--read-only',
      '--user',
      '65534:65534',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--memory',
      '128m',
      '--cpus',
      '0.5',
      '--pids-limit',
      '32',
      '--env',
      'FIXTURE_SMTP_PASSWORD',
      '--mount',
      'type=bind,src=' + cert + ',dst=/fixture/smtp.crt,readonly',
      '--mount',
      'type=bind,src=' +
        join(root, 'infra/docker/staging-mail/probe.py') +
        ',dst=/fixture/probe.py,readonly',
      probeImage,
      'python',
      '/fixture/probe.py',
    );
    assert.match(output, /^Authenticated SMTPS PASS:/);
    console.log(output);
  } finally {
    try {
      if (cleanup) compose('down', '--volumes', '--remove-orphans');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

try {
  await main();
} catch {
  process.stderr.write('Disposable staging SMTPS fixture rejected.\n');
  process.exitCode = 1;
}
