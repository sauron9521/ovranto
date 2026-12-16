import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'vitest';

for (const app of ['athlete', 'trainer', 'admin', 'website']) {
  test(`${app} resolves its declared React singleton without test aliases`, () => {
    const require = createRequire(new URL(`../apps/${app}/package.json`, import.meta.url));
    const manifest = require('./package.json');
    const react = require('react');
    assert.equal(react.version, manifest.dependencies.react);
    for (const name of ['react-dom', 'react-hook-form', '@tanstack/react-query']) {
      if (!manifest.dependencies[name]) continue;
      const dependencyRequire = createRequire(require.resolve(name));
      assert.strictEqual(
        dependencyRequire('react'),
        react,
        `${app}: ${name} resolves a different React instance`,
      );
    }
  });
}
