import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse } from 'yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflow = parse(read('.github/workflows/release-postgres-recovery-candidate.yml'));
const job = workflow.jobs.candidate;
const commands = job.steps.map((step) => step.run ?? '').join('\n');

test('database candidate is manual, exact-source and cannot publish packages or deploy', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.confirm_candidate.default, 'NO_BUILD');
  assert.equal(job.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(job.permissions, {
    contents: 'read',
    actions: 'read',
    checks: 'read',
    attestations: 'write',
    'id-token': 'write',
    'artifact-metadata': 'write',
  });
  assert.match(commands, /test "\$CONFIRM_CANDIDATE" = BUILD_RECOVERY_CANDIDATE/);
  assert.match(commands, /test "\$SOURCE_SHA" = "\$GITHUB_SHA"/);
  assert.match(commands, /bash scripts\/require-release-ci\.sh "\$SOURCE_SHA"/);
  assert.match(commands, /deploymentAuthorized:false,registryPublicationAuthorized:false/);
  assert.doesNotMatch(commands, /docker (push|login|compose)|\bssh\b/);
});

test('exact rehearsed image is archived, scanned and signed', () => {
  assert.match(commands, /verify\.sh "\$image" \| tee release\/rehearsal\.log/);
  assert.match(commands, /POSTGRES_ENTRYPOINT_UID_RESTART_PASS/);
  assert.match(commands, /docker save "\$tag"/);
  assert.match(commands, /validateSpdx/);
  assert.match(commands, /validateGrype/);
  assert.match(commands, /--source-digest "\$SOURCE_SHA"/);
  for (const file of [
    'image.tar.gz',
    'candidate.spdx.json',
    'candidate.grype.json',
    'rehearsal.log',
  ]) {
    assert.ok(commands.includes('sha256sum release/' + file));
  }
  const scan = job.steps.find((step) => step.uses?.startsWith('anchore/scan-action@'));
  assert.equal(scan.with['fail-build'], true);
  assert.equal(scan.with['severity-cutoff'], 'critical');
  const attest = job.steps.find((step) => step.uses?.startsWith('actions/attest@'));
  assert.equal(attest.with['subject-path'].trim(), 'release/image.tar.gz\nrelease/manifest.json');
});

test('runtime image replaces vulnerable UID helper and fixtures remain isolated', () => {
  const dockerfile = read('infra/recovery/pgbackrest/runtime.Dockerfile');
  assert.match(dockerfile, /^FROM postgres:17-alpine@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /pgbackrest=2\.58\.0-r0/);
  assert.match(dockerfile, /apk upgrade --no-cache/);
  const packageInstall = dockerfile.split('apk add --no-cache')[1].split('&& for script')[0];
  for (const floor of [
    'krb5-libs>=1.22.5-r0',
    'busybox>=1.37.0-r35',
    'busybox-binsh>=1.37.0-r35',
    'ssl_client>=1.37.0-r35',
  ]) {
    assert.ok(packageInstall.includes("'" + floor + "'"), floor);
  }
  assert.match(dockerfile, /su-exec=0\.3-r0/);
  assert.match(dockerfile, /rm \/usr\/local\/bin\/gosu/);
  assert.match(dockerfile, /docker-ensure-initdb\.sh/);

  assert.match(dockerfile, /\/usr\/local\/bin\/postgres/);
  assert.doesNotMatch(dockerfile, /^(USER|ENTRYPOINT|CMD|ENV)\b/m);
  const fixture = read('infra/recovery/pgbackrest/verify.sh');
  assert.match(fixture, /--network none --read-only --user postgres/);
  assert.match(fixture, /--cap-drop ALL/);
  assert.match(fixture, /--security-opt no-new-privileges/);
  assert.match(fixture, /src=\$work\/fixture\.sh,dst=\/fixture\.sh,readonly/);
  assert.match(fixture, /runtime\.Dockerfile/);
  assert.match(fixture, /--network none --read-only --user root/);
  assert.match(fixture, /entrypoint-fixture\.sh/);
  const entrypoint = read('infra/recovery/pgbackrest/entrypoint-fixture.sh');
  assert.match(entrypoint, /POSTGRES_ENTRYPOINT_UID_RESTART_PASS/);
  assert.match(entrypoint, /SELECT id FROM entrypoint_fixture/);
  assert.match(entrypoint, /State:/);
  assert.match(entrypoint, /\/proc\/\$pid\/status/);
  assert.doesNotMatch(entrypoint, /kill -0/);
  assert.doesNotMatch(fixture, /--cap-add KILL/);
});

