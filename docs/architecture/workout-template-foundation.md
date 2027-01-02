# Workout template foundation (#301)

Implementation scope: additive persistence and pure ownership/state policy.
The library is independent of TrainingProgramVersion and Workout. Athlete
and Trainer clients will use the same server-side models and owner identity.
The initial increment (#301) added persistence. The shared folder and template APIs below implement #302; the frontend editor is not yet implemented.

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

## Shared folder API (#302, increment 1)

The authenticated shared adapter exposes these owner-scoped routes under
both `/v1/template-folders` and the neutral compatibility path:

| Method | Path suffix | Behavior                                           |
| ------ | ----------- | -------------------------------------------------- |
| GET    | /           | Paginated list, status active/archived/all         |
| POST   | /           | Create with a trimmed name, append active position |
| GET    | /:id        | Read an owned folder, including archive            |
| PATCH  | /:id        | Rename an active folder                            |
| DELETE | /:id        | Archive only when no active templates remain       |
| PATCH  | /reorder    | Exact permutation of every active folder           |

Default listing is active, page 1, limit 20; maximum limit is 100 and page
is bounded to 10,000. At most 100 active folders per owner. Archived rows
remain readable and do not count toward that cap. Results expose no owner
ID or private nested data. Reads are no-store; cookie and bearer clients
use the same authenticated account. The repository checks current account
capability and reads owner-scoped rows in one Repeatable Read snapshot,
including pagination and detail. This is snapshot consistency, not a lock
that prevents revocation after the snapshot is established. All writes acquire
the existing Account lock before accessing folder rows; no user-supplied
owner or role is accepted.

Reorder requires both expectedIds (the current ordered active list) and
folderIds (the desired exact permutation). Stale order returns 409;
invalid permutation returns 400. Positions are moved to noncolliding
temporary values and then compacted in one transaction. No retry occurs
after conflicts. Foreign/missing folders return the same 404, archived
writes or nonempty archive requests return 409. Future template create,
move and archive operations must acquire the same owner lock and check
folder state, so folder archival cannot race with template placement.

Template content CRUD is implemented in the second increment below.

## Shared workout template API (#302, increment 2)

Both neutral and v1 paths expose the following authenticated operations
under `/workout-templates`:

| Method | Path suffix | Behavior                                        |
| ------ | ----------- | ----------------------------------------------- |
| GET    | /           | Paginated summaries in root or owned folder     |
| POST   | /           | Create a complete template                      |
| GET    | /:id        | Read full ordered content and revision          |
| PATCH  | /:id        | Replace title, notes and complete prescription  |
| PATCH  | /:id/move   | Move to an active owned folder or root          |
| POST   | /:id/clone  | Copy active template with new nested identities |
| DELETE | /:id        | Archive with expectedRevision query parameter   |
| PATCH  | /reorder    | Exact active-list permutation                   |

List defaults and page bounds match folders. Omit folderId to list the
root; provide an owned folder ID to list that folder. Each root or folder
list is limited to 100 active templates. A template contains at most 40
exercises, 50 sets per exercise and 200 sets total (the total is checked
by the repository before nested writes). Empty prescriptions are allowed
as drafts. List summaries exclude nested content; detail reads the
canonical ordered snapshot under repeatable read. Both listing and detail
check current persisted account capability within that same snapshot before
reading folder or template rows.

Create and update accept catalog IDs, ordered sets and notes, not owner
IDs, exercise snapshots, actual performance, positions or child IDs.
Only current global and owner-created nonarchived exercises are eligible.
The transaction acquires the same Account lock used for folder mutations,
then locks referenced exercise rows in stable ID order and uses the
existing visibility predicate and minimal exercise selector. Snapshot
names/types are server-derived. Cloning rechecks eligibility and preserves
the saved snapshots and exact decimal prescriptions with fresh IDs.

Update, move, clone and archive require the SHA-256 revision returned
from detail or the previous mutation. Compare against the locked current
projection, including nested values, order and IDs; stale writes return 409. Full content replacement deletes/recreates private nested rows in
one transaction. Child IDs are deliberately not stable across replacement;
the top-level template ID is stable. Future application must copy content,
not reference these mutable child IDs. A no-op replacement may still
produce a new revision. Reorder uses expectedIds and templateIds and
collision-free temporary positions, just like folders. Move and clone
append to the destination. Missing or foreign templates/folders are
indistinguishable 404s, archived writes and stale revisions return 409.
Unavailable exercises and invalid input return 400. No automatic retries.

The API does not support shared relationship-scoped exercise references,
unarchive, permanent deletion or cross-device local drafts. Existing Workout history is not modified.
No migration or dependency change is required for this increment.

## Create Workout from a template (#303)

POST `/v1/workouts/from-template` (also the neutral compatibility path)
accepts templateId, expectedRevision, and optional scheduledAt. An
Idempotency-Key of 8–128 URL-safe ASCII characters is required for this
new operation. The existing manual and program creation contracts remain
unchanged. The key is scoped to the athlete and the request fingerprint
includes the distinct from-template operation, template ID, revision and
scheduledAt. Replaying the exact request returns the current representation
of its original workout, even if the source was subsequently changed or
archived. Reusing a key with different intent returns 409.

The transaction locks the current eligible account before reading its
owned template, reconciling a possible concurrent keyed winner first.
Template CRUD uses the same owner lock. Missing or foreign sources
return 404; archived or stale revisions return 409 for new applications.
The source must have at least one exercise and every exercise must have
at least one set, within the template limits. Exercise references are
locked in stable order and their current global/own availability is
rechecked before creating the Workout. Invalid or unavailable
prescriptions return 400.

One nested insert copies title, notes, ordered exercise name/type
snapshots, planned set targets and notes, with new Workout and child IDs.
The new workout is PLANNED with no actual results or program linkage.
There is no foreign key to the mutable template. Later template changes
cannot mutate existing Workout history. Assignment-based template
application and user-facing controls are separate follow-ups.

## Relationship-scoped sharing foundation (#304, increment 1)

This increment adds dormant persistence and a pure policy contract only.
No endpoint, service provider or existing source reader uses the share
receipt to authorize cross-account access. Personal library and Workout
creation remain owner-only. #304 remains open.

A WorkoutTemplateShare records one trainer-issued grant to one athlete
through one exact TrainerAthleteRelationship, pinned to a reviewed
canonical template revision. Composite foreign keys enforce that the
template belongs to the recorded trainer and that both participants
match the recorded relationship. A partial unique index permits one
unrevoked receipt per template/relationship; historical revoked receipts
are retained. Regrant requires a new receipt after explicit revocation of
the prior open receipt. A new relationship ID never inherits an old grant.
The DB checks distinct participants, canonical lowercase SHA-256 revision,
and paired revocation timestamp/participant (not earlier than grant).
The receipt records issuance and explicit revocation metadata; it is not
a complete access/application audit log. No hard-delete/unrevoke API is
planned. Referential restrictions protect receipt parents from hard
deletion; ordinary account soft deletion remains unchanged.

### Authorization contract for the next increment

| Intent     | Required current scope                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grant      | Ordinary eligible Trainer, owned active template, exact reviewed revision, active exact relationship, eligible athlete and shareable prescription                                |
| Read/apply | Exact recipient with ordinary capability, current eligible Trainer, exact active relationship, unrevoked receipt, same owned active template revision and shareable prescription |
| Revoke     | Either ordinary eligible participant, own unrevoked receipt; relationship need not still be active and Trainer approval is not required to revoke                                |

All other actors are denied, including unrelated trainers and ordinary
Admin sessions. Source content reads must not reveal missing/foreign or
inaccessible grants via distinguishable response bodies. The grant does
not extend to folders, other templates, athlete-private catalog entries,
template mutation or other athlete data. A shareable prescription must
be complete and bounded, with current nonarchived GLOBAL or that
Trainer's TRAINER_CUSTOM exercises; do not implicitly disclose
ATHLETE_CUSTOM exercises. Current catalog and account checks are required
even for a matching receipt.

A grant pins the existing full template revision (including ordering and
metadata); subsequent source changes invalidate access. Before activating
the APIs, integrate explicit invalidation/revocation on source mutation
so an old grant cannot revive if a projection later matches again.
Relationship termination denies access using the exact relationship ID,
regardless of whether a historical receipt has an explicit revocation
timestamp. Loss of account or Trainer capability denies effective access;
the next increment must decide and test whether restoring capability may
resume a still-unrevoked grant or requires a fresh grant. Do not treat
the receipt's null revokedAt as a sufficient authorization decision.

### Transaction and activation gates

Future grant/revoke/read/apply adapters must use current persisted
capabilities and scoped rows, not session role claims. Reuse the existing
owner write lock for template state and serialize with catalog archive,
relationship termination and revocation. Explicitly analyze lock order
against the existing relationship-first termination/assignment paths;
avoid waiting for an account lock while holding a resource lock needed
by a writer already holding that account. Use deterministic ordering
and existing fail-closed contested-lock patterns where necessary.
Re-read authoritative rows under locks before granting or applying.
The policy itself does not implement locking or enforce database-level
state transitions. Database integrity tests alone are not authorization
or concurrency acceptance.

The future shared application path must reuse Workout idempotency and
copy independent snapshots. Revocation must not modify already created
Workouts. Same-key replay is scoped to the eligible Workout owner and
must not return new source content. Audit grant/revoke and application
actions without exposing notes or unrelated personal data. Before public
activation, review #288 permission matrix residual gates, test concurrent
grant/apply versus revocation/termination/archive/capability loss, and
verify owner-only endpoint regressions. No release approval in this PR.

## Shared grant and revocation API (#304, increment 2)

The shared authenticated adapter now exposes receipt management under
both the neutral and v1 paths. These routes do not return a template's
content or permit a recipient to apply a grant.

| Method | Path                 | Behavior                                                                              |
| ------ | -------------------- | ------------------------------------------------------------------------------------- |
| POST   | /template-shares     | Issue a grant for an owned active template, active relationship and reviewed revision |
| GET    | /template-shares     | Paginated issued or received receipt metadata                                         |
| DELETE | /template-shares/:id | Revoke an owned participant receipt                                                   |

The create DTO accepts only templateId, relationshipId and
expectedRevision. The authenticated actor and authoritative relationship
determine both participant IDs. Each template may have at most 100
unrevoked receipts. Duplicate open grants return 409, not silent
replacement. List requires direction (issued/received) and uses page 1,
limit 20 by default (maximum 100, page bounded to 10,000). It includes
revoked and historical receipts, never nested content, names or notes.
An unrevoked receipt does not imply effective authorization. Receipt
metadata may remain visible to an eligible participant after the
relationship ends. Both participants may revoke; repeat revocation
returns the preserved original receipt, never overwrites its audit.

Grant uses the existing Account capability reader inside the transaction,
locks both participants in deterministic ID order using the existing
skip-locked contract, then locks referenced exercise rows in sorted
order and the exact active relationship using FOR SHARE SKIP LOCKED.
A contested or missing account fails closed; a contested relationship
returns 409 and a contested/unavailable catalog reference returns 400.
No retry or authorization fallback. This avoids reverse blocking waits
against relationship-first and catalog-first paths. It does not change
existing account, relationship or catalog locking contracts. The trainer
must still have current ordinary Trainer capability and the athlete
ordinary Athlete capability. Own active template and exact revision,
complete bounded content, current GLOBAL or owned TRAINER_CUSTOM
references are checked before receipt insertion.

Content replacement, actual move, archive and non-no-op reorder revoke
all affected open receipts under the same owner lock in the same
transaction before source writes. Failed mutations roll back revocation.
Cloning does not copy receipts. No-op move/reorder does not revoke.
A reorder that rewrites all positions invalidates all rewritten rows,
even when an individual row's final position stays the same. The
revocation actor is the owner for source-driven invalidation; the
receipt records actor/time but does not distinguish automatic source
invalidation from manual revocation. A reasoned application audit
remains a follow-up. New grants require a fresh reviewed revision and
receipt ID. Already created Workouts are unaffected.

Recipient content access and application remain disabled; the personal
template endpoints are unchanged and owner-only. The next increment must
implement exact-relationship, current-capability and source/catalog
checks under transaction locks for read/application and verify
revocation races. Decide restoration behavior for unrevoked receipts
after a temporary capability loss or catalog suspension before enabling
content access. Terminated relationships cannot carry grants into a
new relationship ID. #288 acceptance remains a release gate; this
increment does not authorize general cross-account content reads.

## Recipient content and application (#304, increment 3)

The recipient can read the exact reviewed prescription using
`GET /v1/template-shares/:id/content` and create an independent planned
Workout using `POST /v1/workouts/from-shared-template`. Both have neutral
compatibility paths. Content exposes only shareId, revision, title, notes
and ordered exercises/sets. Folder IDs, library positions and unrelated
Trainer metadata are excluded. The owner-only template detail endpoint
is unchanged.

Application accepts shareId, expectedRevision and optional scheduledAt,
with a required Idempotency-Key. The distinct from-shared-template
fingerprint binds the exact intent. Existing keyed replay is scoped to
the current eligible Workout owner; after revocation, replay can return
that already created Workout but never new source content or a second
Workout. Different intent under the same key returns 409.

Both operations use one recipient-only source reader inside their
transaction. It rechecks both current ordinary participant capabilities,
the active exact relationship, source ownership, active state, full
revision, bounded complete prescription, catalog eligibility and
unrevoked receipt. It holds participant Account locks, sorted exercise
share locks, exact relationship share lock and receipt share lock through
commit. Application first serializes the recipient's existing Workout
idempotency check using the ordinary Account write lock; counterpart and
resource locks fail closed using SKIP LOCKED. Inaccessible, stale,
foreign, archived, ended or contested shares all return the same 404.
No broader catalog or template mutation authority is granted.

Temporary account or Trainer capability loss and temporary catalog
unavailability deny access. Restoring eligibility can resume an
unrevoked grant only if its exact relationship is still active and its
exact reviewed revision remains current. Explicit revocation, source
mutation and relationship replacement cannot revive old grants. This
matches current eligibility semantics rather than introducing permanent
revocation on moderation or catalog changes.

Application copies the saved title, notes, ordered exercise snapshots and
planned targets with fresh Workout and child IDs. It records a minimal
WorkoutTemplateApplication audit in the same transaction (Workout ID,
share ID, appliedAt). The referenced immutable receipt identifies the
reviewed revision and both parties. No prescription, token or retry key
is stored in the audit. There is no foreign key from the audit to Workout,
so future history deletion need not destroy the audit or be blocked by
it. The receipt remains restricted from hard deletion. There is no new
public audit query or failed-read audit in this increment. Existing
Workout history remains readable by its owner and independent of source
changes; starting a previously planned Workout still obeys the existing
catalog and relationship rules (including for Trainer custom exercises).

Migration is additive. Client interfaces, permission acceptance #288,
and staging acceptance remain separate. The original #304 was already
marked closed before this increment; this change implements its residual
recipient read/application and successful-application audit scope, not
release approval.

## Trainer template library (#366, increment 1)

Trainer Web exposes a protected, uncached library at
`/workspace/templates` with a navigation entry and Ukrainian/English
copy. The server first checks the current Trainer capability, then
loads owner-scoped versioned folder and template lists through the
existing cookie transport. The selected folder is checked by its own
detail route before its template list is fetched. Unexpected response
shape, missing/foreign folder, scope mismatch and authorization failure
fail closed; no partial private list is rendered on error.

Active folders load in one bounded list of at most 100 so reorder
always sends the complete expected and desired ID permutations.
Archived folders and active/archived template summaries use 20-item
pages. Root is represented by an omitted folder ID. Archived folders
remain readable, but have no mutation controls. Lists preserve filters
in the URL. Desktop has a folder sidebar and template list; narrow
screens stack the panels. The shared loading boundary provides the
loading state.

The folder manager uses the existing same-origin v1 API for creation,
rename, archive and adjacent-position reorder. The single-attempt
client lock prevents duplicate writes within the mounted manager.
Only canonical matching success responses are confirmed. After success,
conflict, access failure, rate limit or uncertain transport result,
further mutations are blocked until the user reloads/reconciles the
library. Validation errors may be corrected locally. There is no
automatic retry, client-provided owner or new API surface. The API
remains authoritative for empty-folder archive checks and concurrent
ordering. Rename/archive retain the existing backend semantics (no
expected revision for an individual folder rename). The browser does
not persist names or private data in local storage.

This increment is a read-only template summary list and full folder
manager, not a template editor or sharing UI. Template creation,
prescription editing, clone/move/archive/reorder, share management,
recipient application UI and feedback remain separate. No new API routes,
new dependency, migration, cutover or production release approval.
Folder/template list and detail reads use the existing bounded 60/minute
read preset, consistent with program navigation. Mutation limits and
authorization remain unchanged.

## Trainer template content editor (#366, increment 2)

The protected library links to a new-template route and an owned template
detail route. The server verifies current Trainer capability, validates
the selected active destination folder (for creation) or exact template
snapshot (for existing content), and obtains the current authenticated
account identity for catalog filtering. All reads use the existing
uncached versioned transport; inaccessible resources fail closed.

The editor keeps title, notes, ordered exercises and all set targets
locally until explicit save. It uses the shared Trainer exercise search
and existing Program Builder set validation, including decimal-comma
input. The client offers GLOBAL and owned TRAINER_CUSTOM catalog entries;
the backend remains authoritative. Repeated catalog exercises are
allowed, as in the template contract. Limits are 40 exercises, 50 sets
per exercise and 200 sets total. Incomplete templates may be saved;
sharing and application still require a complete prescription.

Creation sends one POST with the selected folder. Update sends one PATCH
with the exact reviewed revision and full replacement content. No owner
or persisted child identity is supplied by the client. A confirmed
canonical response must match the requested prescription and folder;
replacement child IDs and refreshed exercise snapshots are server-owned.
No-op updates are suppressed. Changing existing content revokes active
shares, with an explicit confirmation before save. The editor retains
local values and blocks retry on conflict or ambiguous transport loss;
reviewing the saved version requires a deliberate navigation. Authorization
failure hides private content. Ordinary unload and same-origin link
navigation warn about unsaved input; local edits are not persisted across
reloads and browser-history behavior is not fully guarded.

Archived templates are read-only. No new backend routes, dependencies,
schema or migration changes. Clone, move, archive and template-level
reorder UI, program-builder integration and share management remain
follow-ups. Unit and component tests cover projection, request boundaries,
local editing, conflict and authorization handling. Full browser
integration of the new editor is still an acceptance gate.

## Trainer template lifecycle (#366, increment 3)

The protected detail route links to a dedicated management page for active
templates. Separating this from the editor avoids competing mutations
against unsaved content. The page loads the current scoped snapshot and
complete bounded list of active owned folders. The root destination uses
null. Archived sources have no mutation controls.

Clone, move and archive use existing versioned API contracts, binding
the exact reviewed source revision. Clone accepts a new title and
destination, preserves the prescription and creates independent child
identities; it does not copy shares. Move and archive require explicit
confirmation of share invalidation. The response must match the
requested identity, destination, archive state, changed revision,
prescription and saved exercise names. Move/archive retain child IDs;
clone must return fresh ones. No-op move is suppressed. One request
is sent per action, with no retry. Ambiguous or conflicting outcomes
block writes until a fresh read. Successful lifecycle actions offer
the confirmed detail link instead of silently modifying the editor.
Authorization failures hide private content.

The library retains normal 20-item pagination. A dedicated order route
loads all active templates in the selected folder/root with a bound of
100 and rejects a partial or archived scope. The user stages adjacent
moves locally and confirms one PATCH with the complete expected and
desired ID permutations. A successful response must contain the exact
requested compact order and same scope. Concurrent prescription edits
are allowed by the existing order contract, which guards membership and
order rather than content revision. Reorder invalidates open shares on
all rewritten rows; the UI warns before saving. Conflict or ambiguous
transport loss preserves the proposed order and requires explicit
reload. The order screen guards browser unload and its back link;
other in-app navigation can discard an unsaved permutation.

No new API routes, dependencies or database changes. The real browser
scenario covers creation with an exercise/set, cloning its prescription,
reordering, archive read-only, moving to a folder, foreign management
denial and narrow viewport. Full editor-update browser acceptance and
staging approval remain separate. Program Builder integration and
share management UI are subsequent increments.

## Program Builder template import (#366, increment 4)

The draft schedule editor offers an on-demand picker of the current
trainer's active template folders and paginated templates. The existing
authenticated versioned same-origin transport is used for folder, list
and exact detail GETs. The selected template must match the requested
folder, be active, and contain at least one exercise and one set per
exercise. Source reads are cancellable and a late result after closing
or switching the selection cannot stage content. Failed reads clear
the private picker results.

Preview checks current catalog availability for every distinct exercise
in bounded groups of four. Only GLOBAL and owned TRAINER_CUSTOM exercises
are offered for import. The copy uses current exercise names because the
existing program-save service constructs authoritative snapshots.
The selected template is a reviewed copy, not a live reference; source
changes after review do not update staged program content.

Import creates a new local training day in an unoccupied week/day slot
within program duration, with fresh workout, exercise and set UUIDs.
It copies title, notes, exercise order, planned targets and set notes.
No template or share ID is persisted in the program. Existing days are
never replaced. The normal local structural planner, recovery opt-in,
discard and revision-guarded Save Draft workflow apply. No writes occur
during preview or import. The final Save Draft submits the existing
single atomic batch; the backend remains authoritative for permissions,
catalog eligibility, source-independent program state and conflicts.
A catalog change between preview and save may cause rejection or
unconfirmed canonical response, which follows existing reconciliation.

The existing batch ceiling of 50 commands (and 500 writes) is preserved.
One imported day uses one command plus one per exercise and set. An
oversized template, or a copy that exceeds the remaining staged batch
budget, is rejected as a whole; no partial import or automatic split.
This is intentional until a separately reviewed large-template import
contract exists. The picker does not support importing from received
shares, replacing a day, or exporting a day back to a template.

Unit/component coverage exercises copy independence, current catalog
names and eligibility, occupied slots, exact batch budget, scoped reads,
late-result cancellation and single-click staging. Full browser
acceptance of import/save remains unverified. No API route, schema,
dependency or migration changes.

## Trainer template sharing UI (increment 5)

The active, complete template detail links to a protected sharing
route. The server checks Trainer capability and loads the exact owned
template snapshot before reading client identities. It requests only
active trainer-scoped relationships, eight per page, verifies owner,
participant IDs and ordinary recipient identity, and re-reads the
selected relationship before displaying the grant control. Selection
must belong to the current page. Foreign, stale or malformed responses
fail closed. The preview shows the reviewed revision, ordered exercises,
set targets and notes; no catalog or relationship authority is extended.

One explicitly confirmed POST sends templateId, relationshipId and
expectedRevision only. A canonical 201 must confirm both participants,
the exact relationship, template and revision, and an unrevoked receipt.
Duplicate clicks are locked, and no automatic retries occur. Conflicts,
lost responses and other failures direct the user to issued-share
reconciliation. Backend capability, catalog, source-revision and
relationship checks remain authoritative.

The library links to a separate paginated issued-share journal, using
the existing direction=issued metadata route (20 rows per page).
Every receipt must belong to the authenticated trainer. The existing
API returns identifiers and audit dates, not historical display names;
the journal shows those IDs with links to the protected template and
client detail routes rather than performing unbounded enrichment.
An unrevoked receipt is labeled Not revoked, never proof of currently
effective access. Previously revoked receipts remain readable. The
trainer may explicitly revoke an unrevoked receipt via a single DELETE.
The canonical response must preserve immutable audit identity and
include a revocation timestamp; concurrent revoker identity is
preserved. Further writes are blocked after ambiguous failure until
reload. Revocation does not delete existing recipient Workout history.

No new backend route, dependency or migration. Unit/component tests and
a real Chromium/PostgreSQL scenario cover active-client selection,
foreign and pending relationship exclusion, grant, revocation,
reload and narrow viewport. This completes the five planned Trainer
template UI increments, not end-to-end release acceptance. Recipient
inbox/application UI, editor-update and program-import browser
acceptance, feedback and staging owner acceptance remain separate.

## Athlete received-template library and application

Athlete Web links from the Workout journal to a protected, paginated
received-share list at `/workouts/templates` and a detail route keyed by
share ID. Both routes check the live athlete capability and use uncached
cookie-forwarded versioned API reads. List rows must belong to the
current recipient. The metadata-only receipt list shows stable IDs,
grant dates and revocation state, not historical names or a guarantee of
effective access. Only unrevoked receipts offer the content link. The
detail endpoint remains authoritative for current receipt, relationship,
capability, source revision and catalog eligibility. Its bounded
prescription is projected and validated before rendering exercise
snapshots, ordered sets, notes and exact decimal targets.

Application requires explicit confirmation and sends a single same-origin
POST to the existing from-shared-template endpoint with the reviewed
shareId and expectedRevision. This increment creates an unscheduled
planned Workout; scheduling and subsequent edits use existing Workout
flows. A random Idempotency-Key is retained in sessionStorage before the
request, scoped by account, share and revision. No prescription,
credentials or token is stored. If storage cannot retain a valid key,
the write is not sent. A mounted form prevents concurrent duplicate
clicks. No automatic retries occur. Explicit retry after an uncertain
or rate-limited result, including after reload in the same tab, uses the
same key and body. A canonical success must identify an independent
Workout owned and created by the current actor. A replay can return
the current edited or started Workout rather than the original response.
On confirmed success the pending key is removed and the UI offers the
Workout link and invalidates existing Workout queries. Failed storage
cleanup safely retains the key. A later intentional application may
create another independent Workout.

This is not global deduplication across independently opened tabs or
devices. Pending keys are scoped to the tab/account, may survive sign-out
in that tab, and are lost when the tab/sessionStorage is discarded.
An inaccessible source cannot be reopened just to retry; review the
Workout journal after revocation or loss of access. Server-side keyed
replay and atomic application audit are unchanged. Authorization failure
hides prescription content, and HTTP 401 follows existing auth-failure
handling.

No new API routes, dependencies or migrations. Ukrainian and English
copy lives in the shared i18n catalog. Real Chromium/PostgreSQL acceptance
covers actual grant, recipient preview, loss of the committed response,
reload and same-key recovery, exactly one Workout and application audit,
revocation denial, preserved history and narrow viewport. Recipient
self-revocation UI, own-template management, Mobile parity, previous
editor/import browser acceptance, feedback and staging acceptance are
separate follow-ups.

## Athlete own-template library and folder management

The Workout journal has separate links to received templates and the
private owned library at `/workouts/my-templates`. Live athlete
capability is verified per protected route. Cookie-scoped versioned
reads load a bounded complete active folder list (100 maximum) or
paginated archived folders, the exact selected folder, and a 20-item
template page with independent active/archive filters. Invalid folder
identity, mismatched scope, malformed order or partial reads fail
closed. Foreign resources remain inaccessible through the existing API.

Folder creation, rename, archive and adjacent reorder use existing
versioned contracts and canonical response checks. Reordering sends the
complete reviewed active ID sequence and desired permutation. Archive
requires confirmation; the server remains authoritative for nonempty
folders. A mounted form locks duplicate writes and does not automatically
retry. Success, conflict or uncertainty blocks additional changes until
a fresh read; a confirmed change offers reload. Loss of authorization
hides private library rows. Folder rename/archive use the existing
non-revisioned API contract.

The owned detail route shares the validated prescription projection and
application presentation with received templates. Incomplete and archived
owned templates remain readable but cannot be applied. Complete active
templates can create independent unscheduled workouts using the existing
from-template route and exact reviewed revision. The per-tab pending
application key uses a separate own-template namespace; it never collides
with a received-template application. The same-key recovery, canonical
owned Workout confirmation, query invalidation and storage limitations
described above apply. No new backend route, schema, dependency or
migration.

This is the library/application increment, not the full owned-template
editor. Creating or editing template prescriptions, template-level
move/clone/archive/reorder UI, recipient self-revocation, Mobile parity
and release acceptance remain follow-ups. Unit/component tests cover
scope, complete order, mutation confirmation, own application, incomplete
and archived states. New owned-library real-browser acceptance is not
verified.

## Athlete own-template content editor

Protected new and edit routes are separate from the owned read-only
prescription review and application workflow. Creation validates the
exact active owned destination or root; editing loads the current owned
snapshot and redirects archived templates to read-only review.
The editor stages title, notes, ordered exercise rows and ordered set
targets locally. It reuses the Workout feature's approved exercise
catalog integration and filters candidates to active global and owned
custom exercises, including owned trainer-created exercises. Server
catalog eligibility remains authoritative. Decimal comma input is
supported, zero is distinct from null, and limits are 40 exercises,
50 sets per exercise and 200 sets total. Incomplete drafts may be
saved but cannot be applied.

One explicit save sends full content using the existing POST or
revision-guarded PATCH. No-op updates are suppressed, duplicate clicks
are locked and the response must confirm exact identity, folder,
revision and normalized prescription. Server-created child identities
and refreshed catalog snapshots are not editable request fields.
Editing warns that existing shares are revoked. A conflict or
unconfirmed outcome retains local values and blocks further writes
until explicit review; access loss hides the editor. Ordinary unload
and same-origin link navigation warn before discarding changes. Local
drafts are not persisted across reload or protected against every
browser-history navigation path.

No new backend route, dependency or migration. Unit/component tests
and a real Chromium/PostgreSQL test cover creation, decimal targets,
duplication, revision-guarded editing, stale revision rejection,
retained local edits and narrow viewport. Template-level move, clone,
archive and reorder are a separate next increment, rather than adding
competing mutation controls to an unsaved editor.

## Athlete template lifecycle and complete-folder ordering

Active owned template details link to a dedicated management route.
The route checks current athlete capability and loads the exact owned
snapshot, then all active owned destination folders (maximum 100).
Archived templates remain read-only. Clone creates an independent
prescription with fresh template, exercise and set identities; shares
are not copied. Move and archive preserve child identities. They
require confirmation of existing share invalidation. Each operation
uses the reviewed revision and a single request. Canonical responses
must confirm exact folder, archive state, changed revision, preserved
prescription (including saved names and types) and appropriate IDs.
A no-op move is suppressed. After success the confirmed result links
to its detail; conflict or uncertainty requires a fresh read. Lost
authorization hides private data.

The order route verifies the active destination (or root) and loads
the entire active sequence of up to 100 rows, independently of normal
library pagination. Adjacent moves stage a local permutation; explicit
save sends the original and requested ID sequences. The response must
confirm the complete compact order in the same folder. The existing
API protects membership and order rather than content revisions;
concurrent content edits are permitted. Rewritten rows invalidate
existing shares. Failed or uncertain saves retain the staged order
and block further writes until reload. The back link and browser
unload warn about unsaved changes; other in-app navigation can
discard them.

No new API, dependency or migration. This completes the planned
owned Athlete Web template lifecycle increment. Recipient
self-revocation, Mobile parity, remaining acceptance scenarios and
staging approval remain separate.

## Mobile received templates (increment 1)

Athlete-only Expo stack routes expose received-share pagination and
the exact received prescription from the Workout journal. The screens
use the existing authenticated scoped bearer client and account query
epoch fence. The API projection validates recipient identity, scope,
receipt state, ordered exercises/sets and bounded decimal targets.
Reads use only the versioned routes, never a fallback after denial.
List entries distinguish unrevoked receipts from actual access; the
content endpoint rechecks current access. Data is not shown from a
failed, fetching or offline query. Focus and reconnect trigger fresh
reads, with no background polling or persisted prescription cache.

Application requires explicit confirmation of the reviewed revision.
One POST uses the required Idempotency-Key header, a random UUID and
the exact share/revision pair. A process-local bounded attempt map
(100 unresolved intents) retains keys across navigation and sign-out
for the same account, share and revision; it never evicts an
unresolved attempt. A confirmed owned independent Workout clears the
key. No automatic retries, offline queue or persistent private data.
The scope is checked before sending and after receiving; an outdated
session cannot attach another account's token or publish a result.
The current Workout journal is invalidated on confirmed success.
The user can explicitly retry a lost response with the same key while
the process is alive. Restarting the app loses the keys; cross-device
or cross-process global deduplication is not guaranteed. At the
pending-intent limit review the Workout journal before restarting.
A revoked or otherwise inaccessible share cannot be reopened merely
to recover a previous response.

The native UI reuses existing UK/EN localized template messages and
theme primitives. No API, dependency or migration changes. Unit and
React Native renderer tests exercise scope, application, confirmation,
offline/denied content and navigation; they are not device-level
Maestro acceptance. Own mobile templates, persistent recovery design,
recipient self-revocation and Android/iOS device acceptance are
separate follow-ups.

## Mobile own-template library (increment 2)

Athlete-only routes expose owned folder and template lists, independent
active/archive filters and paginated archived folders. The active folder
sequence is complete (maximum 100) to support adjacent reorder.
Selected folders and template details are verified by exact identity;
foreign or malformed reads fail closed. Reads use the existing scoped
bearer client and account epoch. Offline, failed or refreshing queries
do not expose cached private content.

Folder creation, rename, archive and reorder use typed versioned
contracts, explicit archive confirmation and canonical response checks.
Writes are not automatically retried. Confirmed or ambiguous writes
block further writes on the mounted library until explicit reload.
Reorder sends both complete ID sequences. The existing server contract
remains authoritative for nonempty folders and concurrent changes.
No revision guard exists for folder rename/archive. Unconfirmed
folder creation is not idempotent across unmount or restart.

Own and received template detail screens share prescription review and
application UI. Owned incomplete and archived templates are read-only.
Application uses the exact reviewed revision and the appropriate
versioned endpoint; the existing process-local pending-intent map
separates own and received keys. Retry on a mounted review is limited
to the originally attempted revision. Process restart loses unresolved
keys. No offline writes, new dependencies, API or migrations.
Unit/native renderer and navigation contract tests cover the increment.
The own content editor, template-level lifecycle, recipient self-
revocation and physical device acceptance remain separate.

## Delivery sequence

1. #301: persistence, indexes, constraints and ownership policy.
2. #302: owner-scoped CRUD, bounded reads, clone, reorder, archive.
3. #303: atomic application to Workout with independent snapshots and the
   existing idempotency key/fingerprint semantics.
4. #304: relationship-scoped persistence/policy, grant/revoke metadata API,
   recipient read/application and successful-application audit.
5. #366: Trainer UI using the shared contracts; Athlete clients reuse them.

Changing a template must never change saved Workout history. The sharing
API manages receipts and grants narrow recipient access to the reviewed prescription. Migration is
forward-only and additive; review on staging before production deployment.
