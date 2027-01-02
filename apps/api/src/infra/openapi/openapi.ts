import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * Nest 12's Swagger scanner reads the existing Standard Schema/Zod
 * metadata from @Body({schema}) and @Query({schema}) directly.
 */
export function createOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('OVRANTO API')
    .setDescription(
      'Gym training, trainer–athlete relationships, workout logging and progress measurements.',
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'accessToken')
    .addCookieAuth(
      '__Host-sid',
      {
        type: 'apiKey',
        in: 'cookie',
        name: '__Host-sid',
      },
      'sessionCookie',
    )
    .addCookieAuth(
      '__Host-admin-sid',
      { type: 'apiKey', in: 'cookie', name: '__Host-admin-sid' },
      'adminSessionCookie',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (controller, method) => `${controller}_${method}`,
    standardSchemaConverter: (schema, { schemaType }) => {
      if (!schema || typeof schema !== 'object' || !('_zod' in schema)) {
        return undefined;
      }

      const jsonSchema = z.toJSONSchema(schema as z.ZodType, {
        target: 'openapi-3.0',
        io: schemaType,
        // Some existing Zod inputs contain Date values that serialize as
        // ISO strings over HTTP. Reject other unrepresentable types instead
        // of silently documenting an unvalidated object.
        unrepresentable: ({ zodSchema }) =>
          zodSchema._zod.def.type === 'date' ? { type: 'string', format: 'date-time' } : 'throw',
      });
      return { schema: jsonSchema };
    },
  });

  // The stable operation decorator supplies one explicit ID for the shared
  // handler. Keep that ID on the legacy path and distinguish the v1 entry.
  for (const [path, legacyId, method = 'get'] of [
    ['/template-shares/{id}/content', 'TemplateSharesController_content'],
    ['/template-shares', 'TemplateSharesController_list'],
    ['/template-shares', 'TemplateSharesController_grant', 'post'],
    ['/template-shares/{id}', 'TemplateSharesController_revoke', 'delete'],
    ['/workout-templates', 'WorkoutTemplatesController_list'],
    ['/workout-templates', 'WorkoutTemplatesController_create', 'post'],
    ['/workout-templates/reorder', 'WorkoutTemplatesController_reorder', 'patch'],
    ['/workout-templates/{id}', 'WorkoutTemplatesController_findOne'],
    ['/workout-templates/{id}', 'WorkoutTemplatesController_update', 'patch'],
    ['/workout-templates/{id}/move', 'WorkoutTemplatesController_move', 'patch'],
    ['/workout-templates/{id}/clone', 'WorkoutTemplatesController_clone', 'post'],
    ['/workout-templates/{id}', 'WorkoutTemplatesController_archive', 'delete'],
    ['/template-folders', 'TemplateFoldersController_list'],
    ['/template-folders', 'TemplateFoldersController_create', 'post'],
    ['/template-folders/reorder', 'TemplateFoldersController_reorder', 'patch'],
    ['/template-folders/{id}', 'TemplateFoldersController_findOne'],
    ['/template-folders/{id}', 'TemplateFoldersController_update', 'patch'],
    ['/template-folders/{id}', 'TemplateFoldersController_archive', 'delete'],
    ['/admin/exercises', 'AdminExercisesController_create', 'post'],
    ['/admin/exercises/{id}', 'AdminExercisesController_update', 'patch'],
    ['/admin/exercises/{id}', 'AdminExercisesController_archive', 'delete'],
    ['/exercises', 'ExercisesController_findMany'],
    ['/exercises', 'ExercisesController_create', 'post'],
    ['/exercises/{id}', 'ExercisesController_findOne'],
    ['/exercises/{id}', 'ExercisesController_update', 'patch'],
    ['/exercises/{id}', 'ExercisesController_archive', 'delete'],
    ['/exercises/muscle-groups', 'ExercisesController_listMuscleGroups'],
    ['/exercises/equipment', 'ExercisesController_listEquipment'],
    ['/exercises/{id}/trainer-access', 'ExerciseTrainerAccessController_list'],
    ['/exercises/{id}/trainer-access', 'ExerciseTrainerAccessController_grant', 'post'],
    [
      '/exercises/{id}/trainer-access/{trainerId}',
      'ExerciseTrainerAccessController_revoke',
      'delete',
    ],
    ['/avatars/{key}', 'AvatarPublicController_get'],
    ['/body-measurements', 'BodyMeasurementsController_findMany'],
    ['/body-measurements', 'BodyMeasurementsController_create', 'post'],
    ['/training-programs', 'TrainingProgramsController_findMany'],
    ['/training-programs/{programId}', 'TrainingProgramsController_findOne'],
    ['/training-programs/{programId}/versions', 'TrainingProgramVersionsController_findVersions'],
    [
      '/training-programs/{programId}/published-versions',
      'TrainingProgramVersionsController_findPublishedVersions',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}',
      'TrainingProgramVersionsController_findVersion',
    ],
    ['/training-programs/assignments', 'TrainingProgramAssignmentsController_findManyAssignments'],
    [
      '/training-programs/assignments/{assignmentId}',
      'TrainingProgramAssignmentsController_findOneAssignment',
    ],
    ['/training-programs', 'TrainingProgramsController_create', 'post'],
    ['/training-programs/{programId}', 'TrainingProgramsController_archive', 'delete'],
    [
      '/training-programs/{programId}/versions/drafts',
      'TrainingProgramVersionsController_createNextDraft',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}',
      'TrainingProgramVersionsController_updateDraftVersion',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/draft-content',
      'TrainingProgramVersionsController_findDraftContent',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/draft-content',
      'TrainingProgramVersionsController_saveDraftContent',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/publish-reviewed',
      'TrainingProgramVersionsController_publishReviewedVersion',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/publish',
      'TrainingProgramVersionsController_publishVersion',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts',
      'TrainingProgramWorkoutsController_createWorkout',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/duplicate',
      'TrainingProgramWorkoutsController_duplicateWorkout',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}',
      'TrainingProgramWorkoutsController_updateWorkout',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}',
      'TrainingProgramWorkoutsController_deleteWorkout',
      'delete',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises',
      'TrainingProgramExercisesController_addExercise',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/reorder',
      'TrainingProgramExercisesController_reorderExercises',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}',
      'TrainingProgramExercisesController_updateExercise',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}',
      'TrainingProgramExercisesController_removeExercise',
      'delete',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets',
      'TrainingProgramSetsController_addSet',
      'post',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/reorder',
      'TrainingProgramSetsController_reorderSets',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/{setId}',
      'TrainingProgramSetsController_updateSet',
      'patch',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/{setId}',
      'TrainingProgramSetsController_removeSet',
      'delete',
    ],
    [
      '/training-programs/{programId}/versions/{versionId}/assignments',
      'TrainingProgramAssignmentsController_assignVersionToAthlete',
      'post',
    ],
    [
      '/training-programs/assignments/{assignmentId}/cancel',
      'TrainingProgramAssignmentsController_cancelAssignment',
      'post',
    ],
    [
      '/training-programs/assignments/{assignmentId}/complete',
      'TrainingProgramAssignmentsController_completeAssignment',
      'post',
    ],
    ['/workouts', 'WorkoutsController_findMany'],
    ['/workouts', 'WorkoutsController_create', 'post'],
    ['/workouts/from-program', 'WorkoutsController_createFromProgram', 'post'],
    ['/workouts/from-shared-template', 'WorkoutsController_createFromSharedTemplate', 'post'],
    ['/workouts/from-template', 'WorkoutsController_createFromTemplate', 'post'],
    ['/users/me', 'UsersController_me'],
    ['/users/me', 'UsersController_updateMe', 'patch'],
    ['/users/me/avatar', 'UsersController_uploadAvatar', 'post'],
    ['/users/me/avatar', 'UsersController_deleteAvatar', 'delete'],
    ['/users/me/capabilities', 'UsersController_myCapabilities'],
    ['/users/me/preferences', 'UsersController_updatePreferences', 'patch'],
    ['/users/me/preferences/workouts', 'UsersController_myWorkoutPreferences'],
    ['/users/me/preferences/workouts', 'UsersController_updateWorkoutPreferences', 'patch'],
    [
      '/users/me/preferences/workouts/initialize',
      'UsersController_initializeWorkoutPreferences',
      'post',
    ],
    ['/auth/admin-login', 'AuthController_adminSignIn', 'post'],
    ['/auth/admin-session', 'SessionsController_adminSession'],
    ['/auth/admin-sessions/revoke-all', 'SessionsController_revokeAdminSessions', 'post'],
    ['/auth/admin-sign-out', 'SessionsController_adminSignOut', 'post'],
    ['/auth/email/verification', 'EmailVerificationController_resend', 'post'],
    ['/auth/email/verify', 'EmailVerificationController_verifyEmail', 'post'],
    ['/auth/login', 'AuthController_signIn', 'post'],
    ['/auth/password-reset/forgot', 'PasswordResetController_forgot', 'post'],
    ['/auth/password-reset/reset', 'PasswordResetController_reset', 'post'],
    ['/auth/register', 'AuthController_signUp', 'post'],
    ['/auth/sessions', 'SessionsController_list'],
    ['/auth/sessions/{id}', 'SessionsController_revoke', 'delete'],
    ['/auth/sign-out', 'SessionsController_signOut', 'post'],
    ['/auth/sign-out-everywhere', 'SessionsController_signOutEverywhere', 'post'],
    ['/auth/token', 'TokensController_issue', 'post'],
    ['/auth/token/refresh', 'TokensController_refresh', 'post'],
    ['/auth/token/revoke', 'TokensController_revoke', 'post'],
    ['/users/me/notification-settings', 'NotificationSettingsController_get'],
    ['/users/me/notification-settings', 'NotificationSettingsController_patch', 'patch'],
    ['/admin/users', 'AdminUsersController_list'],
    ['/admin/dashboard/metrics', 'AdminDashboardMetricsController_read'],
    ['/admin/users/{userId}', 'AdminUsersController_detail'],
    ['/admin/trainer-applications', 'TrainerReviewController_findPending'],
    ['/admin/trainer-applications/{id}/approve', 'TrainerReviewController_approve', 'post'],
    ['/admin/trainer-applications/{id}/reject', 'TrainerReviewController_reject', 'post'],
    ['/admin/trainer-applications/{id}/revoke', 'TrainerReviewController_revoke', 'post'],
    ['/trainer-applications', 'TrainerApplicationsController_submit', 'post'],
    ['/trainer-applications/me', 'TrainerApplicationsController_findMine'],
    ['/trainer-applications/me', 'TrainerApplicationsController_updateMine', 'patch'],
    ['/users/me/account-deletion-request', 'AccountDeletionRequestsController_findOwn'],
    ['/users/me/account-deletion-request', 'AccountDeletionRequestsController_submit', 'post'],
    ['/trainer-athletes', 'TrainerAthletesController_findMany'],
    ['/trainer-athletes', 'TrainerAthletesController_create', 'post'],
    ['/trainer-athletes/{id}', 'TrainerAthletesController_findOne'],
    ['/trainer-athletes/{id}/accept', 'TrainerAthletesController_accept', 'post'],
    ['/trainer-athletes/{id}/decline', 'TrainerAthletesController_decline', 'post'],
    ['/trainer-athletes/{id}/cancel', 'TrainerAthletesController_cancel', 'post'],
    ['/trainer-athletes/{id}/terminate', 'TrainerAthletesController_terminate', 'post'],
    ['/trainer-dashboard/overview', 'TrainerDashboardController_overview'],
    [
      '/trainer-dashboard/clients/{relationId}/progress',
      'TrainerDashboardController_clientProgress',
    ],
    ['/notifications', 'NotificationInboxController_list'],
    ['/notifications/unread-count', 'NotificationInboxController_unreadCount'],
    ['/notifications/{id}', 'NotificationInboxController_detail'],
    ['/notifications/{id}/read', 'NotificationInboxController_markRead', 'patch'],
    ['/notifications/read-all', 'NotificationInboxController_markAllRead', 'post'],
    ['/admin/notifications', 'AdminNotificationInboxController_list'],
    ['/admin/notifications/unread-count', 'AdminNotificationInboxController_unreadCount'],
    ['/admin/notifications/{id}', 'AdminNotificationInboxController_detail'],
    ['/admin/notifications/{id}/read', 'AdminNotificationInboxController_markRead', 'patch'],
    ['/admin/notifications/read-all', 'AdminNotificationInboxController_markAllRead', 'post'],
    ['/workouts/{id}', 'WorkoutsController_findOne'],
    ['/workouts/{id}', 'WorkoutsController_update', 'patch'],
    ['/workouts/{id}/start', 'WorkoutsController_start', 'post'],
    ['/workouts/{id}/sets/{setId}', 'WorkoutsController_updateSet', 'patch'],
    ['/workouts/{id}/complete', 'WorkoutsController_complete', 'post'],
    ['/workouts/{id}/cancel', 'WorkoutsController_cancel', 'post'],
    ['/workouts/{id}/export', 'WorkoutsController_exportCompleted'],
    ['/body-measurements/statistics', 'BodyMeasurementsController_statistics'],
    ['/body-measurements/{id}', 'BodyMeasurementsController_findOne'],
    ['/body-measurements/{id}', 'BodyMeasurementsController_update', 'patch'],
    ['/body-measurements/{id}', 'BodyMeasurementsController_remove', 'delete'],
    ['/workout-analytics/summary', 'WorkoutAnalyticsController_summary'],
    ['/workout-analytics/personal-records', 'WorkoutAnalyticsController_personalRecords'],
    [
      '/workout-analytics/exercises/{exerciseId}/previous-sets',
      'WorkoutAnalyticsController_previousSets',
    ],
    ['/workout-analytics/exercises/{exerciseId}', 'WorkoutAnalyticsController_exercise'],
  ] as const) {
    const operation = document.paths[`/v1${path}`]?.[method];
    if (operation) operation.operationId = `${legacyId}_v1`;
  }

  return document;
}

export function enableOpenApi(app: INestApplication): void {
  const doc = () => createOpenApiDocument(app);
  SwaggerModule.setup('api/docs', app, doc, {
    jsonDocumentUrl: '/api/openapi.json',
    raw: ['json'],
    ui: true,
    customSiteTitle: 'OVRANTO API | OpenAPI',
  });
}
