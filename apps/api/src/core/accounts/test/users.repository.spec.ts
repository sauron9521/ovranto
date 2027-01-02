import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '#infra/database/index';
import { PASSWORD_ONLY_OWNER_FILTER } from '#common/auth/password-only-owner.filter';
import { UsersRepository } from '../repositories/users.repository.js';
import {
  userSelect,
  userSelectWithCredentials,
  userWithProfileSelect,
} from '../selects/user.select.js';
import type { UserResponse } from '../types/user-payload.types.js';
import { Prisma, type User } from '#prisma/client';

describe('UsersRepository', () => {
  let repository: UsersRepository;

  const prisma = {
    $transaction: vi.fn(),
    user: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.resetAllMocks();

    repository = new UsersRepository(prisma as unknown as PrismaService);
  });

  describe('account workout preferences', () => {
    const select = { autoRestTimer: true, restDurationSeconds: true };
    const where = { id: 'actor-1', deletedAt: null, status: 'ACTIVE' };
    it('reads only the two preferences for an active account', async () => {
      const result = { autoRestTimer: null, restDurationSeconds: null };
      prisma.user.findUnique.mockResolvedValue(result);
      await expect(repository.findMyWorkoutPreferences('actor-1')).resolves.toEqual(result);
      expect(prisma.user.findUnique).toHaveBeenCalledExactlyOnceWith({ where, select });
    });
    it('writes only explicit fields, including false, using one atomic update', async () => {
      const result = { autoRestTimer: false, restDurationSeconds: 120 };
      prisma.user.update.mockResolvedValue(result);
      await expect(
        repository.updateMyWorkoutPreferences('actor-1', { autoRestTimer: false }),
      ).resolves.toEqual(result);
      expect(prisma.user.update).toHaveBeenCalledExactlyOnceWith({
        where,
        select,
        data: { autoRestTimer: false },
      });
      prisma.user.update.mockClear();
      await repository.updateMyWorkoutPreferences('actor-1', { restDurationSeconds: 120 });
      expect(prisma.user.update).toHaveBeenCalledExactlyOnceWith({
        where,
        select,
        data: { restDurationSeconds: 120 },
      });
    });
    it('maps a missing or inactive account to not found', async () => {
      prisma.user.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: '7' }),
      );
      await expect(
        repository.updateMyWorkoutPreferences('actor-1', { autoRestTimer: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
    it('does not swallow unexpected database failures', async () => {
      const error = new Error('unavailable');
      prisma.user.update.mockRejectedValue(error);
      await expect(
        repository.updateMyWorkoutPreferences('actor-1', { autoRestTimer: true }),
      ).rejects.toBe(error);
    });
  });

  describe('conditional legacy workout preference initialization', () => {
    const where = { id: 'actor-1', deletedAt: null, status: 'ACTIVE' };
    const select = { autoRestTimer: true, restDurationSeconds: true };
    const tx = { user: { updateMany: vi.fn(), findUnique: vi.fn() } };

    beforeEach(() => {
      prisma.$transaction.mockImplementation(async (work) => work(tx));
      tx.user.updateMany.mockResolvedValue({ count: 1 });
    });

    it('conditions each supplied field independently on null in a single transaction', async () => {
      const canonical = { autoRestTimer: false, restDurationSeconds: 90 };
      tx.user.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      tx.user.findUnique.mockResolvedValue(canonical);
      await expect(
        repository.initializeMyWorkoutPreferences('actor-1', {
          autoRestTimer: false,
          restDurationSeconds: 120,
        }),
      ).resolves.toEqual(canonical);
      expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      });
      expect(tx.user.updateMany).toHaveBeenNthCalledWith(1, {
        where: { ...where, autoRestTimer: null },
        data: { autoRestTimer: false },
      });
      expect(tx.user.updateMany).toHaveBeenNthCalledWith(2, {
        where: { ...where, restDurationSeconds: null },
        data: { restDurationSeconds: 120 },
      });
      expect(tx.user.findUnique).toHaveBeenCalledExactlyOnceWith({ where, select });
    });

    it('leaves omitted fields untouched and returns existing values on retry', async () => {
      const canonical = { autoRestTimer: false, restDurationSeconds: null };
      tx.user.updateMany.mockResolvedValue({ count: 0 });
      tx.user.findUnique.mockResolvedValue(canonical);
      await expect(
        repository.initializeMyWorkoutPreferences('actor-1', { autoRestTimer: true }),
      ).resolves.toEqual(canonical);
      expect(tx.user.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { ...where, autoRestTimer: null },
        data: { autoRestTimer: true },
      });
    });

    it('initializes only the duration when supplied alone', async () => {
      tx.user.findUnique.mockResolvedValue({ autoRestTimer: null, restDurationSeconds: 60 });
      await repository.initializeMyWorkoutPreferences('actor-1', { restDurationSeconds: 60 });
      expect(tx.user.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { ...where, restDurationSeconds: null },
        data: { restDurationSeconds: 60 },
      });
    });

    it('rejects inactive or missing actors and propagates transaction errors', async () => {
      tx.user.updateMany.mockResolvedValue({ count: 0 });
      tx.user.findUnique.mockResolvedValue(null);
      await expect(
        repository.initializeMyWorkoutPreferences('actor-1', { autoRestTimer: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
      const error = new Error('unavailable');
      tx.user.updateMany.mockRejectedValue(error);
      await expect(
        repository.initializeMyWorkoutPreferences('actor-1', { autoRestTimer: true }),
      ).rejects.toBe(error);
    });
  });

  describe('findCapabilitySnapshot', () => {
    it('reads through the supplied transaction without falling back to the root client', async () => {
      const tx = { user: { findUnique: vi.fn().mockResolvedValue(null) } };
      await expect(repository.findCapabilitySnapshot('actor-1', tx)).resolves.toBeNull();
      expect(tx.user.findUnique).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'actor-1', deletedAt: null, status: 'ACTIVE' },
        select: { role: true, trainerProfile: { select: { isActive: true } } },
      });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
    it('queries only current non-deleted account role and trainer revocation state', async () => {
      const state = { role: 'ATHLETE', trainerProfile: { isActive: false } };
      prisma.user.findUnique.mockResolvedValue(state);
      await expect(repository.findCapabilitySnapshot('actor-1')).resolves.toBe(state);
      expect(prisma.user.findUnique).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'actor-1', deletedAt: null, status: 'ACTIVE' },
        select: {
          role: true,
          trainerProfile: { select: { isActive: true } },
        },
      });
    });
  });

  describe('findCapabilitySnapshotForWrite', () => {
    it('locks active User then TrainerProfile in the same write transaction', async () => {
      const tx = { $queryRaw: vi.fn(), trainerProfile: { findUnique: vi.fn() } };
      tx.$queryRaw
        .mockResolvedValueOnce([{ role: 'ATHLETE' }])
        .mockResolvedValueOnce([{ isActive: true }]);

      const result = await repository.findCapabilitySnapshotForWrite(tx, 'actor-1');
      expect(result).toEqual({
        role: 'ATHLETE',
        trainerProfile: { isActive: true },
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.trainerProfile.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      const userSql = tx.$queryRaw.mock.calls[0]![0].join('?') as string;
      const profileSql = tx.$queryRaw.mock.calls[1]![0].join('?') as string;
      expect(userSql).toContain('FROM "users"');
      expect(userSql).toContain('FOR UPDATE');
      expect(userSql).toContain('"deleted_at" IS NULL');
      expect(userSql).toContain('"status" = \'ACTIVE\'');
      expect(profileSql).toContain('FROM "trainer_profiles"');
      expect(profileSql).toContain('FOR SHARE');
    });

    it('preserves legacy TRAINER without a profile but never skips the profile query', async () => {
      const tx = { $queryRaw: vi.fn(), trainerProfile: { findUnique: vi.fn() } };
      tx.$queryRaw.mockResolvedValueOnce([{ role: 'TRAINER' }]).mockResolvedValueOnce([]);
      const result = await repository.findCapabilitySnapshotForWrite(tx, 'legacy');
      expect(result).toEqual({ role: 'TRAINER', trainerProfile: null });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('fails closed for a skipped existing profile instead of granting legacy Trainer capability', async () => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ role: 'TRAINER' }])
          .mockResolvedValueOnce([]),
        trainerProfile: { findUnique: vi.fn().mockResolvedValue({ id: 'held-profile' }) },
      };
      await expect(
        repository.findCapabilitySnapshotForWrite(tx, 'legacy', 'skip-locked'),
      ).resolves.toBeNull();
      expect(tx.$queryRaw.mock.calls[0]?.[2].sql).toBe('SKIP LOCKED');
      expect(tx.$queryRaw.mock.calls[1]?.[2].sql).toBe('SKIP LOCKED');
      expect(tx.trainerProfile.findUnique).toHaveBeenCalledWith({
        where: { userId: 'legacy' },
        select: { id: true },
      });
    });

    it('preserves profile-less legacy compatibility in nonblocking mode', async () => {
      const tx = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ role: 'TRAINER' }])
          .mockResolvedValueOnce([]),
        trainerProfile: { findUnique: vi.fn().mockResolvedValue(null) },
      };
      await expect(
        repository.findCapabilitySnapshotForWrite(tx, 'legacy', 'skip-locked'),
      ).resolves.toEqual({ role: 'TRAINER', trainerProfile: null });
    });

    it('fails closed for deleted or suspended users without reading a profile', async () => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        trainerProfile: { findUnique: vi.fn() },
      };
      const result = await repository.findCapabilitySnapshotForWrite(tx, 'gone');
      expect(result).toBeNull();
      expect(tx.$queryRaw).toHaveBeenCalledOnce();
    });
  });

  describe('create', () => {
    it('should create a user without returning passwordHash', async () => {
      const input = {
        email: 'test@example.com',
        passwordHash: 'hashed-password',
      };

      const createUser = {
        id: 'user-1',
        email: input.email,
      } as UserResponse;

      prisma.user.create.mockResolvedValue(createUser);

      const result = await repository.create(input.email, input.passwordHash);

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: {
          email: input.email,
          passwordHash: input.passwordHash,
        },
        select: userSelect,
      });

      expect(result).toEqual(createUser);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('should throw ConflictException when email already exists', async () => {
      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`email`)',
        {
          code: 'P2002',
          clientVersion: '7.10.1',
          meta: {
            modelName: 'User',
            target: ['email'],
          },
        },
      );

      prisma.user.create.mockRejectedValue(prismaError);

      await expect(repository.create('test@example.com', 'hashed-password')).rejects.toThrow(
        ConflictException,
      );
    });

    it('should normalize email before creating a user', async () => {
      const user = {
        id: 'user-1',
        email: 'user@example.com',
      } as UserResponse;

      prisma.user.create.mockResolvedValue(user);

      const result = await repository.create('  User@Example.COM  ', 'hashed-password');

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: {
          email: 'user@example.com',
          passwordHash: 'hashed-password',
        },
        select: userSelect,
      });

      expect(result).toEqual(user);
    });

    it('should rethrow unexpected database errors', async () => {
      const error = new Error('Database connection failed');

      prisma.user.create.mockRejectedValue(error);

      await expect(repository.create('test@example.com', 'hashed-password')).rejects.toBe(error);
    });
  });

  describe('getPreferredMailLocale', () => {
    it('selects only the active user preference, normalizes email, and falls back to Ukrainian', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({ preferredLocale: 'en' });
      await expect(repository.getPreferredMailLocale('  User@Example.COM ')).resolves.toBe('en');
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'user@example.com', deletedAt: null, status: 'ACTIVE' },
        select: { preferredLocale: true },
      });

      prisma.user.findUnique.mockResolvedValueOnce({ preferredLocale: null });
      await expect(repository.getPreferredMailLocale('user@example.com')).resolves.toBe('uk');

      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(repository.getPreferredMailLocale('deleted@example.com')).resolves.toBe('uk');
    });

    it('does not swallow database errors', async () => {
      const failure = new Error('Database unavailable');
      prisma.user.findUnique.mockRejectedValueOnce(failure);
      await expect(repository.getPreferredMailLocale('user@example.com')).rejects.toBe(failure);
    });
  });

  describe('findUserByEmail', () => {
    it('should return a user when found', async () => {
      const user = {
        id: 'user-1',
        email: 'test@example.com',
      } as UserResponse;

      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findUserByEmail('test@example.com');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'test@example.com' },
        select: userSelect,
      });

      expect(result).toEqual(user);
    });

    it('should returned Null when user is missing', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(repository.findUserByEmail('missing@example.com')).resolves.toBeNull();
    });

    it('should normalize email before searching for a user', async () => {
      const user = {
        id: 'user-1',
        email: 'user@example.com',
      } as UserResponse;

      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findUserByEmail('  USER@EXAMPLE.COM  ');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'user@example.com' },
        select: userSelect,
      });

      expect(result).toEqual(user);
    });
  });

  describe('checkEmail', () => {
    it('should throw ConflictException when email already exist', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
      });

      await expect(repository.checkEmail('test@example.com')).rejects.toThrow(ConflictException);
    });

    it('should not throw when email. is available', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(repository.checkEmail('new@example.com')).resolves.toBeUndefined();
    });

    it('should detect an existing email regardless of case', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'user@example.com',
      });

      await expect(repository.checkEmail('  USER@EXAMPLE.COM  ')).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'user@example.com' },
        select: userSelect,
      });
    });
  });

  describe('markEmailVerified', () => {
    it('should mark email as verified when it matches', async () => {
      prisma.user.findUnique.mockResolvedValue({
        userId: 'user-1',
        email: 'test@example.com',
      });

      prisma.user.update.mockResolvedValue({});

      const result = await repository.markEmailVerified('user-1', 'test@example.com');

      expect(result).toBe(true);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1', deletedAt: null, status: 'ACTIVE' },
        data: { emailVerified: true },
        select: {
          id: true,
          email: true,
          emailVerified: true,
        },
      });
    });

    it('should not update user when email does not match', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
      });

      const result = await repository.markEmailVerified('user-1', 'other@example.com');

      expect(result).toBe(false);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('findUserById', () => {
    it('should return a user when found', async () => {
      const user = {
        id: 'user-1',
        email: 'test@example.com',
      } as UserResponse;

      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findUserById('user-1');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-1', deletedAt: null, status: 'ACTIVE' },
        select: userSelect,
      });
      expect(result).toEqual(user);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('should return null when user is missing', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(repository.findUserById('missing-id')).resolves.toBeNull();
    });
  });

  describe('findUserForJwtAuth', () => {
    it('checks issued-at strictly after the persisted auth invalidation fence', async () => {
      const issuedAt = 1_700_000_000;
      const record = { id: 'user-1', email: 'test@example.com' };
      prisma.user.findUnique.mockResolvedValueOnce(record);
      await expect(repository.findUserForJwtAuth(record.id, issuedAt)).resolves.toEqual(record);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {
          id: record.id,
          deletedAt: null,
          status: 'ACTIVE',
          AND: [PASSWORD_ONLY_OWNER_FILTER],
          OR: [
            { authInvalidatedAt: null },
            { authInvalidatedAt: { lt: new Date(issuedAt * 1000) } },
          ],
        },
        select: userSelect,
      });
      expect(userSelect).not.toHaveProperty('authInvalidatedAt');
    });

    it('treats missing, fractional and unsafe iat as legacy-only: no revocation-fence bypass', async () => {
      for (const iat of [undefined, -1, NaN, 1.5, Number.POSITIVE_INFINITY]) {
        prisma.user.findUnique.mockClear();
        prisma.user.findUnique.mockResolvedValueOnce(null);
        await expect(repository.findUserForJwtAuth('user-1', iat)).resolves.toBeNull();
        expect(prisma.user.findUnique).toHaveBeenCalledWith({
          where: {
            id: 'user-1',
            deletedAt: null,
            status: 'ACTIVE',
            AND: [PASSWORD_ONLY_OWNER_FILTER],
            OR: [{ authInvalidatedAt: null }],
          },
          select: userSelect,
        });
      }
    });
  });

  describe('findCredentials', () => {
    it('should return credentials when user exists', async () => {
      const user = {
        id: 'user-1',
        email: 'test@example.com',
        passwordHash: 'hashed-password',
      } as User;

      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findCredentials(user.email);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: user.email, deletedAt: null, status: 'ACTIVE' },
        select: userSelectWithCredentials,
      });

      expect(result).toEqual(user);
      expect(result?.passwordHash).toBe('hashed-password');
    });

    it('should return null when user is missing', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const result = await repository.findCredentials('missing@example.com');

      expect(result).toBeNull();
    });

    it('should normalize email before finding credentials', async () => {
      const user = {
        id: 'user-1',
        email: 'user@example.com',
        passwordHash: 'hashed-password',
      } as User;

      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findCredentials('  USER@EXAMPLE.COM  ');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {
          email: 'user@example.com',
          deletedAt: null,
          status: 'ACTIVE',
        },
        select: userSelectWithCredentials,
      });

      expect(result).toEqual(user);
    });
  });

  describe('updatePassHash', () => {
    it('should update the password hash', async () => {
      prisma.user.update.mockResolvedValue({});

      await repository.updatePassHash('user-1', 'new-hash');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1', deletedAt: null, status: 'ACTIVE' },
        data: { passwordHash: 'new-hash' },
        select: userSelect,
      });
    });
  });
  describe('profile', () => {
    it('reads only the current active user and safe profile fields', async () => {
      const user = {
        id: 'user-1',
        email: 'test@example.com',
        profile: null,
      };
      prisma.user.findUnique.mockResolvedValue(user);

      const result = await repository.findMe('user-1');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-1', deletedAt: null, status: 'ACTIVE' },
        select: userWithProfileSelect,
      });
      expect(result).toEqual(user);
      expect(userWithProfileSelect.profile.select).toEqual({
        name: true,
        firstName: true,
        lastName: true,
        displayName: true,
        avatarUrl: true,
        timezone: true,
        birthday: true,
        heightCm: true,
        weightKg: true,
      });
      expect(userWithProfileSelect).not.toHaveProperty('passwordHash');
      expect(userWithProfileSelect.profile.select).not.toHaveProperty('userId');
    });

    it('upserts only profile fields on the authenticated user', async () => {
      const data = { name: 'Athlete', heightCm: 193 };
      const user = { id: 'user-1', profile: data };
      prisma.user.update.mockResolvedValue(user);

      const result = await repository.upsertMyProfile('user-1', data);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1', deletedAt: null, status: 'ACTIVE' },
        data: {
          profile: {
            upsert: { create: data, update: data },
          },
        },
        select: userWithProfileSelect,
      });
      expect(result).toEqual(user);
    });

    it('maps missing or deleted user updates to 404', async () => {
      prisma.user.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Missing user', {
          code: 'P2025',
          clientVersion: '7.10.1',
        }),
      );
      await expect(repository.upsertMyProfile('missing', { name: 'Test' })).rejects.toThrow(
        'User not found',
      );
    });

    it('does not swallow unexpected database errors', async () => {
      const error = new Error('Database unavailable');
      prisma.user.update.mockRejectedValue(error);
      await expect(repository.upsertMyProfile('user-1', { name: 'Athlete' })).rejects.toBe(error);
    });
  });
});
