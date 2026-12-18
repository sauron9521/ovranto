import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseRealApiShardConfig, selectRealApiSpecs } from './real-api-e2e-shards.mjs';
import { selectTrainerWebSpecs } from './trainer-real-api-suite.mjs';

const workspaceRoot = fileURLToPath(new URL('../', import.meta.url));
const integrationDir = fileURLToPath(new URL('../e2e/integration/', import.meta.url));
const specs = readdirSync(integrationDir, { recursive: true })
  .filter((name) => name.endsWith('.spec.ts'))
  .map((name) => name.replaceAll('\\', '/'))
  .sort();

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--trainer')) {
  throw new Error('Usage: run-real-api-e2e.mjs [--trainer]');
}
const shard = parseRealApiShardConfig();
if (args[0] === '--trainer' && shard.count !== 1) {
  throw new Error('The Trainer acceptance suite must run without CI shard settings');
}
const suite = args[0] === '--trainer' ? selectTrainerWebSpecs(specs) : specs;
const selectedSpecs = selectRealApiSpecs(suite, shard);
console.info(
  `Real-API browser shard ${shard.index}/${shard.count}: ${selectedSpecs.length} of ${specs.length} spec files`,
);

// Registration and login are intentionally rate-limited per client IP. All
// browser tests originate from loopback, so a single long-lived Nest server
// would incorrectly aggregate unrelated test users into one throttle bucket.
// Restart only the disposable Playwright-managed servers between spec files.
// Never relax security limits or skip a spec to make this suite green.
for (const spec of selectedSpecs) {
  console.info('Real-API browser integration: ' + spec);
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  const startedAt = performance.now();
  const result = spawnSync(
    command,
    [
      'exec',
      'playwright',
      'test',
      '--config',
      'playwright.integration.config.ts',
      'e2e/integration/' + spec,
    ],
    {
      cwd: workspaceRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      // Start the independent Trainer app only for its own browser spec.
      env: { ...process.env, WEB_E2E_TRAINER: spec.startsWith('trainer-web-') ? '1' : '0' },
    },
  );

  if (result.error) throw result.error;
  console.info(
    'Real-API browser timing: ' +
      JSON.stringify({
        spec,
        elapsedMs: Math.round(performance.now() - startedAt),
        status: result.status,
      }),
  );
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
