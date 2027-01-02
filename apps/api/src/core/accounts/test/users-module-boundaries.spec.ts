import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Prisma, PrismaClient } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import type {
  AccountCapabilityReadTransaction,
  AccountCapabilityTransaction,
} from '../types/account-capabilities.contract.js';
import type { AdminMembershipTransaction } from '../types/admin-membership-reader.contract.js';

import { AdminMembershipRepository } from '../repositories/admin-membership.repository.js';
import { AdminMembershipReaderService } from '../services/admin-membership-reader.service.js';
import { UsersRepository } from '../repositories/users.repository.js';
import { AvatarSelfFacade } from '../avatar/avatar-self.facade.js';
import { AvatarPublicReadFacade } from '../avatar/avatar-public-read.facade.js';
import { AvatarService } from '../avatar/avatar.service.js';
import { AvatarDiskStorage } from '../avatar/avatar-disk.storage.js';
import { AVATAR_STORAGE } from '../avatar/avatar-storage.contract.js';
import { AvatarImageProcessor } from '../avatar/avatar-image.processor.js';
import { AvatarOrphanCleanupService } from '../avatar/avatar-orphan-cleanup.service.js';
import { AdminUsersReadService } from '../services/admin-users-read.service.js';
import { UsersAuthFacade } from '../services/users-auth.facade.js';
import { UsersService } from '../services/users.service.js';
import { AccountsModule } from '../accounts.module.js';
import {
  ACCOUNT_CAPABILITIES_READER,
  ADMIN_MEMBERSHIP_READER,
  type AdminMembershipReader,
  type AccountCapabilitiesReader,
  type AccountCapabilityChecks,
  type TrainerCapabilityWriteCheck,
  UsersAuthFacade as PublicUsersAuthFacade,
  type UserResponse,
  type UserWithCredentialsPayload,
} from '../public-api.js';
import type {
  UserResponse as InternalUserResponse,
  UserWithCredentialsPayload as InternalCredentialsPayload,
} from '../types/user-payload.types.js';

