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

for (const app of ['athlete', 'trainer', 'admin', 'website']) {
  test(`${app} shares the installed React instance with ui-web and its Radix Slot`, () => {
    const require = createRequire(new URL(`../apps/${app}/package.json`, import.meta.url));
    const react = require('react');
    const uiRequire = createRequire(require.resolve('@ovranto/ui-web'));
    assert.strictEqual(
      uiRequire('react'),
      react,
      `${app}: ui-web resolves a different React instance`,
    );

    // Resolve the dependency from its owner, not from the consuming app or root.
    const slotRequire = createRequire(uiRequire.resolve('@radix-ui/react-slot'));
    assert.strictEqual(
      slotRequire('react'),
      react,
      `${app}: ui-web Radix Slot resolves a different React instance`,
    );
  });
}
