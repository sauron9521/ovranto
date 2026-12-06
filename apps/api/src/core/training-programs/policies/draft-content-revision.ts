import { createHash } from 'node:crypto';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';

/**
 * Digest of the canonical full version projection, not a millisecond timestamp.
 * Sort object keys; preserve ordered arrays and the standard Date/Decimal JSON
 * representations. The select defines all editable fields and nested IDs.
 */
export function draftContentRevision(version: TrainingProgramVersionPayload): string {
  const canonical = JSON.stringify(version, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return value;
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export function draftContentSnapshot(version: TrainingProgramVersionPayload) {
  return { revision: draftContentRevision(version), version };
}
