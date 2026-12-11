// Real isolated PostgreSQL/Redis/media probe with a synthetic migration ledger.
import assert from 'node:assert/strict';
import { pullFixtureImage } from './ci-fixture-image-pull.mjs';
import { withStagingIntegration } from './staging-integration-fixture.mjs';
import {
  createDataProbe,
  assertDataContinuity,
  assertForwardLedger,
} from './staging-data-continuity.mjs';
import { identity, targets } from './full-stack-release.mjs';

const images = Object.fromEntries(
  Object.entries(targets(identity('sauron9521/gym-platform', 'a'.repeat(40), '1'))).map(
    ([c, ref], i) => [c, ref.split(':')[0] + '@sha256:' + String(i + 1).repeat(64)],
  ),
);

try {
  await withStagingIntegration(images, async (context) => {
    const { compose, docker, model, dependencyImages } = context;
    const pgImage = model.services.postgres.image;
    for (const image of dependencyImages) {
      await pullFixtureImage(image, { docker, platform: 'linux/amd64' });
    }
    try {
      compose(
        'up',
        '-d',
        '--no-build',
        '--pull',
        'never',
        '--wait',
        '--wait-timeout',
        '90',
        'postgres',
        'redis',
        'mailpit',
      );
      // No application image starts here, so explicitly create its unused fixture volume.
      const volume = model.volumes.avatars.name;
      assert.throws(() => docker('volume', 'inspect', volume));
      assert.equal(
        docker(
          'volume',
          'create',
          '--label',
          'com.docker.compose.project=' + model.name,
          '--label',
          'com.docker.compose.volume=avatars',
          volume,
        ),
        volume,
      );
      const info = JSON.parse(docker('volume', 'inspect', volume))[0];
      assert.equal(info.Labels['com.docker.compose.project'], model.name);
      assert.equal(info.Labels['com.docker.compose.volume'], 'avatars');
      const media = (script, ...args) =>
        docker(
          'run',
          '--rm',
          '--pull',
          'never',
          '--network',
          'none',
          '--read-only',
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--memory',
          '64m',
          '--pids-limit',
          '32',
          '--mount',
          'type=volume,src=' + volume + ',dst=/avatars',
          '--entrypoint',
          'sh',
          pgImage,
          '-ec',
          script,
          'media',
          ...args,
        );
      const sql = (statement) =>
        compose(
          'exec',
          '-T',
          'postgres',
          'sh',
          '-ec',
          'PGPASSWORD="$STAGING_DB_PASSWORD" psql -X -Atq -v ON_ERROR_STOP=1 -h 127.0.0.1 -U ovranto_staging -d ovranto_staging -c "$1"',
          'pg',
          statement,
        );
      sql(
        "CREATE TABLE public._prisma_migrations(migration_name text PRIMARY KEY,checksum text,finished_at timestamptz,rolled_back_at timestamptz); INSERT INTO public._prisma_migrations VALUES ('fixture_baseline','" +
          'a'.repeat(64) +
          "',now(),NULL)",
      );
      const probe = createDataProbe(context, {
        write: (name, value) =>
          media('umask 022; set -C; printf %s "$2" > "/avatars/$1"', name, value),
        hash: (name) => media('sha256sum "/avatars/$1" | cut -d " " -f1', name),
      });
      const before = probe.seed();
      assert.equal(probe.read().fingerprint, before.fingerprint);
      const backup = probe.backup();
      assert.equal(backup.verify(), backup.sha256);
      sql(
        "ALTER TABLE public.ovranto_rehearsal_continuity ADD COLUMN fixture_added text; INSERT INTO public._prisma_migrations VALUES ('fixture_expand','" +
          'b'.repeat(64) +
          "',now(),NULL)",
      );
      const after = probe.read();
      assert.notEqual(after.fingerprint, before.fingerprint);
      assertForwardLedger(before.ledger, after.ledger);
      assertDataContinuity(before, after);
      assert.equal(probe.read().fingerprint, after.fingerprint);
      assert.equal(backup.verify(), backup.sha256);
      probe.tamperBackupForFixture();
      assert.throws(() => backup.verify());
      sql(
        "UPDATE public._prisma_migrations SET finished_at=NULL WHERE migration_name='fixture_expand'",
      );
      assert.throws(() => probe.read());
      console.log(
        'Data continuity PASS: real authenticated dependencies, schema/ledger fingerprint, synthetic forward expansion, retained row/Redis TTL/avatar, private dump and tamper refusal.',
      );
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  });
} catch {
  console.error('Disposable data continuity fixture rejected.');
  process.exitCode = 1;
}
