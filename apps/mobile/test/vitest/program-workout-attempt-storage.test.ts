import { expect, it, vi } from 'vitest';
import { programWorkoutAttemptStorage } from '@/features/programs/model/program-workout-attempt-storage';

const { read, write, remove } = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: read,
  setItemAsync: write,
  deleteItemAsync: remove,
}));

it('uses only device-only SecureStore for an opaque attempt reservation', async () => {
  const address = 'ovranto.program-workout-attempt.v1.' + 'f'.repeat(64);
  const key = 'mobile-12345678-1234-4000-8000-123456789abc';
  const options = { keychainAccessible: 'device-only' };
  read.mockResolvedValue(key);
  await programWorkoutAttemptStorage.write(address, key);
  await expect(programWorkoutAttemptStorage.read(address)).resolves.toBe(key);
  await programWorkoutAttemptStorage.remove(address);
  expect(write).toHaveBeenCalledExactlyOnceWith(address, key, options);
  expect(read).toHaveBeenCalledExactlyOnceWith(address, options);
  expect(remove).toHaveBeenCalledExactlyOnceWith(address, options);
});

it('propagates native storage failure without using a plaintext fallback', async () => {
  read.mockRejectedValueOnce(new Error('keystore unavailable'));
  await expect(programWorkoutAttemptStorage.read('address')).rejects.toThrow(
    'keystore unavailable',
  );
  write.mockRejectedValueOnce(new Error('write unavailable'));
  await expect(programWorkoutAttemptStorage.write('address', 'key')).rejects.toThrow(
    'write unavailable',
  );
});
