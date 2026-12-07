# Workouts module

## Public Athlete authorization policy (E14 / #652)

`apps/api/src/core/workouts/public-api.ts` re-exports the **canonical**
`assertWorkoutAthlete` policy for Workout Analytics. This public read
contract does not make authorization decisions from JWT roles: consumers must
first obtain the current persisted capabilities from
`UsersService.getAccountCapabilities(actor.id)`. The assertion continues to
deny accounts without Athlete capability and current Admins using the
existing `ForbiddenException`. Internal Workouts policy paths stay private
to the module; the feature architecture guard has no cross-feature exceptions.

## Narrow injected Users capability contract (SA02a / #919)

Workouts consumes `ACCOUNT_CAPABILITIES_READER` and the `AccountCapabilitiesReader`
type from the Accounts public API. AccountsModule exports the token using `useExisting`
with UsersService, so no second instance or duplicated policy is introduced.
Reads remain fresh database reads; write checkpoints pass the original caller-owned
Prisma transaction to `getAccountCapabilitiesForWrite`, preserving User/Profile locks.
Pure public policy exports are not injected providers. The pair-specific AST guard
rejects deep imports and named runtime imports of the broad UsersService, and checks
the token's module import/export. Other consumers retain their existing contracts.

## Live athlete capability (M05 / #291)

Personal workout read, creation and lifecycle operations authorize the **current database-derived** athlete capability via the injected `AccountCapabilitiesReader.getAccountCapabilities`, not the actor's cached `role`. Existing `TRAINER`-role accounts and approved `ATHLETE`-role trainers retain their own athlete workouts; revoked trainer approval removes trainer privileges **without** removing personal athlete history. An account currently promoted to `ADMIN`, or deleted, cannot use athlete workout routes even with a stale non-admin session. Existing `athleteId`-scoped queries still prevent cross-account IDOR. No API shape or Prisma migrations changed.

Cross-product HTTP regression: `apps/api/test/e2e/users/users.e2e-spec.ts`. More complete security browser/mobile coverage follows in #361.

**Source:** [`apps/api/src/core/workouts/`](../../../apps/api/src/core/workouts/)

Authenticated workout creation, retrieval, editing, set updates, lifecycle transitions and creation from a training program.

| Method | Path                        | Purpose               |
| ------ | --------------------------- | --------------------- |
| POST   | `/workouts`                 | Create                |
| GET    | `/workouts`                 | List                  |
| GET    | `/workouts/:id`             | Detail                |
| GET    | `/workouts/:id/export`      | Export own results    |
| PATCH  | `/workouts/:id`             | Update                |
| POST   | `/workouts/:id/start`       | Start                 |
| PATCH  | `/workouts/:id/sets/:setId` | Update set            |
| POST   | `/workouts/:id/complete`    | Complete              |
| POST   | `/workouts/:id/cancel`      | Cancel                |
| POST   | `/workouts/from-program`    | Create from a program |

## Export a completed workout (#300)

`GET /workouts/:id/export?locale=uk` returns versioned JSON with
`schemaVersion: 1`, a structured `workout` and copyable plain `text`. The
locale is optional and selects Ukrainian (default) or English text. The
workout includes its title, UTC completion time, historical exercise names
and completed sets in workout order. Weight in kg, distance in m and RPE
use exact decimal strings. Unrecorded metrics and legacy completion times
are null.

The API checks current Athlete capability and ownership on every request.
Unknown, foreign and unfinished workouts return the same 404. The response
uses `Cache-Control: no-store` and contains recorded results without planned
targets, skipped sets, private notes or account and program identifiers.

## Exercise visibility boundary (E14 / #650)

`WorkoutCreationRepository` imports `buildExerciseVisibilityWhere` and
`workoutExerciseReferenceSelect` exclusively through
`#core/exercises/public-api`. They are the **same** canonical
Exercises policy function and minimal Prisma projection used previously;
no new visibility logic or broader data selection has been introduced.

The existing manual workout transaction still acquires User/Profile and
exercise locks before relationship locks, then rechecks exercise visibility
before INSERT. Never move that check to a preflight-only lookup or remove the
transactional locks. Direct imports of Exercises internal policies/selects
from another feature are prohibited by the dependency guard.

Preserve transitions and invariants (especially completion and assignment state), ownership checks and version linkage. Controllers and generated OpenAPI are the source of truth for accepted fields and transition error codes.

