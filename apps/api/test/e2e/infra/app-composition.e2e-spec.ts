import { TemplateSharesController } from '../../../src/interfaces/shared/workout-templates/controllers/template-shares.controller.js';
import { TemplateSharesService } from '../../../src/core/workout-templates/public-api.js';
import { WorkoutTemplatesController } from '../../../src/interfaces/shared/workout-templates/controllers/workout-templates.controller.js';
import { WorkoutTemplatesService } from '../../../src/core/workout-templates/public-api.js';
import { WorkoutTemplatesModule } from '../../../src/core/workout-templates/workout-templates.module.js';
import { TemplateFoldersService } from '../../../src/core/workout-templates/public-api.js';
import { SharedWorkoutTemplatesApiModule } from '../../../src/interfaces/shared/workout-templates/shared-workout-templates-api.module.js';
import { TemplateFoldersController } from '../../../src/interfaces/shared/workout-templates/controllers/template-folders.controller.js';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { readFileSync } from 'node:fs';
import { METHOD_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import type { INestApplication } from '@nestjs/common';
import { ApplicationConfig, ModulesContainer } from '@nestjs/core';
import { CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import {
  AuthenticationGuard,
  AuthenticationRegistry,
  AuthenticationStorage,
} from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import {
  AuthorizationDeclarationGuard,
  classifyAuthorizationDeclaration,
} from '#common/authorization/authorization-declaration.guard';
import { EmailVerificationMailer } from '../../../src/core/authentication/mailers/email-verification.mailer.js';
import { PasswordResetMailer } from '../../../src/core/authentication/mailers/password-reset.mailer.js';
import { JwtAuth } from '../../../src/core/authentication/providers/jwt-auth.provider.js';
import { SessionAuth } from '../../../src/core/authentication/providers/session-auth.provider.js';
import { AdminSessionAuth } from '../../../src/core/authentication/providers/admin-session-auth.provider.js';
import { AdminMfaSessionReader } from '../../../src/core/authentication/stores/admin-mfa-session-reader.js';
import { AdminMfaChallengeService } from '../../../src/core/authentication/services/admin-mfa-challenge.service.js';
import { AdminMfaReplacementService } from '../../../src/core/authentication/services/admin-mfa-replacement.service.js';
import { AdminMfaRecoveryService } from '../../../src/core/authentication/services/admin-mfa-recovery.service.js';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { AdminSessionFacade } from '../../../src/core/authentication/services/admin-session.facade.js';
import { AdminSignInService } from '../../../src/core/authentication/services/admin-sign-in.service.js';
import { AuthHttpQuotaFacade } from '../../../src/core/authentication/services/auth-http-quota.facade.js';
import { CredentialsService } from '../../../src/core/authentication/services/credentials.service.js';
import { TokenCleanupService } from '../../../src/core/authentication/services/token-cleanup.service.js';
import { AuthAccountThrottleService } from '../../../src/core/authentication/services/auth-account-throttle.service.js';
import { AuthCleanupLockService } from '../../../src/core/authentication/services/auth-cleanup-lock.service.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { UsersRepository } from '../../../src/core/accounts/repositories/users.repository.js';
import { AdminUsersReadService } from '../../../src/core/accounts/services/admin-users-read.service.js';
import { UsersService } from '../../../src/core/accounts/services/users.service.js';
import { UsersAuthFacade } from '../../../src/core/accounts/public-api.js';
import { AdminAccountStatusService } from '../../../src/core/accounts/services/admin-account-status.service.js';
import { AvatarDiskStorage } from '../../../src/core/accounts/avatar/avatar-disk.storage.js';
import { AvatarService } from '../../../src/core/accounts/avatar/avatar.service.js';
import { AvatarSelfFacade } from '../../../src/core/accounts/avatar/avatar-self.facade.js';
import { AvatarImageProcessor } from '../../../src/core/accounts/avatar/avatar-image.processor.js';
import { AvatarOrphanCleanupService } from '../../../src/core/accounts/avatar/avatar-orphan-cleanup.service.js';
import { AvatarPublicReadFacade } from '../../../src/core/accounts/avatar/avatar-public-read.facade.js';
import { PublicAuthenticationApiModule } from '../../../src/interfaces/public/authentication/public-authentication-api.module.js';
import { AuthController } from '../../../src/interfaces/public/authentication/controllers/auth.controller.js';
import { EmailVerificationController } from '../../../src/interfaces/public/authentication/controllers/email-verification.controller.js';
import { PasswordResetController } from '../../../src/interfaces/public/authentication/controllers/password-reset.controller.js';
import { SignOutController } from '../../../src/interfaces/public/authentication/controllers/sign-out.controller.js';
import { TokensController } from '../../../src/interfaces/public/authentication/controllers/tokens.controller.js';
import { SharedAuthenticationApiModule } from '../../../src/interfaces/shared/authentication/shared-authentication-api.module.js';
import { EmailVerificationResendController } from '../../../src/interfaces/shared/authentication/controllers/email-verification-resend.controller.js';
import { SessionsController } from '../../../src/interfaces/shared/authentication/controllers/sessions.controller.js';
import { AdminAuthenticationApiModule } from '../../../src/interfaces/admin/authentication/admin-authentication-api.module.js';
import { AdminAuthController } from '../../../src/interfaces/admin/authentication/controllers/admin-auth.controller.js';
import { AdminSessionsController } from '../../../src/interfaces/admin/authentication/controllers/admin-sessions.controller.js';
import { AdminSignOutController } from '../../../src/interfaces/admin/authentication/controllers/admin-sign-out.controller.js';
import { PublicAccountsApiModule } from '../../../src/interfaces/public/accounts/public-accounts-api.module.js';
import { AvatarPublicController } from '../../../src/interfaces/public/accounts/controllers/avatar-public.controller.js';
import { SharedAccountsApiModule } from '../../../src/interfaces/shared/accounts/shared-accounts-api.module.js';
import { UsersController } from '../../../src/interfaces/shared/accounts/controllers/users.controller.js';
import { AdminAccountsApiModule } from '../../../src/interfaces/admin/accounts/admin-accounts-api.module.js';
import { AdminDashboardMetricsController } from '../../../src/interfaces/admin/accounts/controllers/admin-dashboard-metrics.controller.js';
import { AdminUsersController } from '../../../src/interfaces/admin/accounts/controllers/admin-users.controller.js';
import { RolesGuard } from '../../../src/common/guards/roles.guard.js';
import { PermissionsGuard } from '../../../src/common/rbac/permissions.guard.js';
import { AdminNotificationsApiModule } from '../../../src/interfaces/admin/notifications/admin-notifications-api.module.js';
import { SharedNotificationsApiModule } from '../../../src/interfaces/shared/notifications/shared-notifications-api.module.js';
import { AdminNotificationInboxController } from '../../../src/interfaces/admin/notifications/controllers/admin-notification-inbox.controller.js';
import { NotificationSettingsController } from '../../../src/interfaces/shared/notifications/controllers/notification-settings.controller.js';
import { NotificationInboxController } from '../../../src/interfaces/shared/notifications/controllers/notification-inbox.controller.js';
import { NotificationSettingsRepository } from '../../../src/core/notifications/repositories/notification-settings.repository.js';
import { NotificationInboxRepository } from '../../../src/core/notifications/repositories/notification-inbox.repository.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { OutboxDispatchService } from '../../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationDeliveryRepository } from '../../../src/core/notifications/repositories/notification-delivery.repository.js';
import { NotificationRetentionRepository } from '../../../src/core/notifications/repositories/notification-retention.repository.js';
import { NotificationRetentionService } from '../../../src/core/notifications/services/notification-retention.service.js';
import { NotificationEmailSender } from '../../../src/core/notifications/delivery/notification-email.sender.js';
import { NotificationEmailDispatchService } from '../../../src/core/notifications/services/notification-email-dispatch.service.js';
import { AdminNotificationInboxRepository } from '../../../src/core/notifications/repositories/admin-notification-inbox.repository.js';
import {
  NotificationSettingsService,
  NotificationInboxService,
  AdminNotificationInboxService,
} from '../../../src/core/notifications/public-api.js';
import { NotificationWorkerMetricsModule } from '../../../src/common/http-metrics/notification-worker-metrics.module.js';
import { NotificationWorkerMetricsRegistry } from '../../../src/common/http-metrics/notification-worker-metrics.registry.js';
import { NotificationQueueMetricsService } from '../../../src/common/http-metrics/notification-queue-metrics.service.js';
import { AdminTrainerOnboardingApiModule } from '../../../src/interfaces/admin/trainer-onboarding/admin-trainer-onboarding-api.module.js';
import { SharedTrainerOnboardingApiModule } from '../../../src/interfaces/shared/trainer-onboarding/shared-trainer-onboarding-api.module.js';
import { SharedAccountDeletionRequestsApiModule } from '../../../src/interfaces/shared/account-deletion-requests/shared-account-deletion-requests-api.module.js';
import { TrainerReviewController } from '../../../src/interfaces/admin/trainer-onboarding/controllers/trainer-review.controller.js';
import { TrainerApplicationsController } from '../../../src/interfaces/shared/trainer-onboarding/controllers/trainer-applications.controller.js';
import { AccountDeletionRequestsController } from '../../../src/interfaces/shared/account-deletion-requests/controllers/account-deletion-requests.controller.js';
import { AccountDeletionRequestsRepository } from '../../../src/core/account-deletion-requests/repositories/account-deletion-requests.repository.js';
import { TrainerApplicationsRepository } from '../../../src/core/trainer-onboarding/repositories/trainer-applications.repository.js';
import { TrainerReviewRepository } from '../../../src/core/trainer-onboarding/repositories/trainer-review.repository.js';
import { AdminAuditModule } from '../../../src/common/audit/admin-audit.module.js';
import { AdminAuditLogger } from '../../../src/common/audit/admin-audit.logger.js';
import { RateLimitStorageModule } from '../../../src/common/rate-limit/rate-limit-storage.module.js';
import { DistributedThrottlerStorage } from '../../../src/common/rate-limit/distributed-throttler.storage.js';
import { AdminExercisesApiModule } from '../../../src/interfaces/admin/exercises/admin-exercises-api.module.js';
import { AdminExercisesController } from '../../../src/interfaces/admin/exercises/controllers/admin-exercises.controller.js';
import { AdminApiModule } from '../../../src/interfaces/admin/admin-api.module.js';
import {
  TrainerApplicationsService,
  TrainerReviewService,
} from '../../../src/core/trainer-onboarding/public-api.js';
import { AccountDeletionRequestsService } from '../../../src/core/account-deletion-requests/public-api.js';
import { TrainerApiModule } from '../../../src/interfaces/trainer/trainer-api.module.js';
import { PublicApiModule } from '../../../src/interfaces/public/public-api.module.js';
import { SharedApiModule } from '../../../src/interfaces/shared/shared-api.module.js';
import { AthleteExercisesApiModule } from '../../../src/interfaces/athlete/exercises/athlete-exercises-api.module.js';
import { AthleteTrainingProgramsApiModule } from '../../../src/interfaces/athlete/training-programs/athlete-training-programs-api.module.js';
import { PublicExercisesApiModule } from '../../../src/interfaces/public/exercises/public-exercises-api.module.js';
import { SharedExercisesApiModule } from '../../../src/interfaces/shared/exercises/shared-exercises-api.module.js';
import { SharedTrainerAthleteRelationshipsApiModule } from '../../../src/interfaces/shared/trainer-athlete-relationships/shared-trainer-athlete-relationships-api.module.js';
import { SharedTrainingProgramsApiModule } from '../../../src/interfaces/shared/training-programs/shared-training-programs-api.module.js';
import { TrainerTrainerAthleteRelationshipsApiModule } from '../../../src/interfaces/trainer/trainer-athlete-relationships/trainer-trainer-athlete-relationships-api.module.js';
import { TrainerTrainingProgramsApiModule } from '../../../src/interfaces/trainer/training-programs/trainer-training-programs-api.module.js';
import { ExerciseTrainerAccessController } from '../../../src/interfaces/athlete/exercises/controllers/exercise-trainer-access.controller.js';
import { PublicExercisesController } from '../../../src/interfaces/public/exercises/controllers/public-exercises.controller.js';
import { ExercisesController } from '../../../src/interfaces/shared/exercises/controllers/exercises.controller.js';
import { TrainerAthletesController } from '../../../src/interfaces/shared/trainer-athlete-relationships/controllers/trainer-athletes.controller.js';
import { TrainerDashboardController } from '../../../src/interfaces/trainer/trainer-athlete-relationships/controllers/trainer-dashboard.controller.js';
import { AthleteTrainingProgramAssignmentsController } from '../../../src/interfaces/athlete/training-programs/controllers/athlete-training-program-assignments.controller.js';
import { SharedTrainingProgramAssignmentsController } from '../../../src/interfaces/shared/training-programs/controllers/shared-training-program-assignments.controller.js';
import { TrainerTrainingProgramAssignmentsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-assignments.controller.js';
import { TrainingProgramExercisesController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-exercises.controller.js';
import { TrainingProgramSetsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-sets.controller.js';
import { TrainingProgramVersionsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-versions.controller.js';
import { TrainingProgramWorkoutsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-workouts.controller.js';
import { TrainingProgramsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-programs.controller.js';
import {
  ExercisesService,
  ExerciseTrainerAccessService,
} from '../../../src/core/exercises/public-api.js';
import {
  TrainerAthletesService,
  TrainerDashboardService,
} from '../../../src/core/trainer-athlete-relationships/public-api.js';
import { TrainingProgramsService } from '../../../src/core/training-programs/public-api.js';
import { AthleteApiModule } from '../../../src/interfaces/athlete/athlete-api.module.js';
import { AthleteBodyMeasurementsApiModule } from '../../../src/interfaces/athlete/body-measurements/athlete-body-measurements-api.module.js';
import { AthleteWorkoutAnalyticsApiModule } from '../../../src/interfaces/athlete/workout-analytics/athlete-workout-analytics-api.module.js';
import { AthleteWorkoutsApiModule } from '../../../src/interfaces/athlete/workouts/athlete-workouts-api.module.js';
import { BodyMeasurementsController } from '../../../src/interfaces/athlete/body-measurements/controllers/body-measurements.controller.js';
import { WorkoutAnalyticsController } from '../../../src/interfaces/athlete/workout-analytics/controllers/workout-analytics.controller.js';
import { WorkoutsController } from '../../../src/interfaces/athlete/workouts/controllers/workouts.controller.js';
import { createOpenApiDocument } from '../../../src/infra/openapi/openapi.js';
import { AccountDeletionRequestsModule } from '../../../src/core/account-deletion-requests/account-deletion-requests.module.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import { BodyMeasurementsModule } from '../../../src/core/body-measurements/body-measurements.module.js';
import { BodyMeasurementsService } from '../../../src/core/body-measurements/public-api.js';
import { ExercisesModule } from '../../../src/core/exercises/exercises.module.js';
import { NotificationsModule } from '../../../src/core/notifications/notifications.module.js';
import { NotificationWorkerHealthService } from '../../../src/core/notifications/services/notification-worker-health.service.js';
import { NotificationWorkerModule } from '../../../src/core/notifications/notification-worker.module.js';
import { TrainerAthleteRelationshipsModule } from '../../../src/core/trainer-athlete-relationships/trainer-athlete-relationships.module.js';
import { TrainerOnboardingModule } from '../../../src/core/trainer-onboarding/trainer-onboarding.module.js';
import { TrainingProgramsModule } from '../../../src/core/training-programs/training-programs.module.js';
import { AccountsModule } from '../../../src/core/accounts/accounts.module.js';
import { WorkoutAnalyticsModule } from '../../../src/core/workout-analytics/workout-analytics.module.js';
import { WorkoutAnalyticsService } from '../../../src/core/workout-analytics/public-api.js';
import { WorkoutsModule } from '../../../src/core/workouts/workouts.module.js';
import { WorkoutsService } from '../../../src/core/workouts/public-api.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Production AppModule composition (HTTP + PostgreSQL)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    useTestDatabase();
    // No test-only feature imports: they could hide a missing production edge.
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = fixture.createNestApplication();
    enableUriVersioning(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    if (!app) return;
    const registry = app.get(SchedulerRegistry);
    const shutdown = [
      OutboxDispatchService,
      NotificationEmailDispatchService,
      NotificationRetentionService,
    ].map((worker) => vi.spyOn(app.get(worker), 'onModuleDestroy'));
    try {
      await app.close();
      for (const hook of shutdown) expect(hook).toHaveBeenCalledTimes(1);
      expect(registry.getCronJobs().size).toBe(0);
    } finally {
      for (const hook of shutdown) hook.mockRestore();
    }
  }, 20_000);

  it('reaches every business module exactly once without business controllers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    for (const owner of [
      AccountDeletionRequestsModule,
      AuthenticationModule,
      BodyMeasurementsModule,
      ExercisesModule,
      NotificationsModule,
      TrainerAthleteRelationshipsModule,
      TrainerOnboardingModule,
      TrainingProgramsModule,
      AccountsModule,
      WorkoutAnalyticsModule,
      WorkoutsModule,
    ]) {
      const instances = modules.filter((module) => module.metatype === owner);
      expect(instances, owner.name).toHaveLength(1);
      expect(instances[0]?.controllers.size, owner.name).toBe(0);
    }
  });

  it.each([
    [
      BodyMeasurementsModule,
      AthleteApiModule,
      AthleteBodyMeasurementsApiModule,
      BodyMeasurementsService,
      [BodyMeasurementsController],
    ],
    [
      WorkoutAnalyticsModule,
      AthleteApiModule,
      AthleteWorkoutAnalyticsApiModule,
      WorkoutAnalyticsService,
      [WorkoutAnalyticsController],
    ],
    [
      WorkoutsModule,
      AthleteApiModule,
      AthleteWorkoutsApiModule,
      WorkoutsService,
      [WorkoutsController],
    ],
    [
      ExercisesModule,
      PublicApiModule,
      PublicExercisesApiModule,
      ExercisesService,
      [PublicExercisesController],
    ],
    [
      ExercisesModule,
      SharedApiModule,
      SharedExercisesApiModule,
      ExercisesService,
      [ExercisesController],
    ],
    [
      ExercisesModule,
      AthleteApiModule,
      AthleteExercisesApiModule,
      ExerciseTrainerAccessService,
      [ExerciseTrainerAccessController],
    ],
    [
      TrainerAthleteRelationshipsModule,
      SharedApiModule,
      SharedTrainerAthleteRelationshipsApiModule,
      TrainerAthletesService,
      [TrainerAthletesController],
    ],
    [
      TrainerAthleteRelationshipsModule,
      TrainerApiModule,
      TrainerTrainerAthleteRelationshipsApiModule,
      TrainerDashboardService,
      [TrainerDashboardController],
    ],
    [
      TrainingProgramsModule,
      SharedApiModule,
      SharedTrainingProgramsApiModule,
      TrainingProgramsService,
      [SharedTrainingProgramAssignmentsController],
    ],
    [
      TrainingProgramsModule,
      AthleteApiModule,
      AthleteTrainingProgramsApiModule,
      TrainingProgramsService,
      [AthleteTrainingProgramAssignmentsController],
    ],
    [
      TrainingProgramsModule,
      TrainerApiModule,
      TrainerTrainingProgramsApiModule,
      TrainingProgramsService,
      [
        TrainerTrainingProgramAssignmentsController,
        TrainingProgramExercisesController,
        TrainingProgramSetsController,
        TrainingProgramVersionsController,
        TrainingProgramWorkoutsController,
        TrainingProgramsController,
      ],
    ],
    [
      TrainerOnboardingModule,
      SharedApiModule,
      SharedTrainerOnboardingApiModule,
      TrainerApplicationsService,
      [TrainerApplicationsController],
    ],
    [
      TrainerOnboardingModule,
      AdminApiModule,
      AdminTrainerOnboardingApiModule,
      TrainerReviewService,
      [TrainerReviewController],
    ],
    [
      AccountDeletionRequestsModule,
      SharedApiModule,
      SharedAccountDeletionRequestsApiModule,
      AccountDeletionRequestsService,
      [AccountDeletionRequestsController],
    ],
    [
      NotificationsModule,
      SharedApiModule,
      SharedNotificationsApiModule,
      NotificationSettingsService,
      [NotificationSettingsController],
    ],
    [
      NotificationsModule,
      SharedApiModule,
      SharedNotificationsApiModule,
      NotificationInboxService,
      [NotificationInboxController],
    ],
    [
      ExercisesModule,
      AdminApiModule,
      AdminExercisesApiModule,
      ExercisesService,
      [AdminExercisesController],
    ],
    [
      NotificationsModule,
      AdminApiModule,
      AdminNotificationsApiModule,
      AdminNotificationInboxService,
      [AdminNotificationInboxController],
    ],
    [
      AuthenticationModule,
      PublicApiModule,
      PublicAuthenticationApiModule,
      CredentialsService,
      [
        AuthController,
        TokensController,
        PasswordResetController,
        EmailVerificationController,
        SignOutController,
      ],
    ],
    [
      AuthenticationModule,
      SharedApiModule,
      SharedAuthenticationApiModule,
      AuthHttpQuotaFacade,
      [EmailVerificationResendController, SessionsController],
    ],
    [
      AuthenticationModule,
      AdminApiModule,
      AdminAuthenticationApiModule,
      AdminSignInService,
      [AdminAuthController],
    ],
    [
      AuthenticationModule,
      AdminApiModule,
      AdminAuthenticationApiModule,
      AdminSessionFacade,
      [AdminSessionsController, AdminSignOutController],
    ],
    [
      AccountsModule,
      PublicApiModule,
      PublicAccountsApiModule,
      AvatarPublicReadFacade,
      [AvatarPublicController],
    ],
    [AccountsModule, SharedApiModule, SharedAccountsApiModule, UsersService, [UsersController]],
    [
      WorkoutTemplatesModule,
      SharedApiModule,
      SharedWorkoutTemplatesApiModule,
      TemplateFoldersService,
      [TemplateFoldersController, WorkoutTemplatesController, TemplateSharesController],
    ],
    [
      WorkoutTemplatesModule,
      SharedApiModule,
      SharedWorkoutTemplatesApiModule,
      WorkoutTemplatesService,
      [TemplateFoldersController, WorkoutTemplatesController, TemplateSharesController],
    ],
    [
      WorkoutTemplatesModule,
      SharedApiModule,
      SharedWorkoutTemplatesApiModule,
      TemplateSharesService,
      [TemplateFoldersController, WorkoutTemplatesController, TemplateSharesController],
    ],
    [AccountsModule, SharedApiModule, SharedAccountsApiModule, AvatarSelfFacade, [UsersController]],
    [
      AccountsModule,
      AdminApiModule,
      AdminAccountsApiModule,
      AdminUsersReadService,
      [AdminUsersController, AdminDashboardMetricsController],
    ],
  ] as const)(
    'composes %s through %s / %s without a direct root import',
    (owner, audience, leaf, service, controllers) => {
      const rootImports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
      expect(rootImports).toContain(audience);
      expect(rootImports).not.toContain(owner);
      const audienceImports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, audience);
      expect(audienceImports).toContain(leaf);
      const leafImports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, leaf);
      expect(leafImports).toContain(owner);

      const modules = [...app.get(ModulesContainer).values()];
      expect(modules.filter((module) => module.metatype === leaf)).toHaveLength(1);
      expect(
        modules.filter((module) => module.providers.has(service)).map((module) => module.metatype),
      ).toEqual([owner]);
      expect(app.select(owner).get(service, { strict: true })).toBe(app.get(service));
      for (const controller of controllers) {
        expect(
          modules
            .filter((module) => module.controllers.has(controller))
            .map((module) => module.metatype),
        ).toEqual([leaf]);
        expect(app.select(leaf).get(controller, { strict: true })).toBe(app.get(controller));
      }
    },
  );

  it.each([
    [TrainerOnboardingModule, TrainerApplicationsRepository],
    [TrainerOnboardingModule, TrainerReviewRepository],
    [AccountDeletionRequestsModule, AccountDeletionRequestsRepository],
    [AdminAuditModule, AdminAuditLogger],
    [RateLimitStorageModule, DistributedThrottlerStorage],
    [NotificationsModule, NotificationSettingsRepository],
    [NotificationsModule, NotificationInboxRepository],
    [NotificationsModule, AdminNotificationInboxRepository],
    [NotificationWorkerModule, OutboxDispatchRepository],
    [NotificationWorkerModule, OutboxDispatchService],
    [NotificationWorkerModule, NotificationDeliveryRepository],
    [NotificationWorkerModule, NotificationRetentionRepository],
    [NotificationWorkerModule, NotificationRetentionService],
    [NotificationWorkerModule, NotificationEmailSender],
    [NotificationWorkerModule, NotificationEmailDispatchService],
    [NotificationWorkerModule, NotificationWorkerHealthService],
    [NotificationWorkerMetricsModule, NotificationWorkerMetricsRegistry],
    [AppModule, NotificationQueueMetricsService],
    [AuthenticationModule, AuthAccountThrottleService],
    [AuthenticationModule, SessionAuth],
    [AuthenticationModule, AdminCookieAuthService],
    [AuthenticationModule, AdminMfaEnrollmentService],
    [AuthenticationModule, AdminMfaChallengeService],
    [AuthenticationModule, AdminMfaRecoveryService],
    [AuthenticationModule, AdminMfaReplacementService],
    [AuthenticationModule, AdminMfaSessionReader],
    [AuthenticationModule, AdminSessionAuth],
    [AuthenticationModule, EmailVerificationMailer],
    [AuthenticationModule, JwtAuth],
    [AuthenticationModule, PasswordResetMailer],
    [AuthenticationModule, PrismaMfaStore],
    [AuthenticationModule, PrismaSessionStore],
    [AuthenticationModule, PrismaTokenStore],
    [AuthenticationModule, TokenCleanupService],
    [AuthenticationModule, AuthCleanupLockService],
    [AccountsModule, UsersRepository],
    [AccountsModule, UsersAuthFacade],
    [AccountsModule, AdminAccountStatusService],
    [AccountsModule, AvatarService],
    [AccountsModule, AvatarDiskStorage],
    [AccountsModule, AvatarImageProcessor],
    [AccountsModule, AvatarOrphanCleanupService],
  ] as const)('retains unique %s / %s provider ownership', (owner, provider) => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
    ).toEqual([owner]);
    expect(app.select(owner).get(provider, { strict: true })).toBe(app.get(provider));
  });

  it('has no direct business-module imports at the root', () => {
    const rootImports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    for (const owner of [
      AccountDeletionRequestsModule,
      AuthenticationModule,
      BodyMeasurementsModule,
      ExercisesModule,
      NotificationsModule,
      TrainerAthleteRelationshipsModule,
      TrainerOnboardingModule,
      TrainingProgramsModule,
      AccountsModule,
      WorkoutAnalyticsModule,
      WorkoutsModule,
    ]) {
      expect(rootImports).not.toContain(owner);
    }
    expect(rootImports).toEqual(
      expect.arrayContaining([
        PublicApiModule,
        SharedApiModule,
        AthleteApiModule,
        TrainerApiModule,
        AdminApiModule,
      ]),
    );
  });

  it('registers the existing ordered authentication providers, handlers and database stores exactly once', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const auth = app.select(AuthenticationModule);
    const registry = app.get(AuthenticationRegistry);
    const storage = app.get(AuthenticationStorage);
    const chain = [SessionAuth, JwtAuth, AdminSessionAuth] as const;
    expect(registry.providers).toHaveLength(chain.length);
    for (const [index, provider] of chain.entries()) {
      expect(registry.providers[index]).toBe(auth.get(provider, { strict: true }));
    }
    expect(registry.handler('emailVerification')).toBe(
      auth.get(EmailVerificationMailer, { strict: true }),
    );
    expect(registry.handler('passwordReset')).toBe(auth.get(PasswordResetMailer, { strict: true }));
    expect(storage.sessions).toBe(auth.get(PrismaSessionStore, { strict: true }));
    expect(storage.refreshTokens).toBe(auth.get(PrismaTokenStore, { strict: true }));
    expect(storage.emailTokens).toBe(auth.get(PrismaTokenStore, { strict: true }));
    expect(storage.mfa).toBe(auth.get(PrismaMfaStore, { strict: true }));
    for (const provider of [AuthenticationRegistry, AuthenticationStorage]) {
      expect(modules.filter((module) => module.providers.has(provider))).toHaveLength(1);
    }
    expect(app.select(AppModule).get(RolesGuard, { strict: true })).toBe(app.get(RolesGuard));
    expect(app.select(AppModule).get(PermissionsGuard, { strict: true })).toBe(
      app.get(PermissionsGuard),
    );
  });

  it('exposes the same worker counters through the root queue metrics service', async () => {
    const workers = app
      .select(NotificationWorkerMetricsModule)
      .get(NotificationWorkerMetricsRegistry, { strict: true });
    const queue = app.select(AppModule).get(NotificationQueueMetricsService, { strict: true });
    const metric = 'gym_api_notification_outbox_results_total{outcome="processed"}';
    const read = (text: string) => {
      const line = text.split('\n').find((row) => row.startsWith(metric + ' '));
      expect(line).toBeDefined();
      return Number(line!.slice(metric.length + 1));
    };
    const before = read(workers.render());
    workers.recordOutbox({ processed: 1 });
    expect(read(await queue.render())).toBe(before + 1);
  });

  it('composes the private worker once from the combined root, not from HTTP interfaces', () => {
    const imports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    expect(imports).toContain(NotificationWorkerModule);
    const modules = [...app.get(ModulesContainer).values()];
    const workers = modules.filter((module) => module.metatype === NotificationWorkerModule);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.controllers.size).toBe(0);
    expect(Object.keys(app.get(NotificationWorkerHealthService).snapshot())).toEqual([
      'outbox',
      'email',
      'retention',
    ]);
    expect(
      modules
        .filter((module) =>
          [...module.imports].some(
            (dependency) => dependency.metatype === NotificationWorkerModule,
          ),
        )
        .map((module) => module.metatype),
    ).toEqual([AppModule]);
  });

  it('retains exactly five scheduled cron jobs with the existing schedules', () => {
    const registry = app.get(SchedulerRegistry);
    const jobs = [...registry.getCronJobs().values()];
    expect(jobs.map((job) => String(job.cronTime.source)).sort()).toEqual(
      [
        CronExpression.EVERY_DAY_AT_3AM,
        '0 4 * * *',
        '*/15 * * * * *',
        '*/15 * * * * *',
        '0 */15 * * * *',
      ].sort(),
    );
    expect(jobs.every((job) => job.waitForCompletion)).toBe(true);
    expect(jobs.filter((job) => job.cronTime.timeZone === 'Europe/Kyiv')).toHaveLength(2);
    expect(registry.getIntervals()).toHaveLength(0);
    expect(registry.getTimeouts()).toHaveLength(0);
  });

  it('registers every canonical method/path exactly once, with only the excluded metrics route extra', () => {
    // This acceptance check is specific to the current Express adapter. Do not
    // silently skip it if the adapter changes; re-evaluate during that migration.
    const express = app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
    // Nest binds the three root middleware to Express all-method wildcard
    // routes. These are not controller endpoints.
    const middleware = express.router.stack.filter(({ route }) => route?.path === '/{*splat}');
    expect(middleware).toHaveLength(3);
    const actual = express.router.stack.flatMap(({ route }) => {
      if (!route || route.path === '/{*splat}') return [];
      const path = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      return Object.entries(route.methods)
        .filter(([, enabled]) => enabled)
        .map(([method]) => method + ' ' + path);
    });
    const expected = Object.entries(createOpenApiDocument(app).paths).flatMap(([path, item]) =>
      Object.keys(item)
        .filter((method) => methods.has(method))
        .map((method) => method + ' ' + path),
    );
    // Compare arrays, not sets: duplicates must fail, even if Swagger collapses them.
    expect(actual.sort()).toEqual([...expected, 'get /internal/metrics'].sort());
  });

  it('reconciles authorization declarations on the actual composed controllers without global cutover', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const controllers = modules.flatMap((module) =>
      [...module.controllers.values()].map((wrapper) => wrapper.metatype!),
    );
    expect(new Set(controllers).size).toBe(controllers.length);
    const counts: Record<string, number> = {};
    for (const controller of controllers) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const action = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as
          object | undefined;
        if (!action || !Reflect.hasMetadata(METHOD_METADATA, action)) continue;
        const category = classifyAuthorizationDeclaration(controller, action);
        expect(category, controller.name + '.' + name).not.toBeNull();
        counts[category!] = (counts[category!] ?? 0) + 1;
      }
    }
    expect(counts).toEqual({
      'local-guard': 6,
      admin: 11,
      'ordinary-strict': 73,
      'ordinary-owner': 33,
      'ordinary-actor': 4,
      optional: 4,
      public: 15,
    });
    const config = app.get(ApplicationConfig);
    const guards = config.getGlobalGuards();
    expect(guards.filter((guard) => guard instanceof AuthenticationGuard)).toHaveLength(1);
    expect(guards).not.toContainEqual(expect.any(AuthorizationGuard));
    expect(guards).not.toContainEqual(expect.any(AuthorizationDeclarationGuard));
    expect(config.getGlobalRequestGuards()).toHaveLength(0);
  });

  it('retains the full canonical OpenAPI contract', () => {
    const canonical: unknown = JSON.parse(
      readFileSync(new URL('../../../openapi/openapi.json', import.meta.url), 'utf8'),
    );
    expect(createOpenApiDocument(app)).toEqual(canonical);
  });
});
