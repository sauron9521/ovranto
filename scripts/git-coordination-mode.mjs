import { execFileSync } from 'node:child_process';

// Read the committed policy, not an environment variable or dirty file.
// Repositories predating the policy retain their original guarded behavior.
export function isSingleAgentMode(cwd = process.cwd()) {
  const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const paths = execFileSync(
    'git',
    ['ls-tree', '--name-only', 'HEAD', '--', 'git-coordination-mode.json'],
    options,
  );
  if (!paths.trim()) return false;
  const policy = JSON.parse(
    execFileSync('git', ['show', 'HEAD:git-coordination-mode.json'], options),
  );
  if (policy.mode !== 'single-agent') throw new Error('Unknown Git coordination mode');
  return true;
}
