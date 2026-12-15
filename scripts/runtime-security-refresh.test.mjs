import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { baseImage, previousBaseImage } from './full-stack-release.mjs';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const helper = 'infra/release/runtime-security-refresh.sh';

test('all six final stages use the reviewed base and exact targeted security upgrade', () => {
  for (const app of ['api', 'athlete', 'trainer', 'admin', 'website']) {
    const source = read('apps/' + app + '/Dockerfile');
    assert.ok(source.includes('ARG NODE_BASE_IMAGE=' + baseImage + '\n'));
    assert.ok(!source.includes(previousBaseImage));
    const stages = source.split(/^FROM /m).slice(1);
    const final = stages.filter((stage) => /^.* AS (runtime|migrate)\n/.test(stage));
    assert.equal(final.length, app === 'api' ? 2 : 1);
    for (const stage of stages) {
      if (final.includes(stage)) {
        assert.equal(stage.split(helper).length - 1, 1);
        assert.match(stage, /sh \/tmp\/runtime-security-refresh\.sh --upgrade/);
        assert.ok(stage.indexOf('--upgrade') < stage.indexOf('--strip'));
        assert.ok(stage.indexOf('--upgrade') < stage.indexOf('USER node'));
      } else assert.ok(!stage.includes(helper));
    }
    const ignore = read('apps/' + app + '/Dockerfile.dockerignore');
    assert.match(
      ignore,
      /infra\/\*\*\n!infra\/release\/\n!infra\/release\/runtime-package-managers\.sh\n!infra\/release\/runtime-security-refresh\.sh\n/,
    );
  }
});

test('exact Debian package versions, no broad upgrade or unsigned repositories', () => {
  const script = read(helper);
  assert.match(script, /glibc='2\.41-12\+deb13u6'/);
  assert.match(script, /openssl='3\.5\.10-1~deb13u1'/);
  assert.match(script, /apt-get install -y --no-install-recommends --only-upgrade/);
  assert.match(script, /"libc6=\$glibc" "libc-bin=\$glibc"/);
  assert.match(script, /dpkg-query/);
  assert.match(script, /process\.versions\.node!=="24\.24\.0"/);
  assert.match(script, /process\.versions\.openssl!=="3\.5\.10"/);
  assert.doesNotMatch(
    script,
    /apt-get (dist-upgrade|upgrade)|--allow-unauthenticated|--allow-downgrades|trusted=yes/,
  );
});

test('new release build and archive reload check exact current base and patched runtime', () => {
  const workflow = read('.github/workflows/release-full-stack.yml');
  assert.ok(workflow.includes(baseImage));
  assert.equal((workflow.match(/verify-current-base/g) ?? []).length, 2);
  assert.equal((workflow.match(/verify-runtime-security-refresh\.sh/g) ?? []).length, 2);
  const verify = read('infra/release/verify-runtime-security-refresh.sh');
  assert.match(verify, /--network none --read-only/);
  assert.match(verify, /--user node --cap-drop ALL/);
  assert.match(verify, /--check/);
  assert.doesNotMatch(
    read('.github/workflows/publish-full-stack-ghcr.yml'),
    /verify-current-base|verify-runtime-security-refresh/,
  );
});

test('API-only builder uses the same fixed base and verifies new images after build and reload', () => {
  const workflow = read('.github/workflows/release-artifacts.yml');
  assert.ok(workflow.includes(baseImage));
  assert.doesNotMatch(workflow, /docker pull --platform linux\/amd64 node:24-trixie-slim\n/);
  assert.equal((workflow.match(/verify-runtime-security-refresh\.sh/g) ?? []).length, 2);
  assert.equal((workflow.match(/verify-runtime-package-managers\.sh/g) ?? []).length, 2);
  assert.doesNotMatch(
    read('.github/workflows/publish-ghcr.yml'),
    /verify-runtime-security-refresh/,
  );
});
