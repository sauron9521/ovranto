// Manual first-install entrypoint; no automatic start, ingress or recovery.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFirstInstallClosed,
  createTrustedHomeCommands,
  readHomeInstallRequest,
  verifyTrustedHomePaths,
} from './staging-home-executor.mjs';
import { installHomeCandidate } from './staging-home-install.mjs';

export async function firstInstallTrustedHome(onStage = () => {}, profile = 'home') {
  onStage('trusted-installation');
  verifyTrustedHomePaths();
  assertFirstInstallClosed();
  // The root-owned exact request is read from the approval, not CLI input.
  // The executor checks it again under the lock before consuming approval.
  onStage('read-install-approval');
  const request = await readHomeInstallRequest(profile);
  return installHomeCandidate(request, createTrustedHomeCommands(profile), onStage, profile);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, ...extra] = process.argv.slice(2);
    assert.deepEqual(extra, []);
    assert.ok(['install-local', 'install-local-lab', 'install-local-vps'].includes(action));
    const profile =
      action === 'install-local-vps' ? 'vps' : action === 'install-local-lab' ? 'vm-lab' : 'home';
    const result = await firstInstallTrustedHome((stage) => {
      process.stderr.write('Home staging phase: ' + stage + '\n');
    }, profile);
    assert.equal(result.localInstallCompleted, true);
    assert.equal(result.ingressEnabled, false);
    process.stdout.write(
      profile === 'vps'
        ? 'Signed VPS installation PASS; home lifecycle and ingress remain closed.\n'
        : profile === 'vm-lab'
          ? 'Signed VM lab installation PASS; home lifecycle and ingress remain closed.\n'
          : 'Signed local home staging installation PASS; ingress remains closed.\n',
    );
  } catch {
    // Do not emit exception bodies, credentials, or rendered Compose configuration.
    process.stderr.write(
      'Signed local home staging installation rejected or failed; inspect state before retry.\n',
    );
    process.exitCode = 1;
  }
}
