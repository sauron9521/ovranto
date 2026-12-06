# ADR-010 — ABI06e1 Training Programs boundary inventory

- **Baseline:** [53f693f3](https://github.com/sauron9521/gym-platform/commit/53f693f30eaebee8ec915c04d2a8756de0112f4e), after #1058.
- **Tracking:** [#909](https://github.com/sauron9521/gym-platform/issues/909), [ADR-010](adr-010-segregated-api-interfaces.md), [ABI06d review](adr-010-abi06d-migration-review.md).
- **Scope:** application contract preparation; no controller move, authorization change, new provider, dependency or database change.

## Route inventory

The canonical baseline remains 95 paths / 117 operations, 79 audience-owned. All 26 Training Programs routes use ordinary mandatory authentication and the Training Programs Swagger tag. The proposed audience is transport ownership, not a new role guard.

| Method and path                                                                                                     | Existing operation ID                                         | Proposed owner | Success | IP/min |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------- | ------: | -----: |
| GET /training-programs/assignments                                                                                  | `TrainingProgramAssignmentsController_findManyAssignments`    | Shared         |     200 |     10 |
| GET /training-programs/assignments/{assignmentId}                                                                   | `TrainingProgramAssignmentsController_findOneAssignment`      | Shared         |     200 |     10 |
| POST /training-programs/assignments/{assignmentId}/complete                                                         | `TrainingProgramAssignmentsController_completeAssignment`     | Athlete        |     200 |     10 |
| POST /training-programs/assignments/{assignmentId}/cancel                                                           | `TrainingProgramAssignmentsController_cancelAssignment`       | Trainer        |     200 |     10 |
| POST /training-programs/{programId}/versions/{versionId}/assignments                                                | `TrainingProgramAssignmentsController_assignVersionToAthlete` | Trainer        |     201 |     10 |
| GET /training-programs/{programId}/versions                                                                         | `TrainingProgramVersionsController_findVersions`              | Trainer        |     200 |     60 |
| GET /training-programs/{programId}/published-versions                                                               | `TrainingProgramVersionsController_findPublishedVersions`     | Trainer        |     200 |     60 |
| POST /training-programs/{programId}/versions/drafts                                                                 | `TrainingProgramVersionsController_createNextDraft`           | Trainer        |     201 |     10 |
| GET /training-programs/{programId}/versions/{versionId}                                                             | `TrainingProgramVersionsController_findVersion`               | Trainer        |     200 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}                                                           | `TrainingProgramVersionsController_updateDraftVersion`        | Trainer        |     200 |     10 |
| POST /training-programs/{programId}/versions/{versionId}/publish                                                    | `TrainingProgramVersionsController_publishVersion`            | Trainer        |     200 |     10 |
| POST /training-programs/{programId}/versions/{versionId}/workouts                                                   | `TrainingProgramWorkoutsController_createWorkout`             | Trainer        |     201 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}                                      | `TrainingProgramWorkoutsController_updateWorkout`             | Trainer        |     200 |     10 |
| DELETE /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}                                     | `TrainingProgramWorkoutsController_deleteWorkout`             | Trainer        |     200 |     10 |
| POST /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises                             | `TrainingProgramExercisesController_addExercise`              | Trainer        |     201 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/reorder                    | `TrainingProgramExercisesController_reorderExercises`         | Trainer        |     200 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}               | `TrainingProgramExercisesController_updateExercise`           | Trainer        |     200 |     10 |
| DELETE /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}              | `TrainingProgramExercisesController_removeExercise`           | Trainer        |     200 |     10 |
| POST /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets           | `TrainingProgramSetsController_addSet`                        | Trainer        |     201 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/reorder  | `TrainingProgramSetsController_reorderSets`                   | Trainer        |     200 |     10 |
| PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/{setId}  | `TrainingProgramSetsController_updateSet`                     | Trainer        |     200 |     10 |
| DELETE /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/{setId} | `TrainingProgramSetsController_removeSet`                     | Trainer        |     200 |     10 |
| POST /training-programs                                                                                             | `TrainingProgramsController_create`                           | Trainer        |     201 |     10 |
| GET /training-programs                                                                                              | `TrainingProgramsController_findMany`                         | Trainer        |     200 |     60 |
| GET /training-programs/{programId}                                                                                  | `TrainingProgramsController_findOne`                          | Trainer        |     200 |     10 |
| DELETE /training-programs/{programId}                                                                               | `TrainingProgramsController_archive`                          | Trainer        |     200 |     10 |

