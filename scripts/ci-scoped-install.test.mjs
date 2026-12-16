import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { parse } from 'yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflow = (name) => parse(read('.github/workflows/' + name + '.yml'));
const install = (job) =>
  job.steps.filter((step) =>
    /^pnpm (?:--filter [^ ]+ )*install --frozen-lockfile$/.test(step.run ?? ''),
  );

test('focused jobs install root tooling and complete transitive workspace scopes', () => {
  const expected = {
    ci: {
      'web-browser-e2e': ['athlete', 'mobile'],
      'admin-browser-e2e': ['api', 'admin'],
      'landing-browser-e2e': ['website'],
      'mobile-ios-dev-linux': ['mobile'],
      'api-coverage': ['api'],
      'api-migration': ['api'],
      'api-docker': ['api'],
      'api-e2e-suite': ['api', 'api-client', 'admin'],
    },
    'web-integration': { 'browser-api-suite': ['api', 'athlete', 'trainer'] },
  };
  for (const [name, scopes] of Object.entries(expected)) {
    const { jobs } = workflow(name);
    for (const [id, packages] of Object.entries(scopes)) {
      const job = jobs[id];
      const steps = install(job);
      assert.equal(steps.length, 1, id);
      assert.equal(
        steps[0].run,
        'pnpm --filter ovranto ' +
          packages.map((pkg) => '--filter @ovranto/' + pkg + '...').join(' ') +
          ' install --frozen-lockfile',
        id,
      );
      assert.equal(steps[0].if, undefined, id);
      assert.equal(steps[0]['continue-on-error'], undefined, id);
      assert.ok(
        job.steps.findIndex((step) => step.uses === './.github/actions/setup-workspace') <
          job.steps.indexOf(steps[0]),
        id,
      );
    }
  }
});

test('full graph checks keep full installs', () => {
  const { jobs } = workflow('ci');
  for (const id of ['tooling-contracts', 'quality-workspaces']) {
    assert.equal(install(jobs[id]).length, 1, id);
    assert.equal(install(jobs[id])[0].run, 'pnpm install --frozen-lockfile', id);
  }
});

test('cross-workspace commands are explicitly represented in focused install scopes', () => {
  assert.match(
    read('apps/athlete/playwright.integration.config.ts'),
    /pnpm --filter @ovranto\/trainer exec next dev/,
  );
  const root = JSON.parse(read('package.json'));
  assert.match(root.scripts['api:types'], /pnpm --filter @ovranto\/api-client generate/);
  assert.match(root.scripts['api:contract:check'], /pnpm api:contract:generate/);
  assert.match(root.scripts['api:contract:generate'], /pnpm exec prettier/);
});
