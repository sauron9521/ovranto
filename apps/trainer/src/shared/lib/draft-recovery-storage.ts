// Browser-only, opt-in recovery. No credentials or session tokens are stored.
export const draftRecoveryPrefix = 'ovranto:trainer:draft-recovery:v1:';
export function clearTrainerDraftRecovery(storage?: Storage) {
  try {
    const target = storage ?? window.localStorage;
    for (let index = target.length - 1; index >= 0; index--) {
      const key = target.key(index);
      if (key?.startsWith(draftRecoveryPrefix)) target.removeItem(key);
    }
  } catch {
    // Storage can be denied by the browser; sign-out must still succeed.
  }
}