**Tests:** `test/e2e/workouts/workouts.e2e-spec.ts`, `test/integration/workouts/workouts.repository.integration.e2e-spec.ts` and co-located module tests.

See [training programs](training-programs.md) and [testing guide](../testing.md).

## Transactional management authorization (Issue #288)

Planned-workout `PATCH /workouts/:id` and `POST /workouts/:id/cancel`
now perform a final **current database-derived Athlete capability** check in
one PostgreSQL transaction with the actual conditional UPDATE. The existing
`AccountCapabilitiesReader.getAccountCapabilitiesForWrite` holds the User/Profile row locks
through commit, so account suspension or promotion to Admin between the
preflight and the final write must deny rather than mutate a workout using a
stale actor/session. Existing `athleteId` and lifecycle status predicates,
and conflict mapping, remain unchanged.

Legacy/approved/revoked Trainers retain access to their own personal
workouts while their current Athlete capability remains active. A PostgreSQL
regression holds an uncommitted account promotion while planned edit and
cancellation wait for the account lock; neither may mutate the workout after
promotion. Creation, set-result updates and start/complete operations are
**separate** authorization review slices; do not infer they share this
transactional boundary. No Prisma migration or API contract changes.

## Transactional result-set authorization (Issue #288)

`PATCH /workouts/:id/sets/:setId` retains its service-side payload,
state, and ownership validation. Before the final set UPDATE, a PostgreSQL
transaction rechecks the **current persisted Athlete capability** under
User/Profile locks. It then locks the parent workout with `FOR UPDATE`,
scoped to both the exact route `workoutId` and persisted `athleteId`.
A set ID alone never authorizes a write. This serializes with moderation
(role promotion/suspension) and workout completion without altering
the existing `409` conflict on a no-longer-active workout.

Approved and former Trainers retain personal set access while their
Athlete capability is active. PostgreSQL race tests cover an uncommitted
account promotion and suspension, plus foreign workout/athlete contexts.
No Prisma migration or HTTP contract changes. Workout creation and
remaining lifecycle writes are separate #288 authorization review slices.

## Atomic manual workout creation authorization (Issue #288)

`POST /workouts` still performs normal Athlete preflight, input validation,
exercise visibility checks, and existing transaction-scoped exercise and
TrainerAthlete locks. Before the final manual workout INSERT, the same
transaction now re-evaluates the **current persisted Athlete capability**
under User/Profile row locks via `AccountCapabilitiesReader.getAccountCapabilitiesForWrite`.
Account promotion or suspension and workout creation therefore serialize
rather than authorizing a stale Athlete session. No bypass is available via
the repository's manual-create method: a transaction authorization callback
is required.

The transaction acquires **User/Profile locks before exercise rows**, then
exercise rows before trainer relationships. This matches exercise-management
writes' User-to-Exercise lock order and avoids an archive/create deadlock.
All locks remain held through the final INSERT and commit. Current
Athlete-capable former Trainers retain their own manual workouts. PostgreSQL
race tests cover an uncommitted Athlete-to-Admin promotion and suspension,
asserting that neither creates a workout after moderation commits. There
are no HTTP/Prisma schema or migration changes. Program-based creation,
workout start/completion, and remaining #288 endpoints require separate
review; a successful CI run does not imply production security sign-off.

### Conditional set writes (issue #344)

Every full workout/set response includes a nonnegative integer `revision`.
New and pre-migration sets start at zero. The database advances this
server-owned value on every row update, including writes from the previous
API binary after an additive migration. The conditional PATCH body accepts
optional `expectedRevision` (the revision from the last authoritative GET
or successful PATCH); the comparison takes place in the transaction's
update predicate after account authorization and parent-workout locking.
A stale revision returns the existing 409 conflict without applying any
result fields. Reload and explicitly reconcile before retrying; never
automatically replay an uncertain write. The revision is not an
idempotency key.

Legacy payloads without the field remain supported and advance the revision,
but do not themselves have compare-and-swap protection. This is a backend
foundation only: client adoption, conflict UX, and eventual enforcement
require separate compatibility and native acceptance under #344/#346.
Deploy the additive migration before the new API; leave it installed on
runtime rollback. No new client should send the field to a pre-contract
server that rejects unknown body fields.
