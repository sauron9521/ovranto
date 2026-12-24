import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

test('Next and Mobile ESLint configurations enforce downward-only FSD shared imports', () => {
  const next = readFileSync(new URL('../tooling/config/eslint-next.mjs', import.meta.url), 'utf8');
  const mobile = readFileSync(new URL('../apps/mobile/eslint.config.js', import.meta.url), 'utf8');

  for (const config of [next, mobile]) {
    assert.match(config, /src\/shared\/\*\*\/\*\.\{ts,tsx\}/);
    assert.match(config, /no-restricted-imports/);
    assert.match(config, /@\/features\/\*\*/);
    assert.match(config, /@\/app\/\*\*/);
  }
  assert.match(next, /@\/widgets\/\*\*/);
  for (const layer of ['entities', 'features', 'widgets', 'pages', 'app']) {
    assert.ok(next.includes(`'@${layer}',`));
    assert.ok(next.includes(`'@${layer}/**',`));
  }
  assert.match(mobile, /@\/screens\/\*\*/);

  for (const [name, config, layers] of [
    ['Next', next, ['entities', 'features', 'widgets', 'pages', 'app']],
    ['Mobile', mobile, ['entities', 'features', 'widgets', 'screens', 'app']],
  ]) {
    for (const layer of layers) {
      assert.ok(config.includes(`'@/${layer}',`), `${name} must block the ${layer} barrel`);
      assert.ok(config.includes(`'@/${layer}/**',`), `${name} must block nested ${layer} imports`);
    }
  }
});

test('Athlete ESLint rejects legacy and new aliases from shared code', async () => {
  const { ESLint } = await import('eslint');
  const cwd = fileURLToPath(new URL('../apps/athlete/', import.meta.url));
  const eslint = new ESLint({ cwd });
  for (const specifier of [
    '@/features/example',
    '@features/example',
    '@widgets/example',
    '@app/example',
  ]) {
    const [result] = await eslint.lintText(`import '${specifier}';`, {
      filePath: 'src/shared/alias-boundary-probe.ts',
    });
    assert.ok(
      result.messages.some((message) => message.ruleId === 'no-restricted-imports'),
      specifier,
    );
  }
  const [allowed] = await eslint.lintText("import '@shared/example';", {
    filePath: 'src/shared/alias-boundary-probe.ts',
  });
  assert.ok(!allowed.messages.some((message) => message.ruleId === 'no-restricted-imports'));
});

test('Mobile ESLint rejects legacy FileSystem imports in feature and shared code', async () => {
  const { ESLint } = await import('eslint');
  const cwd = fileURLToPath(new URL('../apps/mobile/', import.meta.url));
  const eslint = new ESLint({ cwd });
  for (const filePath of ['src/features/probe.ts', 'src/shared/probe.ts']) {
    for (const [source, rule] of [
      ["import { File } from 'expo-file-system/legacy';", 'no-restricted-imports'],
      ["export * from 'expo-file-system/legacy';", 'no-restricted-imports'],
      ["void import('expo-file-system/legacy');", 'no-restricted-syntax'],
      ["require('expo-file-system/legacy');", 'no-restricted-syntax'],
    ]) {
      const [result] = await eslint.lintText(source, { filePath });
      assert.ok(
        result.messages.some((message) => message.ruleId === rule),
        source,
      );
    }
    const [allowed] = await eslint.lintText("import { File } from 'expo-file-system';", {
      filePath,
    });
    assert.ok(
      !allowed.messages.some((message) =>
        ['no-restricted-imports', 'no-restricted-syntax'].includes(message.ruleId),
      ),
    );
  }
});
