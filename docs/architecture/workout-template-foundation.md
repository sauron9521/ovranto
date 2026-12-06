# Workout template foundation (#301)

Implementation scope: additive persistence and pure ownership/state policy.
The library is independent of TrainingProgramVersion and Workout. Athlete
and Trainer clients will use the same server-side models and owner identity.
There is no REST endpoint or user-facing template editor in this increment.

## Data model

- TemplateFolder: a flat private folder, owner, name, position, archive
  timestamp.
- WorkoutTemplate: owner, optional folder, title, notes, position, archive
  timestamp.
- WorkoutTemplateExercise: catalog reference, server-resolved name/type
  snapshot, order, notes.
- WorkoutTemplateSet: numbered prescription using existing WorkoutSetType,
  planned repetitions, weight, duration, distance, rest, RPE/RIR and notes.
  Actual performance values and workout status do not belong in templates.

The composite folder foreign key (folder_id, owner_id) prevents cross-owner
membership, including on moves. Null folder means the root library. Active
folders have unique positions per owner; separate partial unique indexes
protect root and folder template lists, including the NULL folder case.
Archived rows release their active positions. Exercise order is unique within
a template; set numbers are unique within an exercise. Order is nonnegative
and set numbers start at one. PostgreSQL CHECK constraints protect titles,
notes and target bounds; Prisma precision matches existing prescriptions.
Owner/catalog deletion is restricted; subordinate exercises and sets cascade
only on explicit template deletion. No existing Workout or TrainingProgram
rows are modified or linked to templates.

## Ownership and future CRUD

The pure template policy is a contract for future adapters, not runtime
authorization by itself. Derive library capability from current Accounts
state (active non-admin account, including the athlete capability of a
trainer), not a client-supplied owner or token role. Scope queries by
authenticated owner before returning rows; hide missing and foreign IDs
behind the same not-found result. Archived resources are readable by the
owner, immutable through normal edit routes. Root and active owned folders
are valid destinations. Archive folders only after their active templates
are moved or archived. Retain archived contents, do not cascade archive
or silently delete them.

CRUD #302 must serialize list mutations using the owner/account write lock
and re-read current rows inside the transaction. Folder archive and moves
must use the same lock; the pure folder policy is not a cross-row database
constraint. Allocate/reorder positions with collision-free temporary
positions, exact bounded permutations and stable ID tie breakers. Apply
strict Zod validation before writes; resolve exercise catalog visibility
and snapshots on the server using existing authorization contracts.
Archive is the normal removal path. Hard delete, unarchive, nested folders,
sharing and assignment are outside this increment.

## Delivery sequence

1. #301: persistence, indexes, constraints and ownership policy.
2. #302: owner-scoped CRUD, bounded reads, clone, reorder, archive.
3. #303: atomic application to Workout with independent snapshots and the
   existing idempotency key/fingerprint semantics.
4. #304: relationship-scoped assignment/read/revocation and auditing.
5. #366: Trainer UI using the shared contracts; Athlete clients reuse them.

Changing a template must never change saved Workout history. This foundation
adds no assignment or sharing grant, new API surface, separate identity, or
release approval. Migration is forward-only and additive; review on staging
before production deployment.
