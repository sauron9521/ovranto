import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'vitest';

// Use Node's real installed dependency graph, not the native Vitest React alias.
const mobileRequire = createRequire(new URL('../package.json', import.meta.url));

test('mobile hook libraries and renderers share the installed Expo React singleton', () => {
  const react = mobileRequire('react');
  const manifest = mobileRequire('./package.json');
  assert.equal(react.version, manifest.dependencies.react);
  for (const name of [
    'react-native',
    'react-dom',
    'react-native-web',
    'react-hook-form',
    '@tanstack/react-query',
  ]) {
    const dependencyRequire = createRequire(mobileRequire.resolve(name));
    assert.strictEqual(
      dependencyRequire('react'),
      react,
      `${name} resolves a different React instance`,
    );
  }
});