test('failed scans preserve diagnostics without allowing attestation or candidate upload', () => {
  const scan = job.steps.find((step) => step.uses?.startsWith('anchore/scan-action@'));
  const diagnostics = job.steps.find(
    (step) => step.name === 'Preserve security diagnostics even on scan failure',
  );
  assert.equal(scan['continue-on-error'], undefined);
  assert.equal(diagnostics.if, 'always()');
  assert.equal(
    diagnostics.with.path.trim(),
    'release/candidate.spdx.json\nrelease/candidate.grype.json\nrelease/rehearsal.log',
  );
  assert.ok(diagnostics.with.name.startsWith('postgres-recovery-security-'));
  for (const step of job.steps.slice(job.steps.indexOf(diagnostics) + 1)) {
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
});

test('encrypted WAL outage fixture requires actual failure, queued segments and exact recovery', () => {
  const fixture = read('infra/recovery/pgbackrest/fixture.sh');
  for (const setting of ['archive-async=n', 'expire-auto=n']) {
    assert.ok(fixture.includes(setting));
  }
  const markers = [
    'chmod 000 /repo',
    'SELECT failed_count FROM pg_stat_archiver;',
    'WAL_OUTAGE_BACKLOG_PRESERVED',
    'WAL_OUTAGE_RETRY_AND_HASH_PASS',
    'WAL_OUTAGE_NAMED_PITR_PASS',
  ];
  let cursor = fixture.indexOf(markers[0]);
  assert.ok(cursor >= 0);
  for (const marker of markers.slice(1)) {
    const next = fixture.indexOf(marker, cursor + 1);
    assert.ok(next > cursor, marker);
    cursor = next;
  }
  assert.match(fixture, /archive_status\/\$wal\.ready/);
  assert.match(fixture, /archive_status\/\$later_wal\.ready/);
  assert.match(fixture, /archive_status\/\$wal\.done/);
  assert.match(fixture, /archive_status\/\$later_wal\.done/);
  assert.match(fixture, /sha256sum "\$root\/retrieved\/\$wal"/);
  assert.match(fixture, /sha256sum "\$root\/retrieved\/\$later_wal"/);
  assert.match(fixture, /--type=name --target=ovranto_encrypted_target/);
  assert.doesNotMatch(fixture, /archive_command = 'true'/);
});

test('manual published-image verification preserves exact-image outage evidence', () => {
  const published = parse(read('.github/workflows/verify-postgres-recovery-physical-copy.yml'));
  const steps = published.jobs['physical-copy'].steps;
  const verify = steps.findIndex(
    (step) => step.name === 'Independently verify exact publication evidence and signatures',
  );
  const outage = steps.findIndex(
    (step) => step.name === 'Rehearse repository outage and PITR on exact published image',
  );
  const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(verify >= 0 && verify < outage && outage < upload);
  const commands = steps[outage].run;
  assert.match(
    commands,
    /jq -er \.registryDigest infra\/release\/postgres-recovery-publication\.json/,
  );
  assert.match(commands, /verify\.sh "\$image" \| tee publication-check\/wal-outage\.log/);
  for (const marker of [
    'WAL_OUTAGE_BACKLOG_PRESERVED',
    'WAL_OUTAGE_RETRY_AND_HASH_PASS',
    'WAL_OUTAGE_NAMED_PITR_PASS',
  ]) {
    assert.ok(commands.includes('grep -Fx ' + marker + ' publication-check/wal-outage.log'));
  }
  assert.equal(steps[outage]['continue-on-error'], undefined);
  assert.equal(steps[upload].with.path, 'publication-check/');
});
