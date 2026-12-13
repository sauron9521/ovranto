import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveExport } from '@/shared/lib/save-export';
import { saveExport as download } from '@/shared/lib/save-export.web';

const native = vi.hoisted(() => ({
  create: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  share: vi.fn(),
  available: vi.fn(),
  platform: { OS: 'ios' },
}));
vi.mock('react-native', () => ({ Platform: native.platform }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'random' }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: native.available, shareAsync: native.share }));
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  Directory: class {
    create() {}
    list = native.list;
  },
  File: class {
    uri: string;
    exists = true;
    create = native.create;
    write = native.write;
    delete = native.remove;
    constructor(_dir: unknown, name: string) {
      this.uri = 'file:///cache/' + name;
    }
  },
}));
const file = {
  name: 'ovranto-measurements-2026-11-15.csv',
  content: 'private',
  mimeType: 'text/csv',
};
beforeEach(() => {
  vi.resetAllMocks();
  native.available.mockResolvedValue(true);
  native.list.mockReturnValue([]);
  native.platform.OS = 'ios';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('writes in the cache and removes the private file after the sheet closes', async () => {
  await saveExport(file, () => true);
  expect(native.write).toHaveBeenCalledWith(file.content);
  expect(native.share).toHaveBeenCalledWith(
    'file:///cache/ovranto-measurements-2026-11-15-random.csv',
    { mimeType: 'text/csv' },
  );
  expect(native.remove).toHaveBeenCalledOnce();
});
it('gives Android receivers time to open the file and cleans up afterwards', async () => {
  vi.useFakeTimers();
  native.platform.OS = 'android';
  await saveExport(file, () => true);
  expect(native.remove).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60000);
  expect(native.remove).toHaveBeenCalledOnce();
});
it('prunes only old export files from the dedicated directory', async () => {
  const remove = vi.fn();
  const old = { name: file.name, exists: true, write: vi.fn(), lastModified: 1, delete: remove };
  native.list.mockReturnValue([
    old,
    { ...old, name: 'keep.csv' },
    { ...old, lastModified: Date.now() },
  ]);
  await saveExport(file, () => true);
  expect(remove).toHaveBeenCalledOnce();
});
it('does not create a file when sharing is unavailable', async () => {
  native.available.mockResolvedValue(false);
  await expect(saveExport(file, () => true)).rejects.toThrow();
  expect(native.create).not.toHaveBeenCalled();
});
it('rechecks ownership before sharing and cleans up on cancellation', async () => {
  let active = true;
  native.write.mockImplementation(() => {
    active = false;
  });
  await saveExport(file, () => active);
  expect(native.share).not.toHaveBeenCalled();
  expect(native.remove).toHaveBeenCalledOnce();
});
it.each(['share', 'write'] as const)('cleans up after a %s failure', async (step) => {
  native[step].mockImplementation(() => {
    throw new Error('failed');
  });
  await expect(saveExport(file, () => true)).rejects.toThrow();
  expect(native.remove).toHaveBeenCalledOnce();
});
it('downloads only for the active session on web and releases the URL', async () => {
  vi.useFakeTimers();
  const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
  const revokeObjectURL = vi.fn();
  const createObjectURL = vi.fn(() => 'blob:journal');
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  vi.stubGlobal('document', { createElement: () => link, body: { append: vi.fn() } });
  await download(file, () => false);
  expect(createObjectURL).not.toHaveBeenCalled();
  await download(file, () => true);
  expect(link.download).toBe(file.name);
  expect(link.click).toHaveBeenCalledOnce();
  expect(link.remove).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(30000);
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:journal');
});

it('prunes abandoned workout text files without removing fresh or unrelated files', async () => {
  const name = 'ovranto-workouts-result-2026-11-15.txt';
  const stale = {
    name,
    exists: true,
    write: vi.fn(),
    delete: vi.fn(),
    lastModified: Date.now() - 61000,
  };
  const fresh = { ...stale, delete: vi.fn(), lastModified: Date.now() };
  const unrelated = { ...stale, delete: vi.fn(), name: 'other.txt' };
  native.list.mockReturnValue([stale, fresh, unrelated]);
  await saveExport({ name, content: 'Summary', mimeType: 'text/plain' }, () => true);
  expect(stale.delete).toHaveBeenCalledOnce();
  expect(fresh.delete).not.toHaveBeenCalled();
  expect(unrelated.delete).not.toHaveBeenCalled();
  expect(native.share).toHaveBeenCalledWith(
    'file:///cache/ovranto-workouts-result-2026-11-15-random.txt',
    { mimeType: 'text/plain' },
  );
});
