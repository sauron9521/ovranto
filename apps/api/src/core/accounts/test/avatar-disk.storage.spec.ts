import { mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NotFoundException } from '@nestjs/common';

import { AvatarDiskStorage } from '../avatar/avatar-disk.storage.js';
import { AvatarOrphanCleanupService } from '../avatar/avatar-orphan-cleanup.service.js';
import type { UsersRepository } from '../repositories/users.repository.js';

describe('AvatarDiskStorage', () => {
  let directory: string;
  let storage: AvatarDiskStorage;
  const old = '12345678-1234-4123-8123-123456789abc.png';
  const recent = '12345678-1234-4123-8123-123456789abd.jpg';
  const linked = '12345678-1234-4123-8123-123456789abe.webp';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gym-avatar-test-'));
    storage = new AvatarDiskStorage({
      get: () => directory,
    } as never);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('returns unique keys and reads stored bytes until removal', async () => {
    const bytes = Buffer.from('avatar bytes');
    const firstKey = await storage.save(bytes, 'png');
    const secondKey = await storage.save(bytes, 'png');

    expect(firstKey).not.toBe(secondKey);
    await expect(storage.read(firstKey)).resolves.toEqual(bytes);
    await storage.remove(firstKey);
    await expect(storage.remove(firstKey)).resolves.toBeUndefined();
    await expect(storage.read(firstKey)).rejects.toBeInstanceOf(NotFoundException);
    await expect(storage.read(secondKey)).resolves.toEqual(bytes);
  });

  it('ignores untrusted names, symlinks and recent files; only scans old regular files', async () => {
    await writeFile(join(directory, old), 'valid');
    await writeFile(join(directory, recent), 'valid');
    await writeFile(join(directory, 'not-an-avatar.png'), 'invalid name');
    await symlink(join(directory, old), join(directory, linked));
    const oneDayAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await utimes(join(directory, old), oneDayAgo, oneDayAgo);
    await utimes(join(directory, 'not-an-avatar.png'), oneDayAgo, oneDayAgo);

    const keys = await storage.listOldKeys(new Date(Date.now() - 24 * 60 * 60 * 1000));
    expect(keys).toEqual([old]);

    await storage.remove(old);
    expect(await storage.listOldKeys(new Date(Date.now() + 60_000))).toEqual([recent]);
  });

  it('treats a missing storage directory as an empty collection', async () => {
    await rm(directory, { recursive: true, force: true });
    expect(await storage.listOldKeys(new Date())).toEqual([]);
  });

  it('tolerates two cleanup workers deleting the same orphan', async () => {
    await writeFile(join(directory, old), 'orphan');
    await writeFile(join(directory, recent), 'referenced');
    const peer = new AvatarDiskStorage({ get: () => directory } as never);
    // Both workers have already discovered the same candidates.
    vi.spyOn(storage, 'listOldKeys').mockResolvedValue([old, recent]);
    vi.spyOn(peer, 'listOldKeys').mockResolvedValue([old, recent]);
    const removeFirst = vi.spyOn(storage, 'remove');
    const removeSecond = vi.spyOn(peer, 'remove');
    let arrivals = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const repository = {
      async isCurrentAvatar(key: string) {
        if (key === recent) return true;
        if (++arrivals === 2) release();
        await barrier;
        return false;
      },
    } as unknown as UsersRepository;

    await Promise.all([
      new AvatarOrphanCleanupService(repository, storage).cleanup(),
      new AvatarOrphanCleanupService(repository, peer).cleanup(),
    ]);
    expect(arrivals).toBe(2);
    expect(removeFirst).toHaveBeenCalledExactlyOnceWith(old);
    expect(removeSecond).toHaveBeenCalledExactlyOnceWith(old);
    await expect(removeFirst.mock.results[0]?.value).resolves.toBeUndefined();
    await expect(removeSecond.mock.results[0]?.value).resolves.toBeUndefined();
    await expect(storage.read(old)).rejects.toBeInstanceOf(NotFoundException);
    await expect(peer.read(recent)).resolves.toEqual(Buffer.from('referenced'));
  });

  it('respects the cleanup batch limit', async () => {
    for (let i = 0; i < 3; i++) {
      const key = `12345678-1234-4123-8123-${(123456789000 + i).toString()}.png`;
      await writeFile(join(directory, key), 'old avatar');
      const date = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await utimes(join(directory, key), date, date);
    }

    expect((await storage.listOldKeys(new Date(), 2)).length).toBe(2);
  });
});
