# API permission matrix: current implementation (#288)

This is the canonical **source-backed inventory** for #288. The current
consolidated review is dated **2026-12-03**, at merged main
[`e4ad7811`](https://github.com/sauron9521/ovranto/commit/e4ad78116895fd0b2b8addbc0ac4d995122f5450) (#1288).
The dated implementation notes below are historical evidence, not a list of
current outstanding work. Source code and server-side policy are authoritative.

**Acceptance: NOT READY.** The reviewed implementation is substantially
hardened, but remaining gaps below prevent final #288 closure. No production
or Beta GO, schema migration, new permission engine, or Admin rollout is
authorized by this document.

## Principal and object rules

| Actor                | Current account capability      | Authorized object scope                              |
| -------------------- | ------------------------------- | ---------------------------------------------------- |
| Guest                | None                            | Public exercise catalog and taxonomy                 |
| Athlete              | `athlete`                       | Own workouts, exercises and relationships            |
| Approved trainer     | `athlete` + `trainer`           | Own athlete history; own programs and active clients |
| Revoked trainer      | `athlete`, no `trainer`         | Own history; limited relationship cleanup            |
| Admin                | `admin`, not `athlete`          | Explicit admin operations; global exercise catalog   |
| Allowlisted operator | Admin + scoped admin permission | Admin-purpose session and audited privileged route   |

Capabilities are derived from the **current persisted account**, not a JWT role
claim: [account policy](../../apps/api/src/core/accounts/policies/account-capabilities.policy.ts).
An `ATHLETE` may also have an active TrainerProfile; a legacy `TRAINER` without
a profile retains compatibility. A revoked TrainerProfile overrides the legacy
role. `ADMIN` is not a general-purpose override for private Athlete data.
The `SUPERADMIN_USER_IDS` allowlist currently grants explicit elevated
administrative permissions; it does not create a separate automatic
`SUPERADMIN` role.

### Admin compatibility overlay (BR48–BR51, 2027-01-02)

For the dedicated Admin cookie realm and its existing privileged directory,
dashboard, Trainer Review and Inbox operations, the legacy matrix below is an
upper bound. Missing/PENDING_REVIEW membership preserves the legacy decision;
ACTIVE intersects it with the explicit persisted role permission set; REVOKED
denies. An active persisted role never confers legacy role or allowlist
eligibility. The exact permitted role is also rechecked at the protected
database operations. See [the transition plan](admin-capability-transition.md#r4g2--negative-only-active-membership-permission-intersection-br49).
BR50 additionally intersects GLOBAL exercise creation/update/archive through
ordinary authenticated routes with the locked `admin.exercises.manage`
membership predicate. The current legacy ADMIN capability remains required;
no new allowlist restriction is introduced on that legacy resource path.
ADMIN cannot manage formerly owned CUSTOM exercises (404). Public catalog
and taxonomy reads, ordinary credential/transport and Athlete/Trainer
ownership remain unchanged. Admin notification fanout also intersects its
existing operator/role filter with `admin.accounts.manage` under User locks.
BR51 moves GLOBAL writes to the dedicated Admin cookie/TOTP realm; ordinary write routes no longer permit GLOBAL management. The BR50 permission intersection continues within the write transaction, with exact session revalidation. The live browser MFA issuance flow remains a separate **operational HOLD**; see [BR51](admin-capability-transition.md#r4g4--dedicated-admin-catalog-mutation-boundary-br51).

## Endpoint x capability x ownership

| Method / route group                  | Permission / object predicate                                  | Enforcement                           |
| ------------------------------------- | -------------------------------------------------------------- | ------------------------------------- |
| `GET/PATCH /users/me*`                | Own authenticated account                                      | Users service + account ID            |
| `GET /users/me/capabilities`          | Own current capability snapshot                                | Users service                         |
| `GET/POST/PATCH /workouts*`           | Athlete capability + own `athleteId`                           | Workout service + repository          |
| `GET /exercises*`                     | Guest: global; account: owner/share policy                     | Exercise visibility SQL               |
| `GET /exercises/:id`                  | Same visibility predicate as list                              | Exercise `findById`                   |
| `POST /exercises`                     | Live capability + optional explicit scope                      | Exercise source policy                |
| `PATCH/DELETE /exercises/:id`         | Own CUSTOM only                                                | Management SQL + policy               |
| `POST/PATCH/DELETE /admin/exercises*` | Current Admin + TOTP cookie + trusted Origin + BR50 permission | Exact locked session + management SQL |
| `/exercises/:id/trainer-access*`      | Explicit owner-controlled Trainer grant                        | Trainer access service                |
| `/trainer-athletes*`                  | Current participant + relation ownership                       | Relationship service + SQL            |
| `GET /trainer-dashboard*`             | Current trainer + active client scope                          | Dashboard service                     |
| `/training-programs/:programId*`      | Active trainer + owned program                                 | Program access service                |
| `/training-programs/assignments*`     | Athlete self or authorized trainer side                        | Assignment read/write policy          |
| `GET /admin/users*`                   | Admin-purpose cookie + `accounts.read`                         | Origin/purpose/permission guards      |
| `/admin/trainer-applications*`        | Admin-purpose cookie + `accounts.manage`                       | Origin/purpose + service policy       |

The table groups related routes; each mutation still has its own state and
ownership requirements. For example: program draft mutation requires a **DRAFT**
version owned by the trainer; assignment creation requires a **PUBLISHED**
version and an **ACTIVE** relationship; the assigned Athlete alone completes
an assignment; relationship `accept`/`decline` require the recipient;
`cancel` requires the initiator. Former trainers only receive restricted
relationship/assignment projections after revocation. See
[Workout policy](../../apps/api/src/core/workouts/policies/workout-access.policy.ts),
[TrainerAthlete service](../../apps/api/src/core/trainer-athlete-relationships/services/trainer-athletes.service.ts)
and [Program access](../../apps/api/src/core/training-programs/services/training-program-access.service.ts).

## Explicit denies and priority risks

1. **Admin cannot enumerate private exercises.** `GET /exercises` and
   `GET /exercises/:id` use `source = GLOBAL` for `ADMIN`, not an
   unrestricted `{}` predicate. Admin remains able to create/manage
   **global** exercises. A future private-content moderation workflow
   requires a distinct, audited permission and purpose, never a role-wide
   bypass.
2. **Foreign custom exercises are not writable.** A foreign custom ID returns
   `404`, while a known global ID returns `403` to a non-admin writer.
   This distinction follows the existing anti-enumeration policy.
3. **No role-based Trainer escalation.** Workout and program/relationship
   flows use current account capabilities; Trainer work must not become
   available through stale role claims, inactive profiles or an Admin cookie.
   Exercise eligibility in Training Program Builder now uses the same fresh
   Trainer capability check, so an approved `ATHLETE`-role trainer can select
   global and own `TRAINER_CUSTOM` exercises, but a revoked legacy Trainer
   cannot select even a global exercise. Foreign and private Athlete exercises
   remain unavailable, and program draft ownership checks still apply.
4. **Live Trainer approval on exercise reads.** Shared Athlete exercises
   require an unrevoked grant, an `ACTIVE` collaboration, and currently active
   TrainerProfile (or a legacy `TRAINER` without a profile), all checked in the
   SQL read predicate. This protects against a revoked profile after the initial
   capability lookup. A legacy `TRAINER` also retains access to its own private
   `ATHLETE_CUSTOM` exercises. **Creation is now capability-checked** against
   the current account: `ADMIN` needs Admin capability for `GLOBAL`,
   `TRAINER` needs active Trainer capability for `TRAINER_CUSTOM`, and
   revoked legacy trainers fall back to `ATHLETE_CUSTOM`. The legacy role
   remains **only a default source preference**, not an authorization grant.
   Approved `ATHLETE`-role trainers still create personal exercises by
   default; `creationScope: "TRAINER"` explicitly creates `TRAINER_CUSTOM`
   only with current Trainer capability. `creationScope: "ATHLETE"` explicitly
   creates personal exercises, including for approved legacy `TRAINER` users.
   Invalid scopes fail schema validation; revoked Trainer scope returns
   `403` without a fallback write, and Admin cannot select personal scopes.
   Legacy clients omitting `creationScope` preserve their existing default.
   See the completed cross-product matrix [#361](https://github.com/sauron9521/gym-platform/issues/361).
5. **Admin session isolation.** The privileged Admin directory and Trainer
   review routes require an admin-purpose cookie and server-side permission,
   not merely a regular bearer token. Basic `ADMIN` does not imply
   `admin.accounts.read` or `admin.accounts.manage`.

## Consolidated acceptance matrix (2026-12-03)

Legend: **own** = authenticated ID, currently eligible account and resource
ownership; **T** = current Trainer capability (active profile or compatible
legacy Trainer without a profile); **A** = current Athlete capability.
A revoked Trainer retains A. **Operator** = current ADMIN with explicit
allowlisted permission, not a distinct database role. "Denied" means no
permission to the specified private resource; ordinary authentication,
validation and state-specific errors still apply.

| Endpoint / operation group                                                      | Athlete (A)                             | Approved Trainer (A+T)                   | Revoked Trainer (A)                          | Admin / operator       | Owner, state and enforcement                                                                                 |
| ------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------- | -------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET /users/me`, `GET /users/me/capabilities`                                   | Own                                     | Own                                      | Own                                          | Own account            | Authenticated ID, active/non-deleted account                                                                 |
| `PATCH /users/me`, `PATCH /users/me/preferences`                                | Own                                     | Own                                      | Own                                          | Own account            | Conditional active-account update; profile/locale only                                                       |
| `GET/PATCH /users/me/preferences/workouts`, `POST .../initialize`               | Own                                     | Own                                      | Own                                          | Own account            | Current active account; initialize only unset preferences                                                    |
| `POST/DELETE /users/me/avatar`                                                  | Own                                     | Own                                      | Own                                          | Own account            | Owner row lock and managed storage; public avatar reads separate                                             |
| `GET /workouts`, `GET /workouts/:id`, `GET .../export`                          | Own                                     | Own                                      | Own                                          | Denied                 | Active owner SQL, full/summary counts, completed export                                                      |
| `POST /workouts`                                                                | Own                                     | Own                                      | Own                                          | Denied                 | Account lock, exercise availability, idempotency                                                             |
| `PATCH /workouts/:id`, `POST .../cancel`, `PATCH .../sets/:setId`               | Own                                     | Own                                      | Own                                          | Denied                 | State/ancestry, account lock in write transaction                                                            |
| `POST /workouts/from-program`, `POST .../start`, `POST .../complete`            | Own                                     | Own                                      | Own                                          | Denied                 | Owner preflight, state/assignment/reference locks and transaction-time Athlete check (R1)                    |
| `GET /exercises`, `GET /exercises/:id`                                          | Global + owned + eligible collaboration | Global + owned + eligible collaboration  | Global + owned + Athlete collaboration       | Global only            | Current requester SQL; explicit grant for shared Athlete exercise; archive excluded                          |
| `GET /exercises/muscle-groups`, `GET /exercises/equipment`                      | Public                                  | Public                                   | Public                                       | Public                 | Also available to guests                                                                                     |
| `POST /exercises`                                                               | Personal                                | Personal or Trainer scope                | Personal                                     | Global                 | Live capability under account locks; explicit creationScope or legacy default                                |
| `PATCH/DELETE /exercises/:id`                                                   | Own custom                              | Own custom                               | Own custom                                   | Global only            | Owner/source and current write capability; no foreign custom management                                      |
| `GET/POST /exercises/:id/trainer-access`, `DELETE .../:trainerId`               | Own personal                            | Own personal                             | Own personal                                 | Denied                 | Current A, active owner; grant requires eligible T recipient and ACTIVE relationship; revoke remains cleanup |
| `GET /trainer-athletes`, `GET /trainer-athletes/:id`                            | Participant                             | Participant; T-only scope requires T     | Participant, restricted trainer-side history | Denied                 | Current requesting account, relationship scope, restricted projections                                       |
| `POST /trainer-athletes`, `POST .../accept`                                     | Eligible participant                    | Eligible participant                     | Athlete side only                            | Denied                 | Both participants current; accept only locked recipient, not initiator                                       |
| `POST .../decline`, `POST .../cancel`, `POST .../terminate`                     | Participant                             | Participant                              | Participant cleanup                          | Denied                 | Active requesting account; recipient/initiator/participant respectively; atomic cleanup                      |
| `GET /trainer-dashboard/overview`, `GET .../clients/:relationId/progress`       | Denied                                  | T, active clients                        | Denied                                       | Denied                 | Both accounts active and ACTIVE relationship in aggregate predicates                                         |
| `GET/POST /training-programs`, `GET/DELETE .../:programId`                      | Denied                                  | T + owned                                | Denied                                       | Denied                 | Current owner in read SQL and transaction-time lifecycle writes                                              |
| `GET .../versions`, `GET .../published-versions`, `GET .../versions/:versionId` | Denied                                  | T + owned                                | Denied                                       | Denied                 | Current owner in final version query                                                                         |
| `POST .../versions/drafts`, `PATCH .../versions/:versionId`, `POST .../publish` | Denied                                  | T + owned                                | Denied                                       | Denied                 | Current write capability, draft state/owner and publication integrity                                        |
| `POST/PATCH/DELETE .../workouts[/.../exercises[/.../sets]]`, reorder            | Denied                                  | T + owned draft                          | Denied                                       | Denied                 | Account lock, conditional draft update, nested ancestry                                                      |
| `POST .../versions/:versionId/assignments`                                      | Denied                                  | T + owned published version              | Denied                                       | Denied                 | Active participants and relationship under transaction locks                                                 |
| `GET /training-programs/assignments`, `GET .../assignments/:assignmentId`       | Assigned self                           | Assigned self or authorized Trainer side | Assigned self or restricted Trainer history  | Denied                 | Current requesting account and owner/relationship projection                                                 |
| `POST .../assignments/:assignmentId/complete`                                   | Assigned self                           | Assigned self                            | Assigned self                                | Denied                 | Active assignment + eligible Athlete under lock                                                              |
| `POST .../assignments/:assignmentId/cancel`                                     | Denied                                  | T + authorized Trainer side              | Denied                                       | Denied                 | Active assignment + current Trainer                                                                          |
| `GET /admin/users`, `GET .../:userId`                                           | Denied                                  | Denied                                   | Denied                                       | Explicit operator only | Admin-purpose cookie, origin, permission, current operator lock and redacted directory (R3)                  |
| `/admin/trainer-applications`, review mutations                                 | Denied                                  | Denied                                   | Denied                                       | Explicit operator only | Admin-purpose cookie, permission, review policy; sensitive step-up gate #290                                 |

Routes above refer to the mounted controller groups, not proposed API routes.
For nested program routes the abbreviated prefix is
`/training-programs/:programId/versions/:versionId`. Guest access is limited
to the public catalog/taxonomy and public avatar surface in this matrix.
Do not infer that a permitted role bypasses state, owner or ancestry checks.
Admin status mutation and deletion execution are not introduced here.

### Merged implementation and test evidence

All PR references below are present in reviewed main's commit history.
The listed tests are existing source coverage, not a claim of a fresh full
suite run against this document.

| Area                                                 | Merged PR evidence                                              | Risk-based regression evidence                                                                                                                                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts and identity                                | #361 cross-product matrix closed; #289 session isolation closed | `account-capabilities.policy.spec.ts`, `users.repository.spec.ts`, `users.e2e-spec.ts`, `admin-users.e2e-spec.ts`, `admin-account-atomic.e2e-spec.ts`                                                                     |
| Exercise creation, management, visibility            | #633–#639, #641, #1283–#1286                                    | `exercise-create-revocation.integration.e2e-spec.ts`, `exercise-management-revocation.integration.e2e-spec.ts`, `exercise-trainer-access.integration.e2e-spec.ts`, `exercise-program-library.integration.e2e-spec.ts`     |
| Workout reads, manual creation, edit/cancel and sets | #642, #643, #645, #1287                                         | `workout-creation-capability-revocation.integration.e2e-spec.ts`, `workout-management-capability-revocation.integration.e2e-spec.ts`, `workout-set-capability-revocation.integration.e2e-spec.ts`, `workouts.e2e-spec.ts` |
| Programs and draft/version lifecycle                 | #638, #1255–#1259, #1271–#1272, #1276–#1278                     | CRUD/workout/exercise/set capability integration suites; version repository and publication integrity suites                                                                                                              |
| Assignments                                          | #1273–#1275                                                     | Assignment repository/state integration suites                                                                                                                                                                            |
| Relationships and dashboard                          | #1279–#1282, #1288                                              | `trainer-athlete-read-capability.integration.e2e-spec.ts`, `trainer-athletes.e2e-spec.ts`, `trainer-notifications.integration.e2e-spec.ts`, exercise-copy E2E                                                             |

Exact reviewed main workflows:
[CI 47195826938](https://github.com/sauron9521/ovranto/actions/runs/47195826938)
and [Web / Integration E2E 47195826789](https://github.com/sauron9521/ovranto/actions/runs/47195826789).
At review, the CI run was pending and Web / Integration E2E was in progress.
They are **not** recorded as successful. Recheck the exact merged revision
and the eventual acceptance PR before closing #288.

### Remaining risks and closure conditions

| ID  | Current evidence / gap                                                                                                                                                                      | Acceptance condition / owner                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Implemented: program creation and start use nonblocking current account checks after resource locks; completion checks the current account before the workout lock.                         | #288: verify exact merged CI and accept the lock-order and denial regressions; see R1 implementation note below.                                                                        |
| R2  | Implemented: identical non-Admin collaboration visibility predicates, live Trainer owner SQL for private program-library selection, and preserved public catalog/default creation behavior. | #288: verify exact merged CI and accept the parity and stale-preflight regressions; see R2 implementation note below.                                                                   |
| R3  | Implemented: configured operator allowlist and authenticated role preflight; current active, non-deleted ADMIN actor row locked through list/count/detail.                                  | #288: verify exact merged CI and accept stale-actor and concurrent moderation regressions; see R3 implementation note below.                                                            |
| R4  | Target/current mismatch confirmed; migration and deny-by-default compatibility plan documented in [Admin capability transition](admin-capability-transition.md).                            | Await explicit owner approval of migration scope or documented deferral. #288 stays open until R4 disposition and R5 acceptance; no runtime privilege change in this PR.                |
| R5  | Explicit denial examples and targeted tests exist; exhaustive endpoint × actor × foreign object fuzzing and final reviewed-revision CI are not evidenced here.                              | #288: verify risk-based negative matrix (foreign ID, wrong initiator, stale capability, state, Admin isolation), reconcile remaining rows, review exact CI and record closure decision. |

Separate release gates remain open: #290 sensitive Admin step-up MFA;
#293 suspend/reactivate/session revocation operator workflow; #948
deletion confirmation across MFA rollout states; #351 staging restore;
#352 Beta readiness. #361 and #289 are already closed; do not duplicate
their completed scopes or infer deployment acceptance from issue status.
The current model is not a new security engine. **Keep #288 open** until
R1–R5 have explicit evidence or approved disposition. Revisit the scoped
AAR15 acceptance only if the implementation or risk scope changes.

## Historical implementation notes

The following sections describe bounded merged changes chronologically.
Phrases such as "separate follow-up" describe the state when that slice
was delivered; use the consolidated matrix and R1–R5 above for the current
acceptance status.

## Atomic exercise management writes (#288)

`PATCH /exercises/:id` and `DELETE /exercises/:id` retain their existing
object ownership/source predicates: foreign custom exercises return `404`,
while a non-admin attempting to modify a global exercise receives `403`.
After the initial read and validation, the repository now runs each mutation
in a transaction with a fresh account capability check **under the same
User/Profile row locks** used by exercise creation. Moderation, account
suspension, and role promotion/demotion must serialize before or after the
actual UPDATE/soft archive, rather than granting writes based on a stale
session role.

Former trainers retain Athlete access to **their own** trainer/custom
exercises after Trainer approval revocation; a suspended account or one
promoted to Admin cannot use a stale Athlete session to write personal data.
No extra private-catalog visibility, migrations, endpoints, or response-shape
changes are introduced. A PostgreSQL integration regression holds an
uncommitted Admin demotion and asserts that both UPDATE and archive are
denied without any mutation.

## Atomic training program set writes (#288)

Draft set creation, update, deletion and reorder retain the service-level
editable-draft and owner checks. The repository now also uses the existing
Accounts write-capability contract inside each write transaction, before
the conditional version update. Current Trainer eligibility is checked under
User/Profile row locks, and the draft predicate includes its Trainer owner.
Reorder additionally proves the workout/exercise ancestry before directly
updating child positions. The existing two-phase ordering, nested mutation
constraints, HTTP contract and schema are unchanged.

The PostgreSQL regression
`test/integration/training-programs/training-program-set-capability.integration.e2e-spec.ts`
covers a permitted edit, all four denied writes after revocation, foreign
ancestry, and an edit whose positive preflight races an uncommitted revocation.
The denied writes preserve the original set data and draft timestamp.
This is one bounded #288 slice; exercise update/delete/reorder, workout edits,
publication and the remaining permission-matrix review are not accepted by
this change.

## Atomic training program exercise management writes (#288)

Exercise addition to a draft already uses the Accounts transaction-locked
Trainer capability check. Exercise update, removal and reorder now use
the same check before the owned draft write. The conditional version
update includes the Trainer owner, and reorder proves that the workout
belongs to the selected draft before changing child positions.
The service-level capability, editable-draft and nested ownership checks
remain in place. Existing snapshots, ordering semantics, error mapping,
HTTP contracts and schema remain unchanged.

The PostgreSQL regression
`test/integration/training-programs/training-program-exercise-capability.integration.e2e-spec.ts`
covers denied mutations after revocation, foreign owner and workout
ancestry, authorized reorder, and concurrent revocation after a positive
service preflight. It checks that denied writes preserve the draft and
its children. The publication integrity regression still rejects changes
to published versions. Workout editing, publication authorization and
the broader permission matrix remain separate review slices of #288.

## Atomic training program workout writes (#288)

Draft workout creation, update and deletion now use the existing Accounts
write-capability check under User/Profile row locks before the nested
version mutation. The conditional draft update includes the Trainer owner;
the existing nested update/delete scopes retain workout ancestry. Service
preflight, week-duration validation and nested data semantics are unchanged.
A disconnected nested delete (Prisma P2017) maps to the same conflict as
a missing draft (P2025). The HTTP contract and schema remain unchanged.

The PostgreSQL regression
`test/integration/training-programs/training-program-workout-capability.integration.e2e-spec.ts`
covers all three denied mutations after Trainer revocation, foreign owners
and workout IDs, successful owned writes and concurrent revocation after
positive preflight. It verifies that denied writes preserve the draft and
its nested exercises and sets. Together with the prior exercise and set
slices, this covers transaction-locked Trainer capability for the nested
draft editing operations. Program lifecycle/publication, assignment and
other permission-matrix operations remain independently reviewable.

## Atomic training program creation and archive (#288)

Initial program/draft creation and program archival now use the existing
Accounts write-capability check inside the write transaction. The User
and TrainerProfile locks serialize both operations with Trainer capability
revocation. Archival retains the owned, non-archived program predicate;
initial creation retains the atomic nested first-draft write. Unused
generic repository create/update methods have been removed so these
operations have explicit, protected write entrypoints.

The PostgreSQL regression
`test/integration/training-programs/training-program-crud-capability.integration.e2e-spec.ts`
covers successful creation and archival, foreign owner rejection,
duplicate archive rejection, denied writes after revocation and concurrent
revocation after a positive service preflight for both operations.
Denied mutations preserve the program and its initial draft.
Version cloning, draft metadata changes, publication, assignment and
archive-versus-edit state races remain separate review slices of #288.

## Atomic creation of the next training program draft (#288)

Cloning the latest published version now acquires the existing Accounts
Trainer capability lock before the parent program row lock. The parent
lock includes the owner and non-archived predicates. Existing draft
uniqueness, snapshot copying and publication/version numbering remain
unchanged. The service passes the authenticated actor ID to the command.
The real AppModule lifecycle suite covers denied foreign and revoked
Trainer clones, an authorized clone, archived and duplicate draft
rejection, and concurrent revocation after a positive service preflight.
Draft metadata editing, publication and assignment remain separate #288
review slices.

## Atomic training program draft metadata writes (#288)

Draft title, description and duration changes recheck Trainer capability
under the Accounts User/Profile locks in the write transaction. The final
update requires an owned, non-archived program and a draft version. Numeric
duration changes still lock the version before checking scheduled workout
weeks. The PostgreSQL lifecycle suite covers permitted edits, foreign and
archived program rejection, and revocation after a positive preflight.
Publication and assignment remain separate #288 review slices.

## Atomic training program publication (#288)

Publication repeats the Trainer capability check under the Accounts
User/Profile locks before taking the draft lock. The draft must belong to
the authenticated Trainer, and the final program update requires the
same owner and a non-archived program. Locked draft-content validation
and exercise availability checks remain in the publication transaction.
PostgreSQL tests cover foreign ownership and concurrent revocation after
positive service preflight. Assignment and the broader matrix remain
separate #288 review slices.

## Active-account checks for training program assignments (#288)

Assignment creation requires both the Trainer and Athlete accounts to be
active when persisted capabilities are read under the participant locks.
Trainer-side cancellation requires an active Trainer under its account
lock. Athlete-side completion requires an active Athlete under the joint
assignment and account lock. PostgreSQL coverage verifies that a suspension
committed while completion waits on the account lock leaves the assignment
active and its completion timestamp empty.

## Active-account checks for assignment reads (#288)

Both assignment read predicates require the requesting participant's account
to be active. The rule applies to Athlete and Trainer list rows, pagination
totals, full details and the restricted history fallback. An active participant
retains access under the existing ownership and relationship rules when the
other account is suspended. An active Trainer whose approval was revoked
retains the existing restricted history view.

## Current Trainer capability for owned program reads (#288)

The Trainer program list and direct program detail apply ownership and the
current active Trainer predicate in the database query, in addition to
the existing service preflight. The list applies the same filter to rows
and pagination totals. A revocation between preflight and query yields
an empty list or a not-found detail, rather than returning private data.
The existing active-profile and legacy profile-less Trainer semantics are
preserved, with suspended, deleted and Admin accounts excluded.
Version-specific reads are a separate follow-up; assignment history rules
and write-time locks are unchanged.

## Current Trainer capability for version reads (#288)

The Trainer version list, published version cursor list and version detail
repeat the current owner and active Trainer predicate in the version query.
The publication preflight uses the same predicate for its version lookup.
The initial program access check, ordering, cursor behavior, assignment
history and transaction-time write locks remain unchanged. A revocation
between the program lookup and version query returns no rows or not found.

## Current Trainer capability for draft editor preflight (#288)

The editor checks the current active owner in both the parent program lookup
and the compact version tree lookup used by workout, exercise and set edits.
The next-draft existence check also requires the current active owner, so an
approval revoked after the parent check cannot expose draft existence.
Initial denial, archived/published conflict handling for authorized owners,
and transaction-time write locks remain unchanged. PostgreSQL coverage
exercises revocation at both editor read boundaries and during clone preflight.

## Active participant checks for relationship reads (#288)

The relationship list (including pagination totals), full contact detail
and restricted trainer history require the requesting account to be active,
non-deleted and non-Admin at query time. Trainer-only lists additionally
require current Trainer approval. The general participant list and restricted
cleanup/history remain available to an active participant after Trainer
approval is revoked; athlete-owned history remains unchanged. A suspension
committed after preflight but before the read yields an empty list or
not found. Dashboard aggregates and invitation mutations are separate slices.

## Active account checks for Trainer Dashboard metrics (#288)

Overview counts and individual client progress share one live relationship
predicate requiring current Trainer approval and active, non-deleted,
non-Admin accounts on both sides. Every aggregate and client lookup applies
the same scope, so suspension or revocation after the preflight returns
zero overview counts or indistinguishable not found for client progress.
The existing three-query bounds, time window, tenant ownership and
relationship history rules remain unchanged. This affects dashboard
visibility only; no relationship, assignment or workout is modified.

## Transaction-scoped invitation eligibility (#288)

Invitation creation and acceptance share a transaction-scoped participant
check: lock both account rows in stable ID order, then the existing Trainer
profile, and read only active, non-deleted accounts with the required
capabilities. Acceptance first locks the pending relationship to serialize
competing transitions. A suspension or revocation committed before the
account/profile locks are acquired prevents the write and its outbox event.
Decline, cancellation and termination are separate cleanup operations and
are not changed here.

## Transaction-scoped relationship cleanup actor (#288)

Decline and cancellation lock the pending relationship and verify the
actual initiator/recipient and current active participant before writing.
Termination locks the relationship and active assignments before checking
the requesting account under a row lock. A suspended, deleted or Admin
actor cannot mutate state or emit transition events. An active former
Trainer may still close a relationship without current Trainer approval;
the counterpart does not need to remain eligible for cleanup.
Trainer-side results retain the restricted projection. Assignment and
exercise cleanup remain in the existing atomic termination transaction.

## Current requester checks for relationship-derived exercise access (#288)

The relationship exercise-context queries require the requesting account to
be active, non-deleted and non-Admin, with current Trainer approval for
trainer-side access. The final cross-account exercise visibility predicates
repeat the corresponding requester checks along with the existing active
relationship and explicit grant predicates, so a stale context cannot
restore access after suspension or revocation. Existing collaboration
rights of an active athlete are not removed solely because their trainer
is suspended or revoked. Self-owned exercise and historical workout
semantics are unchanged.

## Current account checks for owned exercise reads (#288)

Owned Athlete and Trainer custom exercises require the owner's account to
remain active, non-deleted and non-Admin in the final visibility predicate.
The same predicate applies to catalog list rows, pagination totals, detail
and workout exercise selection. Active former Trainers retain their own
custom exercises after approval revocation; stale sessions of suspended
or promoted Admin accounts cannot reveal them. Public catalog visibility,
cross-account collaboration rules, and transaction-scoped write checks
remain unchanged.

## Current owner checks for exercise sharing management (#288)

Grant and revoke require the owner to remain active, non-deleted and
non-Admin under an account row lock until the grant write commits.
The lock uses FOR SHARE SKIP LOCKED after the existing resource locks:
account contention denies the operation rather than adding a reverse
blocking dependency to account-first exercise/workout writes.
Inaccessible or contended owner operations return the existing not-found
result. The list query repeats ownership, archive and active-account
conditions in its final grant query. Existing HTTP role selection and
recipient eligibility policy are unchanged; revoke remains idempotent
and can clean up grants to a former trainer.

## Current recipient and owner capabilities for exercise sharing (#288)

The sharing service checks current Athlete capability rather than the legacy
session role. Active legacy Trainers can manage their own Athlete exercises;
foreign resources return 404, and accounts without Athlete capability cannot
manage sharing. Grant additionally locks the current recipient account and
existing TrainerProfile without waiting on contested rows, then derives
Trainer capability from the locked state. A skipped existing profile is
never treated as legacy profile-less approval. Denials use the existing
relationship-conflict result. Existing grants remain visible to their owner
for cleanup and can be revoked even when recipient approval is absent.

## Current account checks for personal workout reads (#288)

Personal full and summary lists, pagination totals, detail and completed
export require a current active, non-deleted, non-Admin Athlete account
in the SQL predicate after the existing capability preflight. Idempotency
metadata and replay detail are scoped by the same owner predicate.
Legacy Trainers retain personal workout history while eligible as Athletes.
A suspension or Admin promotion between preflight and query yields empty
lists or a not-found detail/export; existing write-time authorization is
unchanged. This is a bounded follow-up, not final #288 acceptance.

## Transaction-scoped invitation recipient (#288)

Acceptance now carries the authenticated actor ID into the repository.
The locked pending relationship must contain that actor as the recipient,
not the initiator; an invalid initiator or foreign actor fails closed
before participant locks, status changes or outbox publication.
The existing participant eligibility checks, conditional update and
transactional notification remain in place. Both invitation directions
are covered by repository and PostgreSQL regressions. Existing service
preflight and HTTP contract are unchanged.

## R1 — current Athlete capability for remaining workout writes (#288)

Program-based creation and start now repeat current persisted Athlete
authorization inside the existing transaction after resource locks,
before inserting a workout or updating any assignment/workout timestamp.
The existing Accounts capability contract supports nonblocking
`SKIP LOCKED` acquisition for these resource-first paths: contested
User/Profile locks deny the write rather than wait in reverse order;
a skipped existing profile never becomes a legacy profile-less Trainer.
Completion takes the existing blocking account lock before the workout
lock, matching set/edit writes. Public request/response shapes and
ownership/state rules are unchanged. Contended resource-first operations
use the existing not-found response for unavailable accounts; Admin
promotion denies with Forbidden. Regression evidence covers denial
after positive preflight and no partial assignment/workout changes.
R1 is implemented subject to exact merged CI and acceptance review;
R2–R5 remain open.

## R2 — capability parity for exercise collaboration and private program library (#288)

The Athlete and legacy Trainer branches now share one visibility predicate.
Current non-Admin Athlete eligibility and active relationships authorize
Athlete-side collaboration; current Trainer approval plus an explicit
unrevoked grant and ACTIVE relationship authorize Trainer-side sharing.
A former Trainer retains Athlete-side collaboration and owned exercises,
but not Trainer-side grants. Guest and Admin reads remain global-only.
Creation source defaults, explicit scopes, history and cleanup do not change.

Program library selection retains the live Trainer preflight for all
sources, and private Trainer-custom selection additionally repeats current
Trainer ownership/eligibility in SQL. GLOBAL is intentionally public;
the actual program draft write still has transaction-scoped Trainer
authorization. No private Athlete or foreign Trainer library expansion.
PostgreSQL tests cover dual-role parity, revocation, relationship
termination and moderation after a positive library preflight.

R2 is implemented subject to exact merged CI and acceptance review.
R3–R5 remain open.

## R3 — current operator authorization for privileged directory reads (#288)

The Admin service still checks the authenticated actor and configured
operator allowlist before persistence. It forwards that actor ID to
the two bounded directory queries. Each read transaction locks the
current active, non-deleted ADMIN account with FOR SHARE before any
target data or count is selected, and retains the lock through completion.
Concurrent suspension, deletion or role changes serialize with the
read; an ineligible operator gets Forbidden without target disclosure.
No target row locks, new role grants, additional directory fields or
HTTP/session changes. List and count remain separate statements, not a
new snapshot consistency guarantee. Session and MFA gates remain
independent. R3 is implemented subject to merged CI and acceptance;
R4 and R5 remain open.

## R4 — Admin capability model transition decision record

[R4 transition proposal](admin-capability-transition.md) reconciles the
approved single-identity target (#288/#380, ADR-005) with the current
exclusive legacy Admin role and transitional operator allowlist. It records
the security boundary inventory, additive migration sequence, cross-product
acceptance tests, rollback strategy and existing issue ownership.
No new membership, permission grant, API or account migration is delivered
by this documentation slice. The owner must explicitly accept the migration
scope (including existing Admin accounts' Athlete eligibility) or approve
a bounded deferral. R4 is not accepted yet; R5 remains open.

## R4a–R4b.1 — additive AdminMembership storage

Owner approved the staged R4 direction. The first storage slice creates a
separate membership with constrained lifecycle and non-authorizing legacy
inventory; current runtime authorization and effective permissions do not
change. See [R4 transition](admin-capability-transition.md) for pending
operator reconciliation, bootstrap, permission mapping and subsequent
migration gates. R4 and R5 remain open.

## R4b.2 — legacy operator reconciliation (read-only)

The offline reconciliation command compares current legacy accounts,
membership inventory and the validated operator configuration. It produces
only a proposed mapping, blocker list and deterministic review fingerprint
inside a database-enforced read-only transaction. The [R4 transition plan](admin-capability-transition.md)
documents the first-operator bootstrap approval gate. The actual bootstrap
receipt and activation transaction remain a separate slice; no effective
permission or database row is changed by this command.

## R4b.3 — atomic first Super Admin bootstrap

The offline bootstrap primitive verifies the reviewed fingerprint under
maintenance-only transaction locks and records a singleton immutable
approval receipt together with the first membership. Normal grants
retain the distinct-grantor invariant; the bootstrap origin is constrained
to the matching receipt. See [R4 transition](admin-capability-transition.md).
No live activation or runtime permission change; remaining mapping,
reader, session migration and acceptance gates are open.

## R4c — current staff membership reader (shadow only)

The Accounts boundary exports ADMIN_MEMBERSHIP_READER. It denies absent,
pending, revoked or ineligible identities without legacy fallback;
transaction checks hold User and membership row locks. The diagnostic
shadow comparison identifies permission differences without unioning
authority or changing any endpoint. See [R4 transition](admin-capability-transition.md)
for the provisional compatibility map and lock-order contract.
R4d–R4g and R5 remain open.

## R4d.1 — Admin Auth shadow integration

An opt-in, default-off diagnostic now compares current legacy and
persisted permission models at verified Admin credential/session
boundaries. Bounded concurrent admission and redacted count-only logs;
no union, no new permission authority or MFA/session behavior change.
See [R4 transition](admin-capability-transition.md). Actual staging
observations and the coordinated authority migration remain pending.

## R4d.2a — persisted permission primitives

Canonical explicit staff permission map, reused by diagnostic comparison
and current/transaction-scoped Accounts permission checks. Deny on unknown
or malformed requirements and missing, inactive, revoked or contested
membership; no legacy fallback in persisted checks. Existing endpoint
authority remains legacy until the coordinated session, MFA, guard,
resource and operational gates. See [R4 transition](admin-capability-transition.md).

## R4d.2b — persisted Admin session fence

A database-rotated membership sessionEpoch and distinct membership-v2
Admin TOTP provenance bind future sessions to current persisted authority.
A private Auth transaction boundary locks active owner, membership and
exact session, verifies expiry, credential fence, confirmed factor and
all permissions without legacy fallback. No new session is issued or
accepted by a live route in this slice. See
[R4 transition](admin-capability-transition.md) for the remaining MFA,
cookie, guard and operational cutover requirements.

## R4d.2c.1 — pending session contract

Pure membership-v2 pending metadata classifier and exact owner/session/
epoch query scope; pending records cannot authorize verified Admin
routes. No runtime caller, session issuance, rotation or authority
change. Remaining MFA integration and operational gates stay open.
