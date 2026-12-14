import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const helper = 'infra/release/runtime-package-managers.sh';

test('all six final stages strip global package managers; builders keep them', () => {
  for (const app of ['api', 'athlete', 'trainer', 'admin', 'website']) {
    const source = read('apps/' + app + '/Dockerfile');
    const stages = source.split(/^FROM /m).slice(1);
    const final = stages.filter((stage) => /^.* AS (runtime|migrate)\n/.test(stage));
    assert.equal(final.length, app === 'api' ? 2 : 1);
    for (const stage of stages) {
      if (final.includes(stage)) {
        assert.equal(stage.split(helper).length - 1, 1);
        assert.match(stage, /sh \/tmp\/runtime-package-managers\.sh --strip/);
        assert.ok(stage.indexOf('--strip') < stage.indexOf('USER node'));
        assert.doesNotMatch(stage, /npm install|pnpm .*install/);
      } else {
        assert.ok(!stage.includes(helper));
      }
    }
    assert.match(source, /RUN npm install --global pnpm@12\.18\.0/);
    const ignore = read('apps/' + app + '/Dockerfile.dockerignore');
    assert.match(
      ignore,
      /!infra\/\ninfra\/\*\*\n!infra\/release\/\n!infra\/release\/runtime-package-managers\.sh\n/,
    );
  }
});

test('the exact scoped helper removes entrypoints and libraries, not application deps', () => {
  const script = read(helper);
  for (const tool of ['npm', 'npx', 'corepack', 'pnpm', 'pnpx', 'yarn', 'yarnpkg']) {
    assert.ok(script.includes('/usr/local/bin/' + tool));
  }
  for (const path of [
    '/usr/local/lib/node_modules/npm',
    '/usr/local/lib/node_modules/corepack',
    '/opt/yarn-v*',
  ]) {
    assert.ok(script.includes(path));
  }
  assert.match(script, /test ! -L/);
  assert.match(script, /test -x \/usr\/local\/bin\/node/);
  assert.doesNotMatch(script, /\/app\/node_modules|apt-get|npm install/);
  assert.match(script, /--check\)/);
});

test('new full-stack build verifies non-root absence; historical publisher is unchanged', () => {
  const release = read('.github/workflows/release-full-stack.yml');
  assert.match(
    release,
    /bash infra\/release\/verify-node-base\.sh "\$tag"\n\s*bash infra\/release\/verify-runtime-package-managers\.sh "\$tag"/,
  );
  assert.match(
    release,
    /bash infra\/release\/verify-runtime-package-managers\.sh "gym-full-stack-\$component:\$GITHUB_SHA"/,
  );
  const verify = read('infra/release/verify-runtime-package-managers.sh');
  assert.match(verify, /--network none --read-only/);
  assert.match(verify, /--user node --cap-drop ALL/);
  assert.match(verify, /--check/);
  assert.doesNotMatch(
    read('.github/workflows/publish-full-stack-ghcr.yml'),
    /verify-runtime-package-managers/,
  );
});
