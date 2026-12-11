// Disposable PostgreSQL/Redis rehearsal only. Never accept real endpoints or credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pullFixtureImage } from './ci-fixture-image-pull.mjs';
import { makeFixtureEnv } from './staging-env-fixture.mjs';
import { readPrivateStagingEnv } from './staging-env-preflight.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const file = 'infra/docker/compose.staging.stateful.yaml';
const pgImage =
  'postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32';
const redisImage =
  'redis:8-alpine@sha256:7958cfbb9d152f87dadfbc89f1b0b15938f0b81ff8982feb327476f4911935c3';

let phase = 'setup';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'ovranto-stateful-'));
  const project = 'ovranto-stateful-' + randomBytes(8).toString('hex');
  let cleanup = false;
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: 'C',
    DOCKER_CONFIG: process.env.DOCKER_CONFIG,
  };
  if (!env.DOCKER_CONFIG) delete env.DOCKER_CONFIG;
  const args = [
    'compose',
    '--project-name',
    project,
    '--env-file',
    join(directory, '.env.staging'),
    '-f',
    file,
    '--profile',
    'stateful-candidate',
  ];
  const docker = (command, input) =>
    execFileSync('docker', command, {
      cwd: root,
      env,
      encoding: 'utf8',
      input,
      timeout: 120_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  const compose = (...command) => docker([...args, ...command]);
  try {
    await writeFile(join(directory, '.env.staging'), await makeFixtureEnv(), {
      mode: 0o600,
      flag: 'wx',
    });
    const values = await readPrivateStagingEnv(directory);
    const dbPassword = new URL(values.DATABASE_URL).password;
    const redisPassword = new URL(values.REDIS_URL).password;
    const acl = join(directory, 'users.acl');
    // Only a disposable password hash, readable by the nonroot container.
    // The containing host directory is 0700.
    await writeFile(
      acl,
      'user default on resetpass #' +
        createHash('sha256').update(redisPassword).digest('hex') +
        ' ~* &* +@all -@dangerous\n',
      { mode: 0o444, flag: 'wx' },
    );
    Object.assign(env, {
      STAGING_BOOTSTRAP_PASSWORD: randomBytes(32).toString('hex'),
      STAGING_DB_PASSWORD: dbPassword,
      STAGING_REDIS_PASSWORD: redisPassword,
      STAGING_REDIS_ACL_FILE: acl,
    });
    phase = 'validate isolated Compose model';
    const config = JSON.parse(compose('config', '--format', 'json'));
    assert.equal(config.name, project);
    assert.deepEqual(Object.keys(config.services).sort(), ['postgres', 'redis']);
    assert.equal(config.networks.default.internal, true);
    assert.equal(config.networks.default.name, project + '_default');
    assert.ok(!config.networks.default.external);
    assert.deepEqual(Object.keys(config.volumes).sort(), ['staging-db', 'staging-redis']);
    for (const [key, volume] of Object.entries(config.volumes)) {
      assert.equal(volume.name, project + '_' + key);
      assert.ok(!volume.external);
    }
    const permitted = {
      postgres: [
        ['volume', 'staging-db', '/var/lib/postgresql/data'],
        [
          'bind',
          join(root, 'infra/docker/staging-state/init-role.sh'),
          '/docker-entrypoint-initdb.d/10-staging-role.sh',
        ],
      ],
      redis: [
        ['volume', 'staging-redis', '/data'],
        ['bind', join(root, 'infra/docker/staging-state/redis.conf'), '/etc/redis/redis.conf'],
        ['bind', acl, '/etc/redis/users.acl'],
      ],
    };
    for (const [name, service] of Object.entries(config.services)) {
      assert.equal(service.image, name === 'postgres' ? pgImage : redisImage);
      assert.equal(service.pull_policy, 'never');
      assert.ok(!service.build && !service.ports?.length && !service.container_name);
      assert.ok(!service.privileged && !service.network_mode);
      assert.deepEqual(Object.keys(service.networks), ['default']);
      assert.deepEqual(
        service.volumes.map((v) => [v.type, v.source, v.target]),
        permitted[name],
      );
      assert.ok(service.volumes.filter((v) => v.type === 'bind').every((v) => v.read_only));
    }
    // The actual runtime test uses only already reviewed pinned dependency images.
    // CI may need to pull these public dependencies, never application images.
    phase = 'pull pinned PostgreSQL image';
    await pullFixtureImage(pgImage, { docker: (...args) => docker(args) });
    phase = 'pull pinned Redis image';
    await pullFixtureImage(redisImage, { docker: (...args) => docker(args) });
    phase = 'start isolated services';
    cleanup = true;
    compose('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '90');
    phase = 'verify PostgreSQL and Redis authentication and permissions';
    const pg = (sql) =>
      compose(
        'exec',
        '-T',
        'postgres',
        'sh',
        '-ec',
        'PGPASSWORD="$STAGING_DB_PASSWORD" psql -X -h 127.0.0.1 -U ovranto_staging -d ovranto_staging -At -v ON_ERROR_STOP=1 -c "$1"',
        'pg',
        sql,
      );
    assert.equal(
      pg("SELECT current_user || ':' || current_database()"),
      'ovranto_staging:ovranto_staging',
    );
    assert.equal(
      pg(
        'SELECT (NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)::text FROM pg_roles WHERE rolname=current_user',
      ),
      'true',
    );
    assert.throws(() =>
      compose(
        'exec',
        '-T',
        'postgres',
        'sh',
        '-ec',
        'PGPASSWORD=wrong-fixture psql -X -h 127.0.0.1 -U ovranto_staging -d ovranto_staging -Atqc "SELECT 1"',
      ),
    );
    assert.throws(() => pg('CREATE ROLE fixture_forbidden LOGIN'));
    pg('CREATE TABLE fixture_state (id integer PRIMARY KEY); INSERT INTO fixture_state VALUES (1)');
    const redis = (...command) => compose('exec', '-T', 'redis', 'redis-cli', '--raw', ...command);
    assert.match(
      compose('exec', '-T', 'redis', 'sh', '-ec', 'unset REDISCLI_AUTH; redis-cli --raw PING'),
      /NOAUTH/,
    );
    assert.match(
      compose(
        'exec',
        '-T',
        'redis',
        'sh',
        '-ec',
        'REDISCLI_AUTH=wrong-fixture redis-cli --raw PING',
      ),
      /NOAUTH|WRONGPASS/,
    );
    assert.equal(redis('PING'), 'PONG');
    assert.match(redis('CONFIG', 'SET', 'maxmemory', '0'), /NOPERM/);
    assert.equal(redis('SET', 'fixture:counter', '2', 'EX', '300'), 'OK');
    phase = 'verify persistence after restart';
    compose('stop', 'postgres', 'redis');
    compose('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '90');
    assert.equal(pg('SELECT id FROM fixture_state'), '1');
    assert.equal(redis('GET', 'fixture:counter'), '2');
    const ttl = Number(redis('TTL', 'fixture:counter'));
    assert.ok(ttl > 0 && ttl <= 300);
    console.log(
      'Stateful staging fixture PASS: authenticated PostgreSQL role, Redis ACL, private network/volumes and retained data after restart.',
    );
  } finally {
    try {
      if (cleanup) {
        try {
          compose('down', '--volumes', '--remove-orphans');
        } catch (error) {
          console.error('Disposable staging stateful fixture cleanup failed.');
          throw error;
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

try {
  await main();
} catch {
  process.stderr.write('Disposable staging stateful fixture rejected during ' + phase + '.\n');
  process.exitCode = 1;
}