describe('AccountsModule public dependency boundary', () => {
  it('re-exports the canonical Auth facade and exact payload types without exposing private storage', () => {
    expect(PublicUsersAuthFacade).toBe(UsersAuthFacade);
    expectTypeOf<UserResponse>().toEqualTypeOf<InternalUserResponse>();
    expectTypeOf<UserWithCredentialsPayload>().toEqualTypeOf<InternalCredentialsPayload>();
  });

  it('exposes only the two capability operations through the narrow contract', () => {
    expectTypeOf<keyof AccountCapabilitiesReader>().toEqualTypeOf<
      'getAccountCapabilities' | 'getAccountCapabilitiesForWrite'
    >();
    expectTypeOf<UsersService>().toExtend<AccountCapabilitiesReader>();
    expectTypeOf<keyof AccountCapabilityChecks>().toEqualTypeOf<
      keyof AccountCapabilitiesReader | 'hasTrainerCapability'
    >();
    expectTypeOf<UsersService>().toExtend<AccountCapabilityChecks>();
    expectTypeOf<
      keyof TrainerCapabilityWriteCheck
    >().toEqualTypeOf<'assertTrainerCapabilityForWrite'>();
    expectTypeOf<UsersService>().toExtend<TrainerCapabilityWriteCheck>();
  });

  it('limits authorization transaction capabilities and rejects a root client', () => {
    expectTypeOf<keyof AccountCapabilityReadTransaction['user']>().toEqualTypeOf<'findUnique'>();
    expectTypeOf<Prisma.TransactionClient>().toExtend<AccountCapabilityReadTransaction>();
    expectTypeOf<PrismaClient>().not.toExtend<AccountCapabilityReadTransaction>();
    expectTypeOf<PrismaService>().not.toExtend<AccountCapabilityReadTransaction>();
    expectTypeOf<
      Parameters<AccountCapabilitiesReader['getAccountCapabilities']>[1]
    >().toEqualTypeOf<AccountCapabilityReadTransaction | undefined>();
    expectTypeOf<keyof AccountCapabilityTransaction>().toEqualTypeOf<
      '$queryRaw' | 'trainerProfile' | '$connect' | '$disconnect'
    >();
    expectTypeOf<
      keyof AccountCapabilityTransaction['trainerProfile']
    >().toEqualTypeOf<'findUnique'>();
    expectTypeOf<keyof AdminMembershipTransaction>().toEqualTypeOf<
      '$queryRaw' | '$connect' | '$disconnect'
    >();
    expectTypeOf<Prisma.TransactionClient>().toExtend<AccountCapabilityTransaction>();
    expectTypeOf<Prisma.TransactionClient>().toExtend<AdminMembershipTransaction>();
    expectTypeOf<PrismaClient>().not.toExtend<AccountCapabilityTransaction>();
    expectTypeOf<PrismaClient>().not.toExtend<AdminMembershipTransaction>();
    expectTypeOf<PrismaService>().not.toExtend<AccountCapabilityTransaction>();
    expectTypeOf<PrismaService>().not.toExtend<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AccountCapabilitiesReader['getAccountCapabilitiesForWrite']>[0]
    >().toEqualTypeOf<AccountCapabilityTransaction>();
    expectTypeOf<
      Parameters<TrainerCapabilityWriteCheck['assertTrainerCapabilityForWrite']>[0]
    >().toEqualTypeOf<AccountCapabilityTransaction>();
    expectTypeOf<
      Parameters<UsersService['getAccountCapabilitiesForWrite']>[0]
    >().toEqualTypeOf<AccountCapabilityTransaction>();
    expectTypeOf<
      Parameters<UsersService['assertTrainerCapabilityForWrite']>[0]
    >().toEqualTypeOf<AccountCapabilityTransaction>();
    expectTypeOf<
      Parameters<UsersRepository['findCapabilitySnapshotForWrite']>[0]
    >().toEqualTypeOf<AccountCapabilityTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReader['readCurrentStaffRoleForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReader['hasCurrentPermissionsForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReader['readSessionAuthorityForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReaderService['readCurrentStaffRoleForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReaderService['hasCurrentPermissionsForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipReaderService['readSessionAuthorityForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipRepository['findCurrentRoleForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
    expectTypeOf<
      Parameters<AdminMembershipRepository['findSessionAuthorityForWrite']>[0]
    >().toEqualTypeOf<AdminMembershipTransaction>();
  });

  it('exposes the narrow membership reader, not its storage or implementation', () => {
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AccountsModule) as unknown[];
    const exports = Reflect.getMetadata(MODULE_METADATA.EXPORTS, AccountsModule) as unknown[];
    expectTypeOf<AdminMembershipReaderService>().toExtend<AdminMembershipReader>();
    expectTypeOf<keyof AdminMembershipReader>().toEqualTypeOf<
      | 'readCurrentStaffRole'
      | 'readCurrentStaffRoleForWrite'
      | 'hasCurrentPermissions'
      | 'hasCurrentPermissionsForWrite'
      | 'readSessionAuthorityForWrite'
      | 'compareLegacyPermissions'
    >();
    expect(providers).toContainEqual({
      provide: ADMIN_MEMBERSHIP_READER,
      useExisting: AdminMembershipReaderService,
    });
    expect(exports).toContain(ADMIN_MEMBERSHIP_READER);
    for (const internal of [AdminMembershipRepository, AdminMembershipReaderService]) {
      expect(providers).toContain(internal);
      expect(exports).not.toContain(internal);
    }
  });

  it('provides UsersRepository privately and exports only public services', () => {
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AccountsModule) as unknown[];
    const exportedProviders = Reflect.getMetadata(
      MODULE_METADATA.EXPORTS,
      AccountsModule,
    ) as unknown[];

    expect(providers).toContain(UsersRepository);
    expect(providers).toContain(AdminUsersReadService);
    expect(exportedProviders).toContain(UsersService);
    expect(providers).toContainEqual({
      provide: ACCOUNT_CAPABILITIES_READER,
      useExisting: UsersService,
    });
    expect(exportedProviders).toContain(ACCOUNT_CAPABILITIES_READER);
    expect(exportedProviders).toContain(UsersAuthFacade);
    expect(exportedProviders).toContain(AdminUsersReadService);
    expect(providers).toContain(AvatarSelfFacade);
    expect(exportedProviders).toContain(AvatarSelfFacade);
    expect(providers).toContain(AvatarPublicReadFacade);
    expect(exportedProviders).toContain(AvatarPublicReadFacade);
    expect(providers).toContainEqual({ provide: AVATAR_STORAGE, useExisting: AvatarDiskStorage });
    expect(exportedProviders).not.toContain(AVATAR_STORAGE);
    for (const internal of [
      UsersRepository,
      AvatarService,
      AvatarDiskStorage,
      AvatarImageProcessor,
      AvatarOrphanCleanupService,
    ]) {
      expect(providers).toContain(internal);
      expect(exportedProviders).not.toContain(internal);
    }
  });
});
