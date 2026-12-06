import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const schema = (name) => read('apps/api/prisma/schemas/' + name + '.prisma');
const openapi = JSON.parse(read('apps/api/openapi/openapi.json'));

// Retained physical identities; logical Prisma names may evolve independently.
// This is a bounded naming guard, not a replacement for migration diff or DB tests.
test('legacy relationship and durable deduplication identities remain mapped', () => {
  const relationship = schema('trainer-athletes');
  assert.match(relationship, /@@map\("TrainerAthleteStatus"\)/);
  assert.match(relationship, /@@map\("trainer_athletes"\)/);
  assert.match(
    relationship,
    /@@unique\(\[trainerId, athleteId\], map: "trainer_athletes_open_pair_key", where: raw\(/,
  );
  const workouts = schema('workouts');
  assert.match(
    workouts,
    /idempotencyKey\s+String\?\s+@map\("idempotency_key"\)\s+@db.VarChar\(128\)/,
  );
  assert.match(
    workouts,
    /idempotencyFingerprint\s+String\?\s+@map\("idempotency_fingerprint"\)\s+@db.VarChar\(64\)/,
  );
  assert.match(workouts, /@@unique\(\[athleteId, idempotencyKey\]\)/);
  assert.match(workouts, /@@map\("workouts"\)/);
  const notifications = schema('notifications');
  assert.match(notifications, /eventKey\s+String\s+@unique\s+@map\("event_key"\)/);
  assert.match(notifications, /schemaVersion\s+Int\s+@map\("schema_version"\)/);
  assert.match(notifications, /@@unique\(\[eventId, recipientId, scope\]\)/);
  assert.match(notifications, /@@id\(\[userId, category, channel\]\)/);
  assert.match(
    notifications,
    /@@unique\(\[notificationId, channel, destinationKey\], map: "notification_deliveries_destination_key"\)/,
  );
  for (const table of [
    'outbox_events',
    'notification_settings',
    'notification_preferences',
    'notifications',
    'notification_deliveries',
  ]) {
    assert.ok(notifications.includes('@@map("' + table + '")'), table);
  }
});

test('existing notification enum values remain readable', () => {
  const notifications = schema('notifications');
  const retained = {
    OutboxEventStatus: ['PENDING', 'PROCESSING', 'PROCESSED', 'DEAD_LETTER'],
    NotificationCategory: ['TRAINER', 'PROGRAM', 'WORKOUT', 'ACCOUNT'],
    NotificationChannel: ['MOBILE_PUSH', 'LOCAL_REMINDER', 'EMAIL'],
    NotificationScope: ['USER', 'ADMIN'],
    NotificationDeliveryChannel: ['EMAIL', 'MOBILE_PUSH'],
    NotificationDeliveryStatus: [
      'PENDING',
      'CLAIMED',
      'SENDING',
      'SENT',
      'CANCELLED',
      'DEAD_LETTER',
      'UNKNOWN',
    ],
  };
  for (const [name, values] of Object.entries(retained)) {
    const block = notifications.match(new RegExp('enum ' + name + ' \\{([^}]+)\\}'))?.[1];
    assert.ok(block, name);
    for (const value of values) assert.match(block, new RegExp('^\\s*' + value + '\\s*$', 'm'));
  }
});

test('canonical product operations retain matching v1 routes and version-neutral health probes', () => {
  const operational = new Set(['/health/live', '/health/ready']);
  for (const path of operational) {
    assert.ok(openapi.paths[path]?.get, path);
    assert.equal(openapi.paths['/v1' + path], undefined, path);
  }

  for (const [path, operations] of Object.entries(openapi.paths)) {
    if (path.startsWith('/v1/') || operational.has(path)) continue;
    for (const [method, operation] of Object.entries(operations)) {
      assert.deepEqual(
        openapi.paths['/v1' + path]?.[method],
        { ...operation, operationId: operation.operationId + '_v1' },
        method + ' ' + path,
      );
    }
  }
});

test('external routes, operation IDs, authentication realms and retry headers stay compatible', () => {
  const schemes = openapi.components.securitySchemes;
  assert.deepEqual(schemes.accessToken, { scheme: 'bearer', bearerFormat: 'JWT', type: 'http' });
  assert.deepEqual(schemes.sessionCookie, { type: 'apiKey', in: 'cookie', name: '__Host-sid' });
  assert.deepEqual(schemes.adminSessionCookie, {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-admin-sid',
  });
  const retained = [
    ['/trainer-athletes', 'post', 'TrainerAthletesController_create', []],
    ['/trainer-athletes', 'get', 'TrainerAthletesController_findMany', []],
    ['/trainer-athletes/{id}/accept', 'post', 'TrainerAthletesController_accept', []],
    ['/workouts', 'post', 'WorkoutsController_create', ['Idempotency-Key']],
    ['/workouts/from-program', 'post', 'WorkoutsController_createFromProgram', ['Idempotency-Key']],
    [
      '/workouts/from-template',
      'post',
      'WorkoutsController_createFromTemplate',
      ['Idempotency-Key'],
    ],
    [
      '/notifications',
      'get',
      'NotificationInboxController_list',
      ['x-inbox-owner', 'x-inbox-audience'],
    ],
    ['/admin/notifications', 'get', 'AdminNotificationInboxController_list', ['x-inbox-owner']],
    [
      '/users/me/notification-settings',
      'get',
      'NotificationSettingsController_get',
      ['x-notification-owner'],
    ],
    [
      '/users/me/notification-settings',
      'patch',
      'NotificationSettingsController_patch',
      ['x-notification-owner'],
    ],
  ];
  for (const [path, method, operationId, headers] of retained) {
    const operation = openapi.paths[path]?.[method];
    assert.ok(operation, method + ' ' + path);
    assert.equal(operation.operationId, operationId);
    assert.deepEqual(
      operation.security,
      path.startsWith('/admin/')
        ? [{ adminSessionCookie: [] }]
        : [{ accessToken: [] }, { sessionCookie: [] }],
    );
    for (const name of headers) {
      const header = operation.parameters?.find((p) => p.in === 'header' && p.name === name);
      assert.ok(header, name);
      assert.equal(
        header.required,
        ['/workouts/from-template', '/workouts/from-shared-template'].includes(path) &&
          name === 'Idempotency-Key',
      );
    }
  }
});

test('API03 versioned read routes preserve their legacy contracts', () => {
  for (const [path, id] of [
    ['/exercises', 'ExercisesController_findMany'],
    ['/exercises/{id}', 'ExercisesController_findOne'],
    ['/exercises/muscle-groups', 'ExercisesController_listMuscleGroups'],
    ['/exercises/equipment', 'ExercisesController_listEquipment'],
    ['/body-measurements', 'BodyMeasurementsController_findMany'],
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
    ['/workouts', 'WorkoutsController_findMany'],
    ['/notifications', 'NotificationInboxController_list'],
    ['/notifications/unread-count', 'NotificationInboxController_unreadCount'],
    ['/notifications/{id}', 'NotificationInboxController_detail'],
    ['/admin/notifications', 'AdminNotificationInboxController_list'],
    ['/admin/notifications/unread-count', 'AdminNotificationInboxController_unreadCount'],
    ['/admin/notifications/{id}', 'AdminNotificationInboxController_detail'],
    ['/workouts/{id}', 'WorkoutsController_findOne'],
    ['/workouts/{id}/export', 'WorkoutsController_exportCompleted'],
    ['/body-measurements/statistics', 'BodyMeasurementsController_statistics'],
    ['/body-measurements/{id}', 'BodyMeasurementsController_findOne'],
    ['/workout-analytics/summary', 'WorkoutAnalyticsController_summary'],
    ['/workout-analytics/personal-records', 'WorkoutAnalyticsController_personalRecords'],
    [
      '/workout-analytics/exercises/{exerciseId}/previous-sets',
      'WorkoutAnalyticsController_previousSets',
    ],
    ['/workout-analytics/exercises/{exerciseId}', 'WorkoutAnalyticsController_exercise'],
  ]) {
    const legacy = openapi.paths[path]?.get;
    assert.ok(legacy);
    assert.equal(legacy.operationId, id);
    assert.deepEqual(openapi.paths[`/v1${path}`]?.get, {
      ...legacy,
      operationId: `${id}_v1`,
    });
  }
});

test('API03 versioned writes preserve their legacy contracts', () => {
  for (const [path, method, id] of [
    ['/auth/admin-login', 'post', 'AuthController_adminSignIn'],
    ['/auth/admin-sessions/revoke-all', 'post', 'SessionsController_revokeAdminSessions'],
    ['/auth/admin-sign-out', 'post', 'SessionsController_adminSignOut'],
    ['/auth/email/verification', 'post', 'EmailVerificationController_resend'],
    ['/auth/email/verify', 'post', 'EmailVerificationController_verifyEmail'],
    ['/auth/login', 'post', 'AuthController_signIn'],
    ['/auth/password-reset/forgot', 'post', 'PasswordResetController_forgot'],
    ['/auth/password-reset/reset', 'post', 'PasswordResetController_reset'],
    ['/auth/register', 'post', 'AuthController_signUp'],
    ['/auth/sessions/{id}', 'delete', 'SessionsController_revoke'],
    ['/auth/sign-out', 'post', 'SessionsController_signOut'],
    ['/auth/sign-out-everywhere', 'post', 'SessionsController_signOutEverywhere'],
    ['/auth/token', 'post', 'TokensController_issue'],
    ['/auth/token/refresh', 'post', 'TokensController_refresh'],
    ['/auth/token/revoke', 'post', 'TokensController_revoke'],
    ['/users/me', 'patch', 'UsersController_updateMe'],
    ['/users/me/avatar', 'post', 'UsersController_uploadAvatar'],
    ['/users/me/avatar', 'delete', 'UsersController_deleteAvatar'],
    ['/users/me/account-deletion-request', 'post', 'AccountDeletionRequestsController_submit'],
    ['/admin/trainer-applications/{id}/approve', 'post', 'TrainerReviewController_approve'],
    ['/admin/trainer-applications/{id}/reject', 'post', 'TrainerReviewController_reject'],
    ['/admin/trainer-applications/{id}/revoke', 'post', 'TrainerReviewController_revoke'],
    ['/trainer-applications', 'post', 'TrainerApplicationsController_submit'],
    ['/trainer-applications/me', 'patch', 'TrainerApplicationsController_updateMine'],
    ['/trainer-athletes', 'post', 'TrainerAthletesController_create'],
    ['/trainer-athletes/{id}/accept', 'post', 'TrainerAthletesController_accept'],
    ['/trainer-athletes/{id}/decline', 'post', 'TrainerAthletesController_decline'],
    ['/trainer-athletes/{id}/cancel', 'post', 'TrainerAthletesController_cancel'],
    ['/trainer-athletes/{id}/terminate', 'post', 'TrainerAthletesController_terminate'],
    ['/exercises', 'post', 'ExercisesController_create'],
    ['/exercises/{id}', 'patch', 'ExercisesController_update'],
    ['/exercises/{id}', 'delete', 'ExercisesController_archive'],
    ['/exercises/{id}/trainer-access', 'post', 'ExerciseTrainerAccessController_grant'],
    [
      '/exercises/{id}/trainer-access/{trainerId}',
      'delete',
      'ExerciseTrainerAccessController_revoke',
    ],
    ['/users/me/preferences', 'patch', 'UsersController_updatePreferences'],
    ['/users/me/preferences/workouts', 'patch', 'UsersController_updateWorkoutPreferences'],
    [
      '/users/me/preferences/workouts/initialize',
      'post',
      'UsersController_initializeWorkoutPreferences',
    ],
    ['/users/me/notification-settings', 'patch', 'NotificationSettingsController_patch'],
    ['/notifications/{id}/read', 'patch', 'NotificationInboxController_markRead'],
    ['/notifications/read-all', 'post', 'NotificationInboxController_markAllRead'],
    ['/admin/notifications/{id}/read', 'patch', 'AdminNotificationInboxController_markRead'],
    ['/admin/notifications/read-all', 'post', 'AdminNotificationInboxController_markAllRead'],
    ['/workouts', 'post', 'WorkoutsController_create'],
    ['/workouts/from-program', 'post', 'WorkoutsController_createFromProgram'],
    ['/workouts/from-template', 'post', 'WorkoutsController_createFromTemplate'],
    ['/workouts/from-shared-template', 'post', 'WorkoutsController_createFromSharedTemplate'],
    ['/workouts/{id}', 'patch', 'WorkoutsController_update'],
    ['/workouts/{id}/start', 'post', 'WorkoutsController_start'],
    ['/workouts/{id}/sets/{setId}', 'patch', 'WorkoutsController_updateSet'],
    ['/workouts/{id}/complete', 'post', 'WorkoutsController_complete'],
    ['/workouts/{id}/cancel', 'post', 'WorkoutsController_cancel'],
    ['/body-measurements', 'post', 'BodyMeasurementsController_create'],
    ['/body-measurements/{id}', 'patch', 'BodyMeasurementsController_update'],
    ['/body-measurements/{id}', 'delete', 'BodyMeasurementsController_remove'],
  ]) {
    const legacy = openapi.paths[path]?.[method];
    assert.ok(legacy);
    assert.equal(legacy.operationId, id);
    assert.deepEqual(openapi.paths[`/v1${path}`]?.[method], {
      ...legacy,
      operationId: `${id}_v1`,
    });
  }
});

test('all training program operations have matching v1 contracts', () => {
  let operations = 0;
  for (const [path, item] of Object.entries(openapi.paths)) {
    if (path !== '/training-programs' && !path.startsWith('/training-programs/')) continue;
    for (const [method, operation] of Object.entries(item)) {
      assert.deepEqual(
        openapi.paths['/v1' + path]?.[method],
        { ...operation, operationId: operation.operationId + '_v1' },
        method + ' ' + path,
      );
      operations++;
    }
  }
  assert.equal(operations, 30);
  for (const prefix of ['', '/v1']) {
    const reviewed =
      openapi.paths[prefix + '/training-programs/{programId}/versions/{versionId}/publish-reviewed']
        .post;
    const schema = reviewed.requestBody.content['application/json'].schema;
    assert.equal(reviewed.requestBody.required, true);
    assert.deepEqual(schema.required, ['expectedRevision']);
    assert.equal(schema.additionalProperties, false);
    assert.equal(schema.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
    assert.ok(reviewed.responses['200']);
  }
});

test('workout duplication exposes only the destination and a complete version response', () => {
  const path = '/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/duplicate';
  const operation = openapi.paths[path]?.post;
  assert.ok(operation);
  assert.equal(operation.operationId, 'TrainingProgramWorkoutsController_duplicateWorkout');
  const body = operation.requestBody.content['application/json'].schema;
  assert.deepEqual(body, {
    type: 'object',
    properties: {
      weekNumber: { type: 'integer', minimum: 1, maximum: 52 },
      dayNumber: { type: 'integer', minimum: 1, maximum: 7 },
    },
    required: ['weekNumber', 'dayNumber'],
    additionalProperties: false,
  });
  const version =
    openapi.paths['/training-programs/{programId}/versions/{versionId}'].get.responses['200']
      .content['application/json'].schema;
  assert.deepEqual(operation.responses['201'].content['application/json'].schema, version);
  assert.deepEqual(openapi.paths['/v1' + path]?.post, {
    ...operation,
    operationId: operation.operationId + '_v1',
  });
});

test('draft content save exposes a bounded revision-checked batch and canonical snapshot', () => {
  const path = '/training-programs/{programId}/versions/{versionId}/draft-content';
  const read = openapi.paths[path].get;
  const write = openapi.paths[path].patch;
  assert.equal(read.operationId, 'TrainingProgramVersionsController_findDraftContent');
  assert.equal(write.operationId, 'TrainingProgramVersionsController_saveDraftContent');
  const body = write.requestBody.content['application/json'].schema;
  assert.deepEqual(body.required, ['expectedRevision', 'changes']);
  assert.equal(body.additionalProperties, false);
  assert.equal(body.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
  assert.equal(body.properties.changes.minItems, 1);
  assert.equal(body.properties.changes.maxItems, 50);
  const variants = new Map(
    body.properties.changes.items.oneOf.map((schema) => [schema.properties.kind.enum[0], schema]),
  );
  assert.deepEqual(
    [...variants.keys()].sort(),
    [
      'metadata',
      'workout',
      'exercise',
      'set',
      'create-workout',
      'move-workout',
      'delete-workout',
      'create-exercise',
      'delete-exercise',
      'reorder-exercises',
      'create-set',
      'delete-set',
      'reorder-sets',
    ].sort(),
  );
  for (const schema of variants.values()) assert.equal(schema.additionalProperties, false);
  const catalog = variants.get('create-exercise').properties.values;
  assert.deepEqual(Object.keys(catalog.properties).sort(), ['exerciseId', 'notes']);
  assert.equal(
    variants.get('reorder-exercises').properties.values.properties.exerciseIds.maxItems,
    100,
  );
  assert.equal(variants.get('reorder-sets').properties.values.properties.setIds.maxItems, 100);

  const snapshot = read.responses['200'].content['application/json'].schema;
  assert.deepEqual(snapshot.required, ['revision', 'version']);
  assert.equal(snapshot.properties.revision.pattern, '^[a-f0-9]{64}$');
  assert.deepEqual(write.responses['200'].content['application/json'].schema, snapshot);
  assert.deepEqual(
    snapshot.properties.version,
    openapi.paths['/training-programs/{programId}/versions/{versionId}'].get.responses['200']
      .content['application/json'].schema,
  );
});

test('all OpenAPI operations have distinct IDs', () => {
  const operations = Object.entries(openapi.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method]) =>
        ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'].includes(method),
      )
      .map(([method, operation]) => [method + ' ' + path, operation.operationId]),
  );
  const byId = new Map();
  for (const [route, id] of operations) {
    assert.ok(id, route + ' is missing an operation ID');
    assert.ok(!byId.has(id), id + ' is shared by ' + byId.get(id) + ' and ' + route);
    byId.set(id, route);
  }
});

test('private template folder operations retain matching authenticated v1 contracts', () => {
  for (const [path, method, id] of [
    ['/template-folders', 'get', 'list'],
    ['/template-folders', 'post', 'create'],
    ['/template-folders/reorder', 'patch', 'reorder'],
    ['/template-folders/{id}', 'get', 'findOne'],
    ['/template-folders/{id}', 'patch', 'update'],
    ['/template-folders/{id}', 'delete', 'archive'],
  ]) {
    const legacy = openapi.paths[path][method],
      versioned = openapi.paths['/v1' + path][method];
    assert.equal(legacy.operationId, 'TemplateFoldersController_' + id);
    assert.equal(versioned.operationId, legacy.operationId + '_v1');
    assert.deepEqual(versioned.responses, legacy.responses);
    assert.deepEqual(versioned.security, legacy.security);
    assert.ok(legacy.security.some((item) => Object.hasOwn(item, 'sessionCookie')));
    assert.ok(legacy.security.some((item) => Object.hasOwn(item, 'accessToken')));
  }
  const create =
    openapi.paths['/v1/template-folders'].post.requestBody.content['application/json'].schema;
  assert.deepEqual(Object.keys(create.properties), ['name']);
  assert.equal(create.additionalProperties, false);
  const reorder =
    openapi.paths['/v1/template-folders/reorder'].patch.requestBody.content['application/json']
      .schema;
  assert.deepEqual(reorder.required, ['expectedIds', 'folderIds']);
  assert.equal(reorder.properties.folderIds.maxItems, 100);
  const response =
    openapi.paths['/v1/template-folders/{id}'].get.responses['200'].content['application/json']
      .schema;
  assert.deepEqual(response.required, [
    'id',
    'name',
    'sortOrder',
    'archivedAt',
    'createdAt',
    'updatedAt',
  ]);
});

test('private workout template contracts expose revision-checked mutations and bounded prescriptions', () => {
  for (const [path, method, id] of [
    ['/workout-templates', 'get', 'list'],
    ['/workout-templates', 'post', 'create'],
    ['/workout-templates/reorder', 'patch', 'reorder'],
    ['/workout-templates/{id}', 'get', 'findOne'],
    ['/workout-templates/{id}', 'patch', 'update'],
    ['/workout-templates/{id}/move', 'patch', 'move'],
    ['/workout-templates/{id}/clone', 'post', 'clone'],
    ['/workout-templates/{id}', 'delete', 'archive'],
  ]) {
    const legacy = openapi.paths[path][method],
      versioned = openapi.paths['/v1' + path][method];
    assert.equal(legacy.operationId, 'WorkoutTemplatesController_' + id);
    assert.equal(versioned.operationId, legacy.operationId + '_v1');
    assert.deepEqual(versioned.responses, legacy.responses);
    assert.deepEqual(versioned.security, legacy.security);
    assert.ok(versioned.security.some((item) => Object.hasOwn(item, 'sessionCookie')));
    assert.ok(versioned.security.some((item) => Object.hasOwn(item, 'accessToken')));
  }
  const create =
    openapi.paths['/v1/workout-templates'].post.requestBody.content['application/json'].schema;
  assert.equal(create.additionalProperties, false);
  assert.equal(create.properties.exercises.maxItems, 40);
  const exercise = create.properties.exercises.items;
  assert.equal(exercise.properties.sets.maxItems, 50);
  assert.equal(exercise.additionalProperties, false);
  assert.ok(!Object.hasOwn(exercise.properties, 'exerciseNameSnapshot'));
  const update =
    openapi.paths['/v1/workout-templates/{id}'].patch.requestBody.content['application/json']
      .schema;
  assert.ok(update.required.includes('expectedRevision'));
  assert.equal(update.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
  const response =
    openapi.paths['/v1/workout-templates/{id}'].get.responses['200'].content['application/json']
      .schema;
  assert.deepEqual(response.required, ['revision', 'template']);
  assert.ok(!Object.hasOwn(response.properties.template.properties, 'ownerId'));
});

test('template application requires an exact revision and a retry key', () => {
  const operation = openapi.paths['/v1/workouts/from-template'].post;
  assert.equal(
    operation.parameters.find((p) => p.in === 'header' && p.name === 'Idempotency-Key').required,
    true,
  );
  const schema = operation.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.required, ['templateId', 'expectedRevision']);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
  assert.ok(operation.responses['201']);
});

test('template share metadata routes remain private and revision-pinned', () => {
  for (const [path, method, id] of [
    ['/template-shares', 'get', 'list'],
    ['/template-shares', 'post', 'grant'],
    ['/template-shares/{id}', 'delete', 'revoke'],
  ]) {
    const legacy = openapi.paths[path][method],
      versioned = openapi.paths['/v1' + path][method];
    assert.equal(legacy.operationId, 'TemplateSharesController_' + id);
    assert.equal(versioned.operationId, legacy.operationId + '_v1');
    assert.deepEqual(versioned.responses, legacy.responses);
    assert.deepEqual(versioned.security, legacy.security);
    assert.ok(versioned.security.some((item) => Object.hasOwn(item, 'sessionCookie')));
    assert.ok(versioned.security.some((item) => Object.hasOwn(item, 'accessToken')));
  }
  const operation = openapi.paths['/v1/template-shares'].post;
  const input = operation.requestBody.content['application/json'].schema;
  assert.deepEqual(input.required, ['templateId', 'relationshipId', 'expectedRevision']);
  assert.equal(input.additionalProperties, false);
  assert.equal(input.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
  const output = operation.responses['201'].content['application/json'].schema;
  assert.deepEqual(output.required, [
    'id',
    'templateId',
    'relationshipId',
    'trainerId',
    'athleteId',
    'revision',
    'grantedAt',
    'revokedAt',
    'revokedById',
  ]);
});

test('recipient content and shared application have narrow revision-bound contracts', () => {
  const read = openapi.paths['/v1/template-shares/{id}/content'].get;
  assert.equal(read.operationId, 'TemplateSharesController_content_v1');
  assert.deepEqual(read.responses, openapi.paths['/template-shares/{id}/content'].get.responses);
  assert.deepEqual(read.responses['200'].content['application/json'].schema.required, [
    'shareId',
    'revision',
    'title',
    'notes',
    'exercises',
  ]);
  const apply = openapi.paths['/v1/workouts/from-shared-template'].post;
  assert.equal(apply.operationId, 'WorkoutsController_createFromSharedTemplate_v1');
  assert.equal(apply.parameters.find((p) => p.name === 'Idempotency-Key').required, true);
  const body = apply.requestBody.content['application/json'].schema;
  assert.deepEqual(body.required, ['shareId', 'expectedRevision']);
  assert.equal(body.additionalProperties, false);
  assert.equal(body.properties.expectedRevision.pattern, '^[a-f0-9]{64}$');
  assert.deepEqual(apply.responses, openapi.paths['/workouts/from-shared-template'].post.responses);
});