The table records the migration baseline, not current runtime policy. The
Trainer settings workflow subsequently adopted the existing bounded read
budget (60/IP/min) for the program and version detail GET routes, matching
the list reads. Mutation budgets, authentication, ownership and historical
throttler keys remain unchanged.

## Authorization and consumers

- Program CRUD and version reads/writes require the persisted Trainer capability and program ownership via TrainingProgramCrudService; publication retains its existing use case and error mapping. Published versions remain immutable; archived programs cannot be edited or assigned.
- Nested workouts, exercises and sets require an owned editable draft and correctly nested resource IDs; exercise eligibility remains independently validated against the Exercises contract. Preserve transaction checks, reorder validation, and publication integrity.
- Assignment list and detail are Shared (two operations). They require active participant capability, not a JWT-role test. Preserve full/restricted projections, historical participant access, trainer-only active relationship filter and SQL-scoped pagination.
- Completion is Athlete-owned (one operation): the assigned athlete, including dual-capability accounts, may complete an active assignment only when no unfinished workouts remain. Cancellation and assignment creation are Trainer-owned (two operations): current Trainer capability, assigning trainer/active relationship checks and repository rechecks remain unchanged. Do not duplicate routes or add static role gates.
- Web uses the legacy trainer program editor and athlete assignment list; Trainer uses the published program selector, relationship-scoped assignments and assignment creation; Mobile uses assignment list. No client contract change. No Admin-specific program adapter is proposed.

## Application contract

The [public API](../../apps/api/src/core/training-programs/public-api.ts) re-exports the existing TrainingProgramsService, actor type and only the DTO/ID schemas and DTO types consumed by the six controllers. Exact schema and service identities are tested. The module still imports ExercisesModule, TrainerAthletesModule and UsersModule, exports only TrainingProgramsService, and owns all six controllers. No repository or private service export. Existing UsersService cross-feature imports are routed through the Users public contract.

The original controller registry order remains unchanged. Literal GET /training-programs/assignments must precede GET /training-programs/:programId; nested exercises/reorder and sets/reorder must precede corresponding parameter routes. Preserve all six original controller files and their tests in the frozen migration inventory until exact relocation.

## Proposed migration sequence

| Slice   | Scope                                                                                 | Gate                                                                                     |
| ------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ABI06e2 | Stabilize existing HTTP operation IDs, throttler keys and route precedence            | Canonical parity; no moves                                                               |
| ABI06e3 | Move assignment list/detail to Shared and completion to Athlete in separate small PRs | Maintain actual participant/side-based access; preserve static route precedence          |
| ABI06e4 | Move remaining Trainer assignment routes, then program CRUD                           | Assignment routes registered before dynamic program route; exact historical mappings     |
| ABI06e5 | Move Trainer versions and nested workouts/exercises/sets in small independent slices  | Preserve class/method identities, publication and transaction invariants, reorder routes |
| ABI06e6 | Cumulative review                                                                     | Full parity, DI, privacy and concurrency, no controllers in business module              |

The exact order of physical moves must be verified against real Nest/Express route registration, not just per-module array order. Prefer moving literal assignment reads before the dynamic program read; if cross-module ordering cannot be guaranteed, keep the collision group together until a safe composition is demonstrated. No new security-policy approval or production GO. Core organization remains deferred until ABI08.
