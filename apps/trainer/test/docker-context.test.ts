import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('includes every declared workspace runtime dependency in the Trainer Docker source context', () => {
  const manifest = JSON.parse(read('../package.json')) as { dependencies: Record<string, string> };
  const patterns = read('../Dockerfile.dockerignore').split(/\r?\n/);
  const deny = patterns.indexOf('packages/*/**');
  expect(deny).toBeGreaterThan(-1);
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    if (version !== 'workspace:*') continue;
    const directory = name.replace('@ovranto/', 'packages/');
    expect(patterns.indexOf('!' + directory + '/**'), name).toBeGreaterThan(deny);
  }
  expect(patterns.indexOf('**/.env')).toBeGreaterThan(patterns.indexOf('!packages/domain/**'));
  expect(patterns.indexOf('**/node_modules')).toBeGreaterThan(
    patterns.indexOf('!packages/domain/**'),
  );
  expect(read('../Dockerfile')).toContain('test -f packages/domain/src/index.js');
});
