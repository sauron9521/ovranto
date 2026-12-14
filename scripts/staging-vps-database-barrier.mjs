// VPS10a: deny legacy start paths once an independently reviewed transition
// has begun. This module never creates, removes or authorizes a marker.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';

export const databaseTransitionBarrier =
  '/etc/ovranto/staging-home/vps-postgres-transition-barrier.json';

// Trusted callers verify root-owned ancestors before calling this guard.
// Only ENOENT is absence; symlinks, malformed files, directories, unreadable
// paths and every other error block. Do not parse contents or infer that an
// expired, completed or failed transition makes the old runtime safe.
export function assertLegacyVpsDatabaseMode(inspect = lstatSync) {
  try {
    inspect(databaseTransitionBarrier);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw new Error('Cannot establish legacy VPS database mode; operation blocked');
  }
  assert.fail('VPS PostgreSQL transition barrier present; legacy operation blocked');
}
