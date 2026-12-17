import * as SecureStore from 'expo-secure-store';
import type { ProgramWorkoutAttemptStorage } from '../lib/program-workout-attempt';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** The address is a SHA-256 digest; the value is an opaque request key. */
export const programWorkoutAttemptStorage: ProgramWorkoutAttemptStorage = {
  read: (address) => SecureStore.getItemAsync(address, options),
  write: (address, key) => SecureStore.setItemAsync(address, key, options),
  remove: (address) => SecureStore.deleteItemAsync(address, options),
};
