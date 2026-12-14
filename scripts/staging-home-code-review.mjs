// Offline source comparison only. Never extracts, installs or executes a package.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const sha = /^[a-f0-9]{40}$/;
const maxArchive = 32 * 1024 * 1024;

function assertCommit(value) {
  assert.equal(typeof value, 'string');
  assert.match(value, sha);
}

export function validateCodeTreeListing(bytes) {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxArchive);
  const listing = bytes.toString('utf8');
  assert.ok(listing.endsWith('\0'));
  const seen = new Set();
  for (const entry of listing.slice(0, -1).split('\0')) {
    const match =
      /^(100644|100755) blob ([a-f0-9]{40})\t((?:scripts|infra)\/[A-Za-z0-9_./-]+)$/.exec(entry);
    assert.ok(match, 'Unexpected tracked code member');
    const path = match[3];
    assert.ok(path.split('/').every((part) => part && part !== '.' && part !== '..'));
    assert.ok(!seen.has(path), 'Duplicate code member');
    seen.add(path);
  }
  assert.ok([...seen].some((p) => p.startsWith('scripts/')));
  assert.ok([...seen].some((p) => p.startsWith('infra/')));
  return seen.size;
}


export const vpsTransitionRequiredPaths = Object.freeze([
  'infra/release/postgres-recovery-publication.json',
  'infra/release/postgres-recovery-transition.json',
  'infra/recovery/pgbackrest/transition-plan.md',
  'infra/services/ovranto-vps-boot-guardian.service',
  'infra/services/ovranto-vps-resume.service',
  'infra/services/ovranto-vps-private-edge.service',
  'infra/services/ovranto-vps-connector-guardian.service',
  'infra/services/ovranto-vps-connector.service',
  'infra/services/vps-boot/docker.service.d/90-ovranto-vps-boot.conf',
  'infra/services/vps-boot/docker.socket.d/90-ovranto-vps-boot.conf',
  'scripts/postgres-recovery-transition.mjs',
  'scripts/postgres-recovery-restore-evidence.mjs',
  'scripts/staging-home-code-bundle.mjs',
  'scripts/staging-home-code-review.mjs',
  'scripts/staging-home-code-history.mjs',
  'scripts/staging-home-code-state.mjs',
  'scripts/staging-home-executor.mjs',
  'scripts/staging-home-resume.mjs',
  'scripts/staging-vps-boot-guardian.mjs',
  'scripts/staging-vps-lifecycle-policy.mjs',
  'scripts/staging-vps-closed-connector.mjs',
  'scripts/staging-vps-private-edge.mjs',
  'scripts/staging-vps-connector-guardian.mjs',
  'scripts/staging-vps-worker-gate.mjs',
  'scripts/staging-vps-recovery-gate.mjs',
  'scripts/staging-vps-recovery-policy.mjs',
  'scripts/staging-vps-database-barrier.mjs',
  'scripts/staging-vps-database-receipt.mjs',
  'scripts/staging-vps-database-guardian.mjs',
  'scripts/staging-vps-transition-journal.mjs',
  'scripts/staging-vps-transition-journal-store.mjs',
]);

// Inventory of the exact reviewed Git tree; not an observation of installed
// files, an effective systemd hook check, or proof that cutover is authorized.
export function reviewVpsTransitionInventory(listing) {
  const trackedFiles = validateCodeTreeListing(listing);
  const entries = new Map(
    listing
      .toString('utf8')
      .slice(0, -1)
      .split('\0')
      .map((entry) => [entry.split('\t')[1], entry]),
  );
  const required = vpsTransitionRequiredPaths.map((path) => {
    assert.ok(entries.has(path), 'Required VPS transition package member missing');
    return entries.get(path);
  });
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  return {
    transitionProfile: 'vps-postgres-transition-code',
    trackedFiles,
    requiredTransitionFiles: required.length,
    requiredTransitionInventorySha256: hash(required.join('\0') + '\0'),
    reviewedCodeTreeSha256: hash(listing),
    installedTreeVerified: false,
    effectiveBootWiringVerified: false,
    transitionAuthorized: false,
  };
}

export function reviewCodeArchive({ current, target, archive }, git, vpsTransition = false) {
  assertCommit(current);
  assertCommit(target);
  assert.notEqual(current, target, 'Same revision is not a forward update');
  assert.ok(Buffer.isBuffer(archive) && archive.length > 0 && archive.length <= maxArchive);
  for (const commit of [current, target]) {
    assert.equal(git(['cat-file', '-t', commit]).toString('utf8').trim(), 'commit');
  }
  // A shallow or incomplete local repository may reject valid lineage; never
  // infer a forward transition from timestamps, run numbers or SHA ordering.
  git(['merge-base', '--is-ancestor', current, target]);
  assert.equal(typeof vpsTransition, 'boolean');
  const listing = git(['ls-tree', '-r', '-z', '--full-tree', target, 'scripts', 'infra']);
  const files = validateCodeTreeListing(listing);
  // Independently reproduce the exact archive from trusted local Git objects.
  // No parser or extractor receives the downloaded archive.
  const expected = git([
    '-c',
    'tar.umask=0002',
    'archive',
    '--format=tar',
    target,
    'scripts',
    'infra',
  ]);
  assert.ok(
    Buffer.isBuffer(expected) && expected.equals(archive),
    'Archive differs from reviewed Git source',
  );
  return {
    currentSourceSha: current,
    targetSourceSha: target,
    trackedFiles: files,
    forwardLineageVerified: true,
    archiveMatchesSource: true,
    ...(vpsTransition ? reviewVpsTransitionInventory(listing) : {}),
    installationAuthorized: false,
    deploymentAuthorized: false,
  };
}

export function localCodeReview(repository, request, vpsTransition = false) {
  const cwd = resolve(repository);
  const git = (args) =>
    execFileSync('git', ['--no-replace-objects', ...args], {
      cwd,
      env: {
        PATH: process.env.PATH,
        LANG: 'C',
        LC_ALL: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
      timeout: 30_000,
      maxBuffer: maxArchive,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  return reviewCodeArchive(request, git, vpsTransition);
}
