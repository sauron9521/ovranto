/**
 * Stable Users feature contracts. Capability policy remains pure.
 *
 * Callers must load an up-to-date account snapshot and enforce authorization
 * within their own write transaction. This function does not perform reads,
 * acquire locks or grant permissions on its own.
 */
export { deriveAccountCapabilities } from './policies/account-capabilities.policy.js';
export type {
  AccountCapabilities,
  AccountCapabilitySnapshot,
} from './policies/account-capabilities.policy.js';

// Injected capability reader: use the exported token, not the broad service.
export { ACCOUNT_CAPABILITIES_READER } from './types/account-capabilities.contract.js';
export type {
  AccountCapabilitiesReader,
  AccountCapabilityChecks,
  TrainerCapabilityWriteCheck,
} from './types/account-capabilities.contract.js';

// Authentication-only provider and credential projection types; no repository or select exports.
export { UsersAuthFacade } from './services/users-auth.facade.js';
export type { UserResponse, UserWithCredentialsPayload } from './types/user-payload.types.js';

// Privileged read adapter contract. DI ownership stays in AccountsModule.
export { AdminUsersReadService } from './services/admin-users-read.service.js';
export type { AdminUsersReadActor } from './services/admin-users-read.service.js';
export { adminUsersQuerySchema } from './dto/admin-users-query.dto.js';
export type { AdminUsersQuery } from './dto/admin-users-query.dto.js';

// Shared account adapter contracts; storage, repository and cleanup remain private.
export { UsersService } from './services/users.service.js';
export { AvatarSelfFacade } from './avatar/avatar-self.facade.js';
export { MAX_AVATAR_SIZE } from './avatar/avatar-validation.js';
export type { AvatarUploadFile } from './avatar/avatar-validation.js';
export { updateMyProfileSchema } from './dto/update-my-profile.dto.js';
export type { UpdateMyProfileDto } from './dto/update-my-profile.dto.js';
export { updateMyPreferencesSchema } from './dto/update-my-preferences.dto.js';
export type { UpdateMyPreferencesDto } from './dto/update-my-preferences.dto.js';
export { updateMyWorkoutPreferencesSchema } from './dto/update-my-workout-preferences.dto.js';
export type { UpdateMyWorkoutPreferencesDto } from './dto/update-my-workout-preferences.dto.js';

// Public avatar read contract; validation and storage remain private.
export { AvatarPublicReadFacade } from './avatar/avatar-public-read.facade.js';

// R4c: narrow persisted staff membership contract; no session or permission grant.
export { ADMIN_MEMBERSHIP_READER } from './types/admin-membership-reader.contract.js';
export type {
  AdminMembershipReader,
  AdminMembershipPermissionComparison,
  AdminMembershipSessionAuthority,
} from './types/admin-membership-reader.contract.js';

// R4f: dormant operation-specific Accounts boundary for trusted browser proof.
export {
  AdminMembershipMutationService,
  adminMembershipMutationCommandSchema,
} from './services/admin-membership-mutation.service.js';
export type { AdminMembershipMutationResult } from './services/admin-membership-mutation.service.js';
