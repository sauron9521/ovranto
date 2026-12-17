import type { ProgramWorkoutAttemptStorage } from '../lib/program-workout-attempt';

// Expo Web remains memory-only. Do not store private operation metadata in
// browser storage; remounts recover the key, but a page reload cannot.
const pending = new Map<string, string>();

export const programWorkoutAttemptStorage: ProgramWorkoutAttemptStorage = {
  read: async (address) => pending.get(address) ?? null,
  write: async (address, key) => {
    if (!pending.has(address) && pending.size >= 100) throw new Error('attempt capacity');
    pending.set(address, key);
  },
  remove: async (address) => {
    pending.delete(address);
  },
};
