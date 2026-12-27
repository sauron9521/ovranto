import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { subjectExportTestDatabase } from './subject-export-candidate.js';

const run = promisify(execFile);
const source = 'privacy_restore_source_test';
const target = 'privacy_restore_target_test';
const archive = '/tmp/privacy-fixture.dump';

async function command(
  phase: string,
  executable: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; cwd?: string; timeout?: number } = {},
) {
  try {
    const { stdout } = await run(executable, args, {
      timeout: 30_000,
      maxBuffer: 1_048_576,
      ...options,
    });
    return stdout.trim();
  } catch {
    // Do not include command arguments, connection strings or process output.
    throw new Error('privacy restore fixture: ' + phase);
  }
}

/** Test-only, disposable PostgreSQL. No caller-supplied DB or container target. */
export async function startPrivacyRestoreFixture() {
  subjectExportTestDatabase(process.env);
  if (process.env.OVRANTO_PRIVACY_RESTORE_REHEARSAL !== '1' || process.env.DOCKER_HOST) {
    throw new Error('privacy restore fixture: explicit local Docker context required');
  }
  const context = await command('context lookup', 'docker', ['context', 'show']);
  if (!context) throw new Error('privacy restore fixture: missing Docker context');
  const docker = (phase: string, args: string[], env = process.env) =>
    command(phase, 'docker', ['--context', context, ...args], { env });
  const endpoint = await docker('context inspection', [
    'context',
    'inspect',
    context,
    '--format',
    '{{.Endpoints.docker.Host}}',
  ]);
  if (!endpoint.startsWith('unix:///')) {
    throw new Error('privacy restore fixture: nonlocal Docker context');
  }

  const owner = randomUUID();
  const name = 'ovranto-privacy-restore-' + owner;
  const label = 'com.ovranto.privacy-fixture=' + owner;
  const password = randomBytes(24).toString('hex');
  let container = '';
  const inside = async (phase: string, args: string[]) => {
    if (!container) throw new Error('privacy restore fixture: missing owned container');
    return docker(phase, ['exec', container, ...args]);
  };
  const close = async () => {
    // A run that timed out may have created a container. Discover only this
    // unpredictable name AND ownership label, not other Docker resources.
    const found = await docker('cleanup lookup', [
      'ps',
      '-aq',
      '--no-trunc',
      '--filter',
      'label=' + label,
      '--filter',
      'name=^/' + name + '$',
    ]);
    if (!found) return;
    if (!/^[a-f0-9]{64}$/.test(found) || (container && found !== container)) {
      throw new Error('privacy restore fixture: ambiguous cleanup ownership');
    }
    await docker('cleanup', ['rm', '-f', found]);
  };

  try {
    container = await docker(
      'container start',
      [
        'run',
        '--rm',
        '--detach',
        '--pull=never',
        '--name',
        name,
        '--label',
        label,
        '--tmpfs',
        '/var/lib/postgresql/data:rw,size=512m',
        '--tmpfs',
        '/tmp:rw,size=128m',
        '-e',
        'POSTGRES_PASSWORD',
        '-e',
        'POSTGRES_DB=' + source,
        '-p',
        '127.0.0.1::5432',
        'postgres:17-alpine',
      ],
      { ...process.env, POSTGRES_PASSWORD: password },
    );
    if (!/^[a-f0-9]{64}$/.test(container)) {
      throw new Error('privacy restore fixture: invalid container identity');
    }
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        await inside('ready check', [
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'postgres',
          '-d',
          source,
        ]);
        ready = true;
        break;
      } catch {
        await delay(500);
      }
    }
    if (!ready) throw new Error('privacy restore fixture: PostgreSQL not ready');
    const binding = await docker('port lookup', ['port', container, '5432/tcp']);
    const match = /^127\.0\.0\.1:([0-9]+)$/.exec(binding);
    if (!match) throw new Error('privacy restore fixture: unexpected port binding');
    const url = (db: string) =>
      'postgresql://postgres:' + password + '@127.0.0.1:' + match[1] + '/' + db + '?schema=public';

    await command(
      'migration',
      'pnpm',
      ['exec', 'prisma', 'migrate', 'deploy', '--config', 'prisma7.config.ts'],
      {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        env: { ...process.env, DATABASE_URL: url(source), TEST_DATABASE_URL: url(source) },
        timeout: 90_000,
      },
    );
    const digest = async () => {
      const value = (await inside('archive checksum', ['sha256sum', archive])).split(' ')[0];
      if (!value || !/^[a-f0-9]{64}$/.test(value)) {
        throw new Error('privacy restore fixture: invalid archive checksum');
      }
      return value;
    };
    return {
      sourceUrl: url(source),
      targetUrl: url(target),
      sourceDatabase: source,
      targetDatabase: target,
      async backup() {
        await inside('backup', [
          'pg_dump',
          '-U',
          'postgres',
          '-d',
          source,
          '--format=custom',
          '--no-owner',
          '--no-acl',
          '--file=' + archive,
        ]);
        return digest();
      },
      async restore(expectedDigest: string) {
        if ((await digest()) !== expectedDigest) {
          throw new Error('privacy restore fixture: archive digest mismatch');
        }
        await inside('create empty target', ['createdb', '-U', 'postgres', target]);
        const tables = await inside('verify target empty', [
          'psql',
          '-U',
          'postgres',
          '-d',
          target,
          '-At',
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'",
        ]);
        if (tables !== '0') throw new Error('privacy restore fixture: target not empty');
        await inside('restore', [
          'pg_restore',
          '-U',
          'postgres',
          '-d',
          target,
          '--no-owner',
          '--no-acl',
          '--single-transaction',
          '--exit-on-error',
          archive,
        ]);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
