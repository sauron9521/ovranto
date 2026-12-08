import { AdminNotificationInboxRepository } from '../../../src/core/notifications/repositories/admin-notification-inbox.repository.js';
import { AdminNotificationInboxController } from '../../../src/interfaces/admin/notifications/controllers/admin-notification-inbox.controller.js';
import { AdminNotificationsApiModule } from '../../../src/interfaces/admin/notifications/admin-notifications-api.module.js';
import { Inject, Injectable, Module, type INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { NotificationsModule } from '../../../src/core/notifications/notifications.module.js';
import { NotificationWorkerModule } from '../../../src/core/notifications/notification-worker.module.js';
import {
  AdminNotificationInboxService,
  NotificationInboxService,
  NotificationSettingsService,
} from '../../../src/core/notifications/public-api.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { OutboxDispatchService } from '../../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationEmailSender } from '../../../src/core/notifications/delivery/notification-email.sender.js';
import { NotificationEmailDispatchService } from '../../../src/core/notifications/services/notification-email-dispatch.service.js';
import { NotificationRetentionRepository } from '../../../src/core/notifications/repositories/notification-retention.repository.js';
import { NotificationRetentionService } from '../../../src/core/notifications/services/notification-retention.service.js';
import { NotificationDeliveryRepository } from '../../../src/core/notifications/repositories/notification-delivery.repository.js';
import { NotificationInboxRepository } from '../../../src/core/notifications/repositories/notification-inbox.repository.js';
import { NotificationInboxController } from '../../../src/interfaces/shared/notifications/controllers/notification-inbox.controller.js';
import { NotificationSettingsRepository } from '../../../src/core/notifications/repositories/notification-settings.repository.js';
import { NotificationSettingsController } from '../../../src/interfaces/shared/notifications/controllers/notification-settings.controller.js';
import { SharedNotificationsApiModule } from '../../../src/interfaces/shared/notifications/shared-notifications-api.module.js';
import { AdminAuditLogger } from '../../../src/common/audit/admin-audit.logger.js';
import { AdminAuditModule } from '../../../src/common/audit/admin-audit.module.js';
import { DistributedThrottlerStorage } from '../../../src/common/rate-limit/distributed-throttler.storage.js';
import { RateLimitStorageModule } from '../../../src/common/rate-limit/rate-limit-storage.module.js';
import { PrismaModule } from '../../../src/infra/database/prisma.module.js';
import { PrismaService } from '../../../src/infra/database/prisma.service.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import { CredentialsService } from '../../../src/core/authentication/services/credentials.service.js';
import { BodyMeasurementsModule } from '../../../src/core/body-measurements/body-measurements.module.js';
import {
  BodyMeasurementsService,
  BodyMeasurementStatisticsService,
} from '../../../src/core/body-measurements/public-api.js';
import { BodyMeasurementsRepository } from '../../../src/core/body-measurements/repositories/body-measurements.repository.js';
import { BodyMeasurementStatisticsRepository } from '../../../src/core/body-measurements/repositories/body-measurement-statistics.repository.js';
import { BodyMeasurementsController } from '../../../src/interfaces/athlete/body-measurements/controllers/body-measurements.controller.js';
import { AthleteBodyMeasurementsApiModule } from '../../../src/interfaces/athlete/body-measurements/athlete-body-measurements-api.module.js';
import { AthleteApiModule } from '../../../src/interfaces/athlete/athlete-api.module.js';
import { ExercisesModule } from '../../../src/core/exercises/exercises.module.js';
import {
  ExercisesService,
  ExerciseTrainerAccessService,
  WORKOUT_EXERCISE_READER,
  type WorkoutExerciseReader,
  TRAINING_PROGRAM_EXERCISE_READER,
  type TrainingProgramExerciseReader,
} from '../../../src/core/exercises/public-api.js';
import { ExercisesRepository } from '../../../src/core/exercises/repositories/exercises.repository.js';
import { ExerciseTrainerAccessRepository } from '../../../src/core/exercises/repositories/exercise-trainer-access.repository.js';
import { PublicExercisesController } from '../../../src/interfaces/public/exercises/controllers/public-exercises.controller.js';
import { PublicExercisesApiModule } from '../../../src/interfaces/public/exercises/public-exercises-api.module.js';
import { ExercisesController } from '../../../src/interfaces/shared/exercises/controllers/exercises.controller.js';
import { SharedExercisesApiModule } from '../../../src/interfaces/shared/exercises/shared-exercises-api.module.js';
import { ExerciseTrainerAccessController } from '../../../src/interfaces/athlete/exercises/controllers/exercise-trainer-access.controller.js';
import { AthleteExercisesApiModule } from '../../../src/interfaces/athlete/exercises/athlete-exercises-api.module.js';
import { TrainerAthleteRelationshipsModule } from '../../../src/core/trainer-athlete-relationships/trainer-athlete-relationships.module.js';
import {
  TrainerAthletesService,
  TrainerDashboardService,
  EXERCISE_ACCESS_READER,
  type ExerciseAccessReader,
  PROGRAM_RELATIONSHIP_READER,
  type ProgramRelationshipReader,
} from '../../../src/core/trainer-athlete-relationships/public-api.js';
import { TrainerAthletesRepository } from '../../../src/core/trainer-athlete-relationships/repositories/trainer-athletes.repository.js';
import { TrainerDashboardRepository } from '../../../src/core/trainer-athlete-relationships/repositories/trainer-dashboard.repository.js';
import { TrainerAthleteTerminationService } from '../../../src/core/trainer-athlete-relationships/services/trainer-athlete-termination.service.js';
import { TrainerAthleteExerciseCopyService } from '../../../src/core/trainer-athlete-relationships/services/trainer-athlete-exercise-copy.service.js';
import { TrainerAthletesController } from '../../../src/interfaces/shared/trainer-athlete-relationships/controllers/trainer-athletes.controller.js';
import { SharedTrainerAthleteRelationshipsApiModule } from '../../../src/interfaces/shared/trainer-athlete-relationships/shared-trainer-athlete-relationships-api.module.js';
import { TrainerDashboardController } from '../../../src/interfaces/trainer/trainer-athlete-relationships/controllers/trainer-dashboard.controller.js';
import { TrainerApiModule } from '../../../src/interfaces/trainer/trainer-api.module.js';
import { TrainerTrainerAthleteRelationshipsApiModule } from '../../../src/interfaces/trainer/trainer-athlete-relationships/trainer-trainer-athlete-relationships-api.module.js';
import { TrainerOnboardingModule } from '../../../src/core/trainer-onboarding/trainer-onboarding.module.js';
import {
  TrainerApplicationsService,
  TrainerReviewService,
} from '../../../src/core/trainer-onboarding/public-api.js';
import { TrainerApplicationsRepository } from '../../../src/core/trainer-onboarding/repositories/trainer-applications.repository.js';
import { TrainerReviewRepository } from '../../../src/core/trainer-onboarding/repositories/trainer-review.repository.js';
import { TrainerApplicationsController } from '../../../src/interfaces/shared/trainer-onboarding/controllers/trainer-applications.controller.js';
import { SharedTrainerOnboardingApiModule } from '../../../src/interfaces/shared/trainer-onboarding/shared-trainer-onboarding-api.module.js';
import { TrainerReviewController } from '../../../src/interfaces/admin/trainer-onboarding/controllers/trainer-review.controller.js';
import { AdminTrainerOnboardingApiModule } from '../../../src/interfaces/admin/trainer-onboarding/admin-trainer-onboarding-api.module.js';
import { AdminOriginGuard } from '../../../src/common/auth/admin-origin.guard.js';
import { AdminSessionPurposeGuard } from '../../../src/common/auth/admin-session-purpose.guard.js';
import { AthleteTrainingProgramAssignmentsController } from '../../../src/interfaces/athlete/training-programs/controllers/athlete-training-program-assignments.controller.js';
import { AthleteTrainingProgramsApiModule } from '../../../src/interfaces/athlete/training-programs/athlete-training-programs-api.module.js';
import { SharedTrainingProgramAssignmentsController } from '../../../src/interfaces/shared/training-programs/controllers/shared-training-program-assignments.controller.js';
import { SharedTrainingProgramsApiModule } from '../../../src/interfaces/shared/training-programs/shared-training-programs-api.module.js';
import { TrainerTrainingProgramAssignmentsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-assignments.controller.js';
import { TrainingProgramSetsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-sets.controller.js';
import { TrainingProgramExercisesController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-exercises.controller.js';
import { TrainingProgramWorkoutsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-workouts.controller.js';
import { TrainingProgramVersionsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-program-versions.controller.js';
import { TrainingProgramsController } from '../../../src/interfaces/trainer/training-programs/controllers/training-programs.controller.js';
import { TrainerTrainingProgramsApiModule } from '../../../src/interfaces/trainer/training-programs/trainer-training-programs-api.module.js';
import { TrainingProgramsModule } from '../../../src/core/training-programs/training-programs.module.js';
import { TrainingProgramsService } from '../../../src/core/training-programs/public-api.js';
import { AccountsModule } from '../../../src/core/accounts/accounts.module.js';
import { AccountDeletionRequestsModule } from '../../../src/core/account-deletion-requests/account-deletion-requests.module.js';
import { AccountDeletionRequestsService } from '../../../src/core/account-deletion-requests/public-api.js';
import { AccountDeletionRequestsRepository } from '../../../src/core/account-deletion-requests/repositories/account-deletion-requests.repository.js';
import { AccountDeletionRequestsController } from '../../../src/interfaces/shared/account-deletion-requests/controllers/account-deletion-requests.controller.js';
import { SharedAccountDeletionRequestsApiModule } from '../../../src/interfaces/shared/account-deletion-requests/shared-account-deletion-requests-api.module.js';
import { UsersAuthFacade } from '../../../src/core/accounts/services/users-auth.facade.js';
import { UsersService } from '../../../src/core/accounts/services/users.service.js';
import { WorkoutAnalyticsModule } from '../../../src/core/workout-analytics/workout-analytics.module.js';
import { WorkoutAnalyticsService } from '../../../src/core/workout-analytics/public-api.js';
import { WorkoutAnalyticsRepository } from '../../../src/core/workout-analytics/repositories/workout-analytics.repository.js';
import { WorkoutAnalyticsController } from '../../../src/interfaces/athlete/workout-analytics/controllers/workout-analytics.controller.js';
import { AthleteWorkoutAnalyticsApiModule } from '../../../src/interfaces/athlete/workout-analytics/athlete-workout-analytics-api.module.js';
import { AthleteWorkoutsApiModule } from '../../../src/interfaces/athlete/workouts/athlete-workouts-api.module.js';
import { WorkoutsController } from '../../../src/interfaces/athlete/workouts/controllers/workouts.controller.js';
import { WorkoutsModule } from '../../../src/core/workouts/workouts.module.js';
import { WorkoutsService } from '../../../src/core/workouts/public-api.js';

// Test-only consumer proves future adapter modules can resolve the existing
// services without redeclaring providers or exposing repositories.
@Injectable()
class TrainerOnboardingBoundaryProbe {
  constructor(
    readonly applications: TrainerApplicationsService,
    readonly review: TrainerReviewService,
  ) {}
}

@Module({ imports: [TrainerOnboardingModule], providers: [TrainerOnboardingBoundaryProbe] })
class TrainerOnboardingBoundaryProbeModule {}

@Injectable()
class NotificationsBoundaryProbe {
  constructor(
    readonly settings: NotificationSettingsService,
    readonly inbox: NotificationInboxService,
  ) {}
}

@Module({ imports: [NotificationsModule], providers: [NotificationsBoundaryProbe] })
class NotificationsBoundaryProbeModule {}

@Injectable()
class AccountDeletionRequestsBoundaryProbe {
  constructor(readonly requests: AccountDeletionRequestsService) {}
}

@Module({
  imports: [AccountDeletionRequestsModule],
  providers: [AccountDeletionRequestsBoundaryProbe],
})
class AccountDeletionRequestsBoundaryProbeModule {}

@Injectable()
class BodyMeasurementsBoundaryProbe {
  constructor(
    readonly measurements: BodyMeasurementsService,
    readonly statistics: BodyMeasurementStatisticsService,
  ) {}
}

@Module({ imports: [BodyMeasurementsModule], providers: [BodyMeasurementsBoundaryProbe] })
class BodyMeasurementsBoundaryProbeModule {}

@Injectable()
class WorkoutAnalyticsBoundaryProbe {
  constructor(readonly analytics: WorkoutAnalyticsService) {}
}

@Module({ imports: [WorkoutAnalyticsModule], providers: [WorkoutAnalyticsBoundaryProbe] })
class WorkoutAnalyticsBoundaryProbeModule {}

@Injectable()
class TrainerAthletesBoundaryProbe {
  constructor(
    readonly relationships: TrainerAthletesService,
    readonly dashboard: TrainerDashboardService,
    @Inject(EXERCISE_ACCESS_READER) readonly reader: ExerciseAccessReader,
    @Inject(PROGRAM_RELATIONSHIP_READER) readonly programReader: ProgramRelationshipReader,
  ) {}
}

@Module({ imports: [TrainerAthleteRelationshipsModule], providers: [TrainerAthletesBoundaryProbe] })
class TrainerAthletesBoundaryProbeModule {}

@Injectable()
class ExercisesBoundaryProbe {
  constructor(
    readonly exercises: ExercisesService,
    readonly access: ExerciseTrainerAccessService,
    @Inject(WORKOUT_EXERCISE_READER) readonly reader: WorkoutExerciseReader,
    @Inject(TRAINING_PROGRAM_EXERCISE_READER) readonly programReader: TrainingProgramExerciseReader,
  ) {}
}

@Module({ imports: [ExercisesModule], providers: [ExercisesBoundaryProbe] })
class ExercisesBoundaryProbeModule {}

@Injectable()
class TrainingProgramsBoundaryProbe {
  constructor(readonly programs: TrainingProgramsService) {}
}

@Module({ imports: [TrainingProgramsModule], providers: [TrainingProgramsBoundaryProbe] })
class TrainingProgramsBoundaryProbeModule {}

describe('App (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        AppModule,
        TrainerOnboardingBoundaryProbeModule,
        NotificationsBoundaryProbeModule,
        AccountDeletionRequestsBoundaryProbeModule,
        BodyMeasurementsBoundaryProbeModule,
        WorkoutAnalyticsBoundaryProbeModule,
        TrainerAthletesBoundaryProbeModule,
        ExercisesBoundaryProbeModule,
        TrainingProgramsBoundaryProbeModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('should initialize the application', () => {
    expect(app).toBeDefined();
    expect(app.getHttpServer()).toBeDefined();
  });

  it('resolves the sole Training Programs application contract without duplicate ownership', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(TrainingProgramsModule);
    const probe = app
      .select(TrainingProgramsBoundaryProbeModule)
      .get(TrainingProgramsBoundaryProbe, { strict: true });
    expect(probe.programs).toBe(core.get(TrainingProgramsService, { strict: true }));
    expect(modules.filter((module) => module.metatype === TrainingProgramsModule)).toHaveLength(1);
    expect(modules.filter((module) => module.providers.has(TrainingProgramsService))).toHaveLength(
      1,
    );
    expect(
      modules.find((module) => module.metatype === TrainingProgramsModule)?.controllers.size,
    ).toBe(0);
    expect(
      modules
        .filter((module) => module.controllers.has(SharedTrainingProgramAssignmentsController))
        .map((module) => module.metatype),
    ).toEqual([SharedTrainingProgramsApiModule]);
    expect(
      app
        .select(SharedTrainingProgramsApiModule)
        .get(SharedTrainingProgramAssignmentsController, { strict: true }),
    ).toBeInstanceOf(SharedTrainingProgramAssignmentsController);
    expect(
      modules
        .filter((module) => module.controllers.has(AthleteTrainingProgramAssignmentsController))
        .map((module) => module.metatype),
    ).toEqual([AthleteTrainingProgramsApiModule]);
    expect(
      app
        .select(AthleteTrainingProgramsApiModule)
        .get(AthleteTrainingProgramAssignmentsController, { strict: true }),
    ).toBeInstanceOf(AthleteTrainingProgramAssignmentsController);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainerTrainingProgramAssignmentsController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
    expect(
      app
        .select(TrainerTrainingProgramsApiModule)
        .get(TrainerTrainingProgramAssignmentsController, { strict: true }),
    ).toBeInstanceOf(TrainerTrainingProgramAssignmentsController);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainingProgramsController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainingProgramVersionsController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainingProgramWorkoutsController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainingProgramExercisesController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainingProgramSetsController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainingProgramsApiModule]);
  });

  it('registers Workouts once in Athlete API with a single business service', () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules
        .filter((module) => module.providers.has(WorkoutsService))
        .map((module) => module.metatype),
    ).toEqual([WorkoutsModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(WorkoutsController))
        .map((module) => module.metatype),
    ).toEqual([AthleteWorkoutsApiModule]);
    expect(modules.find((module) => module.metatype === WorkoutsModule)?.controllers.size).toBe(0);
    expect(
      app.select(AthleteWorkoutsApiModule).get(WorkoutsController, { strict: true }),
    ).toBeInstanceOf(WorkoutsController);
  });

  it('resolves real providers in feature module scopes', () => {
    // Select each declaring module, not the application-wide provider lookup.
    // This catches accidentally removed or moved Nest registrations.
    const scopes = [
      [AuthenticationModule, CredentialsService],
      [AccountsModule, UsersService],
      [AccountsModule, UsersAuthFacade],
      [AccountDeletionRequestsModule, AccountDeletionRequestsService],
      [ExercisesModule, ExercisesService],
      [WorkoutsModule, WorkoutsService],
      [WorkoutAnalyticsModule, WorkoutAnalyticsService],
      [BodyMeasurementsModule, BodyMeasurementsService],
      [TrainerAthleteRelationshipsModule, TrainerAthletesService],
      [TrainerOnboardingModule, TrainerApplicationsService],
      [TrainingProgramsModule, TrainingProgramsService],
    ] as const;

    for (const [owner, provider] of scopes) {
      expect(app.select(owner).get(provider, { strict: true })).toBeInstanceOf(provider);
    }
  });

  it('resolves both onboarding contracts from an importing module without duplicate providers or controllers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(TrainerOnboardingModule);
    const probe = app
      .select(TrainerOnboardingBoundaryProbeModule)
      .get(TrainerOnboardingBoundaryProbe, { strict: true });
    expect(modules.filter((module) => module.metatype === TrainerOnboardingModule)).toHaveLength(1);
    expect(probe.applications).toBe(core.get(TrainerApplicationsService, { strict: true }));
    expect(
      modules.find((module) => module.metatype === TrainerOnboardingModule)?.controllers.size,
    ).toBe(0);
    expect(
      app
        .select(SharedTrainerOnboardingApiModule)
        .get(TrainerApplicationsController, { strict: true }),
    ).toBeInstanceOf(TrainerApplicationsController);
    expect(
      modules.find((module) => module.metatype === SharedTrainerOnboardingApiModule)?.controllers
        .size,
    ).toBe(1);
    expect(
      modules.find((module) => module.metatype === AdminTrainerOnboardingApiModule)?.controllers
        .size,
    ).toBe(1);
    expect(probe.review).toBe(core.get(TrainerReviewService, { strict: true }));
    for (const provider of [
      TrainerApplicationsService,
      TrainerReviewService,
      TrainerApplicationsRepository,
      TrainerReviewRepository,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([TrainerOnboardingModule]);
    }
    for (const [controller, owner] of [
      [TrainerApplicationsController, SharedTrainerOnboardingApiModule],
      [TrainerReviewController, AdminTrainerOnboardingApiModule],
    ] as const) {
      expect(
        modules
          .filter((module) => module.controllers.has(controller))
          .map((module) => module.metatype),
      ).toEqual([owner]);
    }
  });

  it('resolves moved review controller and guards from the Admin leaf without redundant core registration', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = modules.find((module) => module.metatype === TrainerOnboardingModule);
    const admin = modules.find((module) => module.metatype === AdminTrainerOnboardingApiModule);
    expect(
      app.select(AdminTrainerOnboardingApiModule).get(TrainerReviewController, { strict: true }),
    ).toBeInstanceOf(TrainerReviewController);
    for (const guard of [AdminOriginGuard, AdminSessionPurposeGuard]) {
      expect(core?.providers.has(guard)).toBe(false);
      expect(core?.injectables.has(guard)).toBe(false);
      expect(admin?.injectables.has(guard)).toBe(true);
    }
    expect(
      modules
        .filter((module) => module.providers.has(AdminAuditLogger))
        .map((module) => module.metatype),
    ).toEqual([AdminAuditModule]);
  });

  it('resolves notification settings and inbox from an importing module without duplicating providers or routes', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(NotificationsModule);
    const probe = app
      .select(NotificationsBoundaryProbeModule)
      .get(NotificationsBoundaryProbe, { strict: true });
    expect(modules.filter((module) => module.metatype === NotificationsModule)).toHaveLength(1);
    expect(probe.settings).toBe(core.get(NotificationSettingsService, { strict: true }));
    expect(probe.inbox).toBe(core.get(NotificationInboxService, { strict: true }));
    expect(
      modules.find((module) => module.metatype === NotificationsModule)?.controllers.size,
    ).toBe(0);
    expect(
      modules.filter((module) => module.metatype === SharedNotificationsApiModule),
    ).toHaveLength(1);
    const admin = modules.find((module) => module.metatype === AdminNotificationsApiModule);
    expect([...admin!.controllers.keys()]).toEqual([AdminNotificationInboxController]);
    expect(
      app
        .select(AdminNotificationsApiModule)
        .get(AdminNotificationInboxController, { strict: true }),
    ).toBeInstanceOf(AdminNotificationInboxController);
    expect(
      modules
        .filter((module) => module.controllers.has(AdminNotificationInboxController))
        .map((module) => module.metatype),
    ).toEqual([AdminNotificationsApiModule]);
    const shared = modules.find((module) => module.metatype === SharedNotificationsApiModule);
    expect([...shared!.controllers.keys()]).toEqual([
      NotificationSettingsController,
      NotificationInboxController,
    ]);
    for (const controller of [NotificationSettingsController, NotificationInboxController]) {
      expect(
        app.select(SharedNotificationsApiModule).get(controller, { strict: true }),
      ).toBeInstanceOf(controller);
      expect(
        modules
          .filter((module) => module.controllers.has(controller))
          .map((module) => module.metatype),
      ).toEqual([SharedNotificationsApiModule]);
    }
    for (const provider of [
      NotificationSettingsService,
      NotificationSettingsRepository,
      NotificationInboxService,
      NotificationInboxRepository,
      AdminNotificationInboxService,
      AdminNotificationInboxRepository,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([NotificationsModule]);
    }
    for (const provider of [
      OutboxDispatchRepository,
      OutboxDispatchService,
      NotificationDeliveryRepository,
      NotificationRetentionRepository,
      NotificationRetentionService,
      NotificationEmailSender,
      NotificationEmailDispatchService,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([NotificationWorkerModule]);
      expect(app.select(NotificationWorkerModule).get(provider, { strict: true })).toBe(
        app.get(provider),
      );
    }
  });

  it('resolves account deletion intake from an importing module with unique service, repository, quota and controller ownership', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(AccountDeletionRequestsModule);
    const probe = app
      .select(AccountDeletionRequestsBoundaryProbeModule)
      .get(AccountDeletionRequestsBoundaryProbe, { strict: true });
    expect(
      modules.filter((module) => module.metatype === AccountDeletionRequestsModule),
    ).toHaveLength(1);
    expect(probe.requests).toBe(core.get(AccountDeletionRequestsService, { strict: true }));
    expect(
      modules.find((module) => module.metatype === AccountDeletionRequestsModule)?.controllers.size,
    ).toBe(0);
    expect(
      modules.filter((module) => module.metatype === SharedAccountDeletionRequestsApiModule),
    ).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === SharedAccountDeletionRequestsApiModule)
        ?.controllers.size,
    ).toBe(1);
    expect(
      app
        .select(SharedAccountDeletionRequestsApiModule)
        .get(AccountDeletionRequestsController, { strict: true }),
    ).toBeInstanceOf(AccountDeletionRequestsController);
    for (const provider of [AccountDeletionRequestsService, AccountDeletionRequestsRepository]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AccountDeletionRequestsModule]);
    }
    expect(
      modules
        .filter((module) => module.providers.has(DistributedThrottlerStorage))
        .map((module) => module.metatype),
    ).toEqual([RateLimitStorageModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(AccountDeletionRequestsController))
        .map((module) => module.metatype),
    ).toEqual([SharedAccountDeletionRequestsApiModule]);
  });

  it('resolves both measurement contracts from an importing module without duplicating providers or controllers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(BodyMeasurementsModule);
    const probe = app
      .select(BodyMeasurementsBoundaryProbeModule)
      .get(BodyMeasurementsBoundaryProbe, { strict: true });
    expect(modules.filter((module) => module.metatype === BodyMeasurementsModule)).toHaveLength(1);
    expect(probe.measurements).toBe(core.get(BodyMeasurementsService, { strict: true }));
    expect(probe.statistics).toBe(core.get(BodyMeasurementStatisticsService, { strict: true }));
    expect(
      modules.find((module) => module.metatype === BodyMeasurementsModule)?.controllers.size,
    ).toBe(0);
    expect(modules.filter((module) => module.metatype === AthleteApiModule)).toHaveLength(1);
    expect(
      modules.filter((module) => module.metatype === AthleteBodyMeasurementsApiModule),
    ).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === AthleteBodyMeasurementsApiModule)?.controllers
        .size,
    ).toBe(1);
    expect(
      app
        .select(AthleteBodyMeasurementsApiModule)
        .get(BodyMeasurementsController, { strict: true }),
    ).toBeInstanceOf(BodyMeasurementsController);
    for (const provider of [
      BodyMeasurementsService,
      BodyMeasurementStatisticsService,
      BodyMeasurementsRepository,
      BodyMeasurementStatisticsRepository,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([BodyMeasurementsModule]);
    }
    expect(
      modules
        .filter((module) => module.controllers.has(BodyMeasurementsController))
        .map((module) => module.metatype),
    ).toEqual([AthleteBodyMeasurementsApiModule]);
  });

  it('resolves the analytics contract from an importing module without duplicate providers or controllers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(WorkoutAnalyticsModule);
    const probe = app
      .select(WorkoutAnalyticsBoundaryProbeModule)
      .get(WorkoutAnalyticsBoundaryProbe, { strict: true });
    expect(modules.filter((module) => module.metatype === WorkoutAnalyticsModule)).toHaveLength(1);
    expect(probe.analytics).toBe(core.get(WorkoutAnalyticsService, { strict: true }));
    expect(
      modules.find((module) => module.metatype === WorkoutAnalyticsModule)?.controllers.size,
    ).toBe(0);
    expect(modules.filter((module) => module.metatype === AthleteApiModule)).toHaveLength(1);
    expect(
      modules.filter((module) => module.metatype === AthleteWorkoutAnalyticsApiModule),
    ).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === AthleteWorkoutAnalyticsApiModule)?.controllers
        .size,
    ).toBe(1);
    expect(
      app
        .select(AthleteWorkoutAnalyticsApiModule)
        .get(WorkoutAnalyticsController, { strict: true }),
    ).toBeInstanceOf(WorkoutAnalyticsController);
    for (const provider of [WorkoutAnalyticsService, WorkoutAnalyticsRepository]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([WorkoutAnalyticsModule]);
    }
    expect(
      modules
        .filter((module) => module.providers.has(UsersService))
        .map((module) => module.metatype),
    ).toEqual([AccountsModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(WorkoutAnalyticsController))
        .map((module) => module.metatype),
    ).toEqual([AthleteWorkoutAnalyticsApiModule]);
  });

  it('resolves both relationship and dashboard contracts without duplicating transactional providers or controllers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(TrainerAthleteRelationshipsModule);
    const probe = app
      .select(TrainerAthletesBoundaryProbeModule)
      .get(TrainerAthletesBoundaryProbe, { strict: true });
    expect(
      modules.filter((module) => module.metatype === TrainerAthleteRelationshipsModule),
    ).toHaveLength(1);
    expect(probe.relationships).toBe(core.get(TrainerAthletesService, { strict: true }));
    expect(probe.reader).toBe(probe.relationships);
    expect(core.get(EXERCISE_ACCESS_READER, { strict: true })).toBe(probe.relationships);
    expect(probe.programReader).toBe(probe.relationships);
    expect(core.get(PROGRAM_RELATIONSHIP_READER, { strict: true })).toBe(probe.relationships);
    expect(probe.dashboard).toBe(core.get(TrainerDashboardService, { strict: true }));
    for (const provider of [
      TrainerAthletesService,
      TrainerDashboardService,
      TrainerAthletesRepository,
      TrainerDashboardRepository,
      TrainerAthleteTerminationService,
      TrainerAthleteExerciseCopyService,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([TrainerAthleteRelationshipsModule]);
    }
    expect(
      modules
        .filter((module) => module.providers.has(UsersService))
        .map((module) => module.metatype),
    ).toEqual([AccountsModule]);
    expect(
      modules.filter((module) => module.metatype === SharedTrainerAthleteRelationshipsApiModule),
    ).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === SharedTrainerAthleteRelationshipsApiModule)
        ?.controllers.size,
    ).toBe(1);
    expect(
      modules.find((module) => module.metatype === TrainerAthleteRelationshipsModule)?.controllers
        .size,
    ).toBe(0);
    expect(modules.filter((module) => module.metatype === TrainerApiModule)).toHaveLength(1);
    expect(
      modules.filter((module) => module.metatype === TrainerTrainerAthleteRelationshipsApiModule),
    ).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === TrainerTrainerAthleteRelationshipsApiModule)
        ?.controllers.size,
    ).toBe(1);
    expect(
      app
        .select(SharedTrainerAthleteRelationshipsApiModule)
        .get(TrainerAthletesController, { strict: true }),
    ).toBeInstanceOf(TrainerAthletesController);
    expect(
      app
        .select(TrainerTrainerAthleteRelationshipsApiModule)
        .get(TrainerDashboardController, { strict: true }),
    ).toBeInstanceOf(TrainerDashboardController);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainerAthletesController))
        .map((module) => module.metatype),
    ).toEqual([SharedTrainerAthleteRelationshipsApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(TrainerDashboardController))
        .map((module) => module.metatype),
    ).toEqual([TrainerTrainerAthleteRelationshipsApiModule]);
  });

  it('resolves both exercise contracts without duplicating repositories or relationship providers', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(ExercisesModule);
    const probe = app
      .select(ExercisesBoundaryProbeModule)
      .get(ExercisesBoundaryProbe, { strict: true });
    expect(modules.filter((module) => module.metatype === ExercisesModule)).toHaveLength(1);
    expect(probe.exercises).toBe(core.get(ExercisesService, { strict: true }));
    expect(probe.reader).toBe(probe.exercises);
    expect(core.get(WORKOUT_EXERCISE_READER, { strict: true })).toBe(probe.exercises);
    expect(probe.programReader).toBe(probe.exercises);
    expect(core.get(TRAINING_PROGRAM_EXERCISE_READER, { strict: true })).toBe(probe.exercises);
    expect(probe.access).toBe(core.get(ExerciseTrainerAccessService, { strict: true }));
    for (const provider of [
      ExercisesService,
      ExerciseTrainerAccessService,
      ExercisesRepository,
      ExerciseTrainerAccessRepository,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([ExercisesModule]);
    }
    expect(
      modules
        .filter((module) => module.providers.has(TrainerAthletesService))
        .map((module) => module.metatype),
    ).toEqual([TrainerAthleteRelationshipsModule]);
    expect(
      modules
        .filter((module) => module.providers.has(UsersService))
        .map((module) => module.metatype),
    ).toEqual([AccountsModule]);
    expect(modules.filter((module) => module.metatype === AthleteExercisesApiModule)).toHaveLength(
      1,
    );
    expect(
      modules
        .filter((module) => module.controllers.has(ExercisesController))
        .map((module) => module.metatype),
    ).toEqual([SharedExercisesApiModule]);
    expect(modules.filter((module) => module.metatype === SharedExercisesApiModule)).toHaveLength(
      1,
    );
    expect(
      app.select(SharedExercisesApiModule).get(ExercisesController, { strict: true }),
    ).toBeInstanceOf(ExercisesController);
    expect(modules.find((module) => module.metatype === ExercisesModule)?.controllers.size).toBe(0);
    expect(
      modules
        .filter((module) => module.controllers.has(ExerciseTrainerAccessController))
        .map((module) => module.metatype),
    ).toEqual([AthleteExercisesApiModule]);
    expect(modules.filter((module) => module.metatype === PublicExercisesApiModule)).toHaveLength(
      1,
    );
    expect(
      modules
        .filter((module) => module.controllers.has(PublicExercisesController))
        .map((module) => module.metatype),
    ).toEqual([PublicExercisesApiModule]);
    expect(
      app.select(PublicExercisesApiModule).get(PublicExercisesController, { strict: true }),
    ).toBeInstanceOf(PublicExercisesController);
    const adapter = app.select(AthleteExercisesApiModule);
    expect(adapter.get(ExerciseTrainerAccessController, { strict: true })).toBeInstanceOf(
      ExerciseTrainerAccessController,
    );
  });

  it('resolves the same Prisma singleton from the declaring module and app context', () => {
    const scoped = app.select(PrismaModule).get(PrismaService, { strict: true });
    // Prisma 7 returns a client proxy: instanceof PrismaService is not reliable.
    expect(Object.is(scoped, app.get(PrismaService))).toBe(true);
    expect(typeof scoped.$transaction).toBe('function');
  });

  it.each([
    [
      'RateLimitStorageModule / DistributedThrottlerStorage',
      RateLimitStorageModule,
      DistributedThrottlerStorage,
    ],
    ['AdminAuditModule / AdminAuditLogger', AdminAuditModule, AdminAuditLogger],
  ] as const)('resolves %s from its declaring infrastructure module', (_name, owner, provider) => {
    const instance = app.select(owner).get(provider, { strict: true });
    expect(instance instanceof provider).toBe(true);
  });

  it('resolves global ConfigService without reading secrets', () => {
    expect(app.get(ConfigService) instanceof ConfigService).toBe(true);
  });
});
