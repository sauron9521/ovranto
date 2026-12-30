# OVRANTO Trainer Web

Independent **Trainer** Next.js 16 + React 19 application in the existing pnpm/Turborepo workspace. The M05 workspace now includes protected sign-in, live dashboard/client progress, published-version selection and explicit single-attempt assignment. It is not the finished trainer product or a production release.

## Current routes

| Route                                                         | Scope                                                             |
| ------------------------------------------------------------- | ----------------------------------------------------------------- |
| `/`                                                           | Public product status and login link                              |
| `/login`                                                      | Browser-session sign-in with live trainer capability verification |
| `/workspace`                                                  | Protected dashboard, client list and recent owned programs        |
| `/workspace/programs`                                         | Paginated owner-scoped program library and status filter          |
| `/workspace/programs/new`                                     | Explicit creation of an initial program draft                     |
| `/workspace/programs/[programId]`                             | Owner-scoped summary of the latest version                        |
| `/workspace/programs/[programId]/edit`                        | Focused three-pane draft editor                                   |
| `/workspace/programs/[programId]/settings`                    | Explicit draft metadata editing                                   |
| `/workspace/programs/[programId]/preview`                     | Saved draft preview and validation; archived read-only review     |
| `/workspace/programs/[programId]/versions`                    | Published history and draft link                                  |
| `/workspace/programs/[programId]/versions/[versionId]`        | Immutable published snapshot                                      |
| `/workspace/programs/[programId]/versions/[versionId]/assign` | Select client and explicitly assign version                       |
| `/workspace/clients/[relationId]`                             | Scoped client progress and assigned-program summaries             |
| `/workspace/clients/[relationId]/select-program`              | Published version selection and explicit assignment               |

The focused program editor is available in Trainer Web. Legacy trainer program editing remains in [Athlete Web](../athlete/README.md) until the controlled cutover in ADR-005; broader coaching workflows and deployment acceptance remain separate.

## Local development

Run from the monorepo root:

```bash
pnpm install --frozen-lockfile
pnpm dev:trainer
```

Open http://localhost:3004. Other local ports remain API 3001, Landing 3002, Admin 3003 and Athlete Web as configured. Set `OVRANTO_API_INTERNAL_URL` using `.env.example` only to a trusted server origin; never use `NEXT_PUBLIC_*` for an internal API URL. Legacy `GYM_API_INTERNAL_URL` is accepted during transition; configured aliases must agree.

```bash
pnpm --filter @ovranto/trainer lint
pnpm --filter @ovranto/trainer typecheck
pnpm --filter @ovranto/trainer test
pnpm --filter @ovranto/trainer build
```

## Trainer Dashboard — live client list and KPIs (#364)

The protected dynamic `/workspace` performs a fresh persisted Trainer capability
check before requesting private data. It then runs two independent, uncached
read models via the shared typed `@ovranto/api-client` transport:

- `GET /v1/trainer-athletes?scope=trainer&status=ACTIVE&limit=8&page=N`:
  bounded client list and pagination, where API SQL scopes active relationships
  to the trainer **before** COUNT/LIMIT/OFFSET. The uncached, same-cookie
  capability response establishes the verified current trainer ID before
  contact rows are fetched; legacy responses without the account header
  require `GET /v1/users/me`. Existing API callers are unchanged.
- `GET /v1/trainer-dashboard/overview` (backend #312, merged #473): three
  bounded PostgreSQL counts: active clients; active program assignments;
  **completed assigned-program** workouts in the last 30 days. Progress is
  _not_ all personal workouts, and program count is _not_ a number of templates.

Trainer Web retries an identity, relationship or dashboard read on the legacy URI once if the API explicitly reports the requested versioned route is missing.

The shared SSR transport accepts only a configured trusted origin, forwards
host-only session cookies to that origin only, rejects redirects, uses
`no-store` and a five-second timeout. An unauthenticated/forbidden response
from **either** read invalidates the whole private workspace even if the other
completed successfully (handles post-capability-check revocation). A malformed,
failed or unavailable overview displays an explicit unavailable state in each
KPI card; it never fabricates zeros. A true empty result shows numeric `0`.
A client list outage is isolated from an otherwise valid KPI overview.
The client list rejects inconsistent pagination metadata, excess rows, invalid
relationship IDs, foreign or mismatched participant IDs, self relationships,
duplicate relationship/athlete IDs (case-insensitive) and malformed contact emails.
An inconsistent response is unavailable rather than a partial client list; an
empty, consistent out-of-range page remains a valid navigation state.
If the requested client page becomes empty after relationships change, the
previous-page link returns directly to the last available page (or page one
when no clients remain). The dashboard distinguishes an empty list from an
empty page and does not issue an automatic retry or another list read.
All Trainer dashboard, library and assignment chooser pagination links stay
within the existing 10,000-page input bound, even if the upstream total is
larger. Both assignment directions recover an out-of-range URL in one
explicit Previous navigation to the last available page, or page one when
the list is empty. Page changes discard stale selection/cursor parameters,
preserve the fixed relationship or published version, and never
automatically refetch or submit an assignment.
Messages and exact 30-day/assignment semantics are available in uk/en.

Unit contracts cover missing cookie, status and malformed response, zero versus
unavailable, unsafe origin and strict SSR transport. The real
`trainer-web-auth.spec.ts` browser/PostgreSQL E2E verifies authorized
0/1 aggregates, other-trainer isolation, revocation and expired sessions.

## Trainer Dashboard — recent owned program preview (#364)

The existing protected Trainer Dashboard also shows the five most recently
updated programs belonging to the approved trainer, using the existing typed
`GET /training-programs?page=1&limit=5` API. Server-side authorization checks
the current Trainer grant and filters SQL by `trainerId` before pagination.
A program preview is **not** an active athlete assignment: the existing KPI
continues to report assigned program counts separately.

The preview displays each program's latest version title and its actual
draft/published/archived status, plus the API's total program count. It is
**read-only**; each title links to the existing protected program detail route
without prefetching private data. The destination performs its own fresh
authorization check. The separate Trainer Program Builder remains owned by #365.
The client never receives arbitrary unbounded program rows, credentials or
unapproved trainer program data. API 401/403 invalidates the entire protected
workspace even after a previous capability read; API outage/invalid response
hides only the program preview and renders a retry. True empty results show
"No programs yet", not a fabricated zero in place of a failed fetch.

Relevant tests cover trusted origin, exact five-item limit, malformed payloads,
empty and revoked states. The real Trainer browser/PostgreSQL test seeds
one owned and one foreign trainer program, asserts only the owned preview,
follows its actual dashboard link to the protected detail, rejects a foreign
program URL, and checks that the previously accessible detail is denied after
live Trainer revocation.

## Trainer program library and draft creation (#365)

Trainer Web lists programs through the existing owner-scoped
`GET /v1/training-programs` API. Twelve programs per page use the API's
latest-update order. Status filters are applied before pagination, and each
program links to a protected summary of its latest version. Before listing
programs (including recent dashboard programs and the client-first published
chooser), the uncached same-cookie capability response verifies the current account
via its account UUID; only a legacy response without the header requires
`GET /v1/users/me`. Only an explicit missing
versioned route permits the legacy identity fallback. Every program owner
must match that account (UUID comparison is case-insensitive). Missing or
mismatched identities, or invalid list program/version IDs, fail closed for
the whole affected read, including mixed-owner pages. The chooser cannot
request published versions for an unverified program. No new API or write
authority is introduced. Authorization remains enforced by Nest.

The dashboard, library and client-first chooser also validate each nested
latest-version UUID, positive PostgreSQL integer version number and
DRAFT/PUBLISHED state. A repeated version UUID across distinct program
rows (including case variants) invalidates the complete program page,
even if both rows claim the verified owner. A PUBLISHED program may still
have a newer DRAFT preview; only separately verified published versions are
assignable. The chooser never reads published versions after a malformed
program page. The existing container smoke checks that the dashboard hides
both colliding program titles/links while retaining valid client data and
the same per-render upstream request budget. This is a defensive projection
check, not an independent ownership proof for the nested version; the
current API projection does not include its programId.

### Identity request budget and acceptance (#364, #313)

The production Docker smoke counts **actual upstream HTTP requests**, not
JavaScript loader calls:

- Modern API: one fresh capability GET per document, zero additional
  identity GETs, and one GET per private dashboard list. The library and
  both assignment selection flows reuse the same verified account UUID.
- Legacy API without the capability account header: Next SSR coalesces
  identical identity reads within a document; an explicit missing versioned
  route permits one legacy identity GET.
- Separate documents (including simultaneous ones and the same cookie) each
  perform a fresh capability check. Parallel distinct accounts receive only
  their own contact/program links, never a shared identity snapshot.
- A malformed capability account header does not trigger an identity
  fallback or any private list read. Later API denials and mismatched
  owners still fail closed; a subsequent capability 429 never reuses a
  successful earlier render. On legacy API, identity 401/403 denies the
  workspace; ordinary 404, 429, 503 or malformed IDs hide both lists
  without fetching them or trying a legacy route.

The individual client detail also requires one independent, uncached account
read before requesting progress and contact metadata. It rejects a relationship
whose trainer differs from the verified account, even if its own participant
fields agree, and makes no assignment-list request on an identity denial,
malformed identity or owner mismatch. The separate program chooser and
published-version assignment flow keep their existing independent account
checks; this does not add a second identity read to those paths.

The fixture is synthetic; this is a request-count and privacy regression
contract, not a capacity benchmark, real authorization proof or staging GO.
Keep the test in the actual container smoke job so framework/runtime upgrades
cannot silently double the read budget or introduce cross-document caching.

Direct program detail, editor, settings, preview, history, published-version
and program-first assignment routes independently bind the program owner to
the authenticated account before rendering private data or requesting child
projections. The same-render capability response introduced in #1910 supplies
the authenticated account UUID through the documented header; older APIs
without it fall back to a fresh same-cookie identity read. Malformed headers,
identity failures and foreign ownership fail closed. New API responses add
no extra identity GET to the program detail read, and there is no cross-render
identity cache or relaxed quota. The API remains authoritative for all
resource access and mutations. The production container fixture tests the
direct routes, denied parent without descendant reads, and both header and
legacy request budgets; real browser journeys are tested independently.

The new draft form sends one same-origin `POST /v1/training-programs` per
explicit save, validates the response against the submitted fields and
requires valid program, trainer and initial version IDs, a single version
number 1 in DRAFT state and a null publication timestamp. It links to the
resulting draft only after confirmation. After an incomplete or ambiguous
response it directs the trainer back to the draft list for verification,
without automatically repeating the POST. The trainer ID is shape-checked;
the server remains responsible for ownership checks.
The API enforces the live trainer grant and ownership. The existing
program editor, publication and assignment are separate workflows.

## Trainer draft schedule editor (#365)

An owned program with a current draft opens a focused schedule editor at
`/workspace/programs/[programId]/edit`. Trainers can add, edit, move and
delete days within the draft duration. A deletion confirmation identifies
the exercises and sets that belong to the day.

The editor fetches the current draft after an owner-scoped program read and
uses the existing versioned workout routes. Each explicit save issues
one write and applies the confirmed server response. Conflicts and uncertain
responses keep the form visible and require a fresh read before another write.
The editor warns about unsaved input before changing days or leaving.
Published and archived programs remain accessible through the program summary.
The selected day opens an exercise panel. Search the program exercise library
to add global or trainer-owned exercises. Edit exercise notes, move exercises
with keyboard-accessible up/down buttons, and confirm removal of an exercise
and its sets. The panel displays the server-confirmed order and set counts.

The draft editor also supports adding, editing, duplicating, moving and removing
sets, including strength and timed/distance targets, rest, RPE/RIR and notes.
Blank numeric fields map to explicit nulls; zero is preserved where allowed.
The existing v1 set endpoints remain authoritative. Successful writes require
a canonical response confirming the intended mutation. The editor locks other
mutations while a set form is open and does not automatically retry uncertain
writes. Integration coverage exercises persistence after a browser reload.

## Trainer draft settings (#365)

The program summary links to `/workspace/programs/[programId]/settings` only for
an editable draft. The protected settings route reads the current version and
the latest scheduled workout week. The form sends only changed metadata to the
existing v1 PATCH endpoint, supports clearing optional values with null, rejects
a duration shorter than the schedule, and requires a matching server response
before showing success. Conflicts and ambiguous writes require a fresh read;
the API remains authoritative for concurrent changes and authorization.

## Trainer draft preview (#365)

The draft summary links to `/workspace/programs/[programId]/preview`. The
protected, read-only server page projects one canonical draft version, groups
scheduled days by week, and renders the full exercise/set prescription and
notes. Counts represent scheduled weeks, days, exercises and sets. Structural
blockers use the shared `@ovranto/domain` rules also used by the API publication
policy. The preview shows all missing content and links to affected days.
It is advisory: live exercise availability, authorization and concurrent
changes are still verified transactionally at publication. No publication
write is performed by the preview.

## Trainer publication and version lifecycle (#365)

The active draft preview offers publication after the structural checks pass.
Publication and next-draft creation require explicit confirmation and use
single-attempt versioned POSTs. Any uncertain or rejected response requires a
fresh program read rather than an automatic retry. The API still decides
eligibility and clones the latest published version under its existing locks.
The program detail links to bounded published history (20 per cursor page)
and immutable full snapshots. A current draft is shown separately, never as
a published history item. Archived programs have no mutation controls.
No API contract or database change is required.

## Program-first assignment (#365)

The program detail, published history and immutable version snapshot link to
`/workspace/programs/[programId]/versions/[versionId]/assign`. The route
verifies the current trainer grant and owned published version before reading
active trainer-scoped clients (eight per page). Selection must belong to the
current client page and pass a fresh collaboration check against the same
trainer, athlete, and contact identity; the program owner must also match the
verified current trainer. The confirmation
identifies the client and exact published version even if a newer draft exists.
The existing single-attempt assignment action handles conflicts and ambiguous
responses without automatic retries. The API remains authoritative for current
eligibility and duplicate assignments. Archived programs and draft versions
cannot be assigned.

## Focused draft builder (#365)

The edit route uses a full-width shell with collapsible navigation. At desktop
width the three panels show training days and day metadata, exercise ordering
and catalog search, and the selected exercise's notes and sets. At narrower
widths the panels stack in reading order with in-page jump links. Exercise
selection is by stable row ID, survives canonical reorders and falls back to
the first remaining exercise if the selected row is removed. Only the selected
exercise has an active parameters inspector. Selection is locked while an
unsaved note or set edit is open. A toolbar exposes program settings, saved
preview, dirty/pending/confirmed feedback and conflict reconciliation.

Day creation, movement and deletion, exercise creation/deletion/order, set
creation/deletion/order and field edits now accumulate locally across days.
Save Draft compiles the final tree into at most 50 commands (500 explicit
model writes) in one revision-checked transaction. New rows use stable
client UUID v4 IDs. A new row removed before saving emits no create/delete
pair; deleting a subtree emits only its root deletion. Repeated moves or
edits are coalesced. A day move must compile into free-slot moves; cyclic
swaps require saving an intermediate free-slot move. Set numbers are
normalized after local add/remove/reorder. Program metadata settings and
full saved-day duplication remain separate server operations. Publication and
assignment remain separate confirmed actions. Visual sign-off and HTTPS
staging cutover remain separate acceptance gates.

Exercises and sets can be moved using desktop drag handles, explicit position
selectors, or existing keyboard-accessible step controls. Exercise selection
supports moving multiple rows together while preserving their relative order.
Each reorder changes the local ordered tree; Save Draft sends the compiled
permutation when needed and verifies the returned canonical order. Stale or
uncertain responses require review.
Controls are disabled while edits or requests are pending. The day list has a
week filter and the day editor offers a free-slot selector. Copy day details
prefills a new day with title and notes only, without writing until Save.
Full workout-tree duplication uses the dedicated versioned POST
`/v1/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/duplicate`.
The selected destination must be free and within the current duration.
The API checks the current trainer grant and locks the owned editable draft
before copying the source day, ordered exercises, exercise snapshots and all
set prescriptions with fresh IDs in a single transaction. The UI sends only
the destination, checks the returned copy against the saved source, and
requires a fresh read after a conflict or ambiguous result. Existing exercise
references are copied as draft snapshots; publication still validates their
current availability. No database migration is required.

## Revision-checked batch save foundation (#365)

The API exposes GET and PATCH on
`/v1/training-programs/{programId}/versions/{versionId}/draft-content`.
GET returns the complete canonical owned editable draft and its opaque SHA-256
revision. Draft and published schedule projections require case-insensitive
unique persisted workout, exercise-row and set IDs across the entire version,
distinct from its program/version IDs. Catalog exercise IDs may repeat across
workouts. A noncanonical schedule is unavailable on read and cannot confirm a
write receipt; an uncertain write must not be replayed automatically.

PATCH accepts `expectedRevision` and 1–50 ordered commands:
program metadata, existing workout title/notes, exercise notes and set
prescriptions; create/delete workouts, exercises and sets, move workouts
to free slots, and reorder complete exercise/set lists. New rows carry
client-generated lowercase UUID v4 IDs so later commands can refer to
them. Catalog additions use server-resolved exercise snapshots, never
client-supplied names/types. As with the existing add-exercise operation,
catalog eligibility is checked before saving and publication revalidates it.
Omitted fields remain unchanged; explicit nullable values clear fields.
Under the trainer capability and draft row locks, the server plans all
commands against the ordered working structure before executing writes.
The final duration must cover all remaining days. Reorder arrays are bounded
to 100 IDs, and the plan to 500 explicit model writes (excluding the final
version update and database cascades). Occupied destinations, stale
ancestry, and database ID collisions cannot partially commit.
The server applies the whole batch in one transaction and returns the new
snapshot and revision. A stale revision or changed draft returns conflict;
the client must review a fresh snapshot rather than retry blindly.

Trainer Web loads the revision with the owned draft, tracks a confirmed
baseline and working projection, coalesces edits by row, and omits reverted
fields. Save Draft sends one PATCH and checks the complete returned editable
projection. After full saved-day duplication, the next batch first obtains a new
revision only if the visible saved schedule and title still match. Conflict
or ambiguous completion keeps staged values visible and blocks further
writes; review requires explicit confirmation. Structural commands are staged
by the editor. Full workout duplication still uses the existing dedicated
atomic endpoint and requires a clean local draft.
The content revision covers the full saved projection, including legacy
single-row writes; it is not a monotonic database sequence. No schema
migration or new dependency is needed.

## Local draft recovery and conflict review (#365)

Recovery is opt-in for the current editor session on a trusted browser.
Only applied local changes are backed up, with the confirmed baseline,
working tree, revision and scoped trainer/program/version identity. No
credentials are stored. The copy can contain program and prescription notes;
it is not encrypted by the application. Copies are bounded to 1,000,000
characters and are accepted for up to seven days; expired or malformed
copies are removed when that draft is opened. The scoped key is consulted
only after the authenticated owner-scoped edit route loads successfully.

Opening the editor with a valid copy presents expandable side-by-side local
and current server snapshots. Unchanged visible baselines can be restored;
structural restoration also requires the exact original server revision.
matching server content is recognized as already saved, without resending.
For divergent snapshots, only field changes on still-existing rows whose
server values equal the original or desired value can be rebased. The
proposed merged result is shown for explicit approval. Overlapping fields,
deleted parents and divergent structural commands cannot be force-replayed.
The trainer can inspect and manually copy needed values before explicitly
discarding the backup and returning to the current server draft.

Restore/rebase never writes remotely. A separate Save Draft uses the current
server revision, so another concurrent write still conflicts. Storage writes
check the previously observed value and stop on detected changes from another
tab (best effort, not a cross-tab transaction). Storage denial/quota errors
are visible and do not block in-memory editing. Successful save or explicit
discard removes the owned copy; successful sign-out attempts to clear all
Trainer recovery keys on that browser. Browser storage may be cleared or
unavailable, and abrupt closure before applying form changes is not covered.
There is no automatic upload, cross-device recovery, or arbitrary structural
three-way merge.

## Reviewed publication

The editable preview reads the version and its exact revision from the
same owner-scoped draft-content response. The confirmation action sends
that revision to POST
`/v1/training-programs/{programId}/versions/{versionId}/publish-reviewed`.
It never substitutes a fresh revision or falls back to the legacy publish
endpoint. The server compares the revision before publication and again
after locking the draft in the transaction; structural, ownership and
exercise eligibility checks remain authoritative. A stale revision
returns conflict and requires a fresh preview and explicit confirmation.
The legacy publish endpoint remains available for existing clients during
migration. Archived previews remain read-only.

## Trainer individual client progress (#364, API #487)

The protected dynamic `/workspace/clients/[relationId]` route is linked only
from the server-validated, paginated **active trainer-owned client list**.
It first checks the current Trainer grant. It then uses the existing typed
`GET /v1/trainer-dashboard/clients/:relationId/progress` backend authorization
(approved trainer + ACTIVE owner relationship + assigned-program counts) and,
**only after success**, reads `GET /v1/trainer-athletes/:id` for the client's
contact email. Both requests share the existing strict host-only cookie,
trusted-origin, no-cache, no-redirect, five-second timeout transport.

No email, counts or other private data render unless **both** responses are
200 with matching ACTIVE relationship identity and valid progress metrics.
Invalid/non-UUID IDs never hit the API. Missing, foreign, closed or redacted
relationships show an identical generic not-found state. A moderation/session
change between the permission check and either read fails closed with a
sign-in/denied state. Outages or malformed data display a retryable unavailable
state, not false zero counts. True zero values remain visible with an empty
state. Counts include **only the trainer's assigned-program activity**, never
all of an athlete's personal workout history.

All labels are localized uk/en; the page is `noindex` and server-rendered
without prefetch of private links. Unit tests cover the transport, shape
validation, timing/ownership, 401/403/404 and failure cases. The existing
real browser/Nest/PostgreSQL Trainer E2E verifies navigation, own versus
foreign clients, revocation and ended collaboration. No new API, Prisma
migration, client-side auth store, or workout permission widening.

## Trainer client assigned programs — summary list (#364/#366)

The existing protected `/workspace/clients/[relationId]` page now shows
a separate **bounded read-only** list of programs assigned to that active
client. It calls only the existing
`GET /training-programs/assignments?trainerAthleteId=...&view=summary&page=N&limit=8`
API introduced in #489 **after** fresh trainer capability and
`/v1/trainer-dashboard/clients/:relationId/progress` plus ACTIVE relationship
checks. The Nest API filters rows and count by trainer/relationship in SQL
_before_ pagination; no client-side filter of participant-wide history.

- Displays assigned version title/number, assignment status
  ACTIVE/COMPLETED/CANCELLED/TERMINATED and total, with uk/en copy.
  An empty first page, an out-of-range page and a failed request have
  **distinct** states. Invalid page parameters normalize to page 1.
- A post-progress API 401/403/404 hides **the entire private client
  page**, not just this section, to handle revocation/termination races.
  5xx, malformed payload and timeout isolate the assignment section with
  a retry link; valid zero metrics and contact stay available.
- Strict server-side checks validate the ACTIVE relationship participant IDs
  and bind every assignment to that freshly read trainer/athlete scope.
  Reject mismatched row, participant, relationship, version and program IDs,
  unpublished versions, case-insensitive duplicate assignment UUIDs,
  unexpected status or pagination metadata. A malformed row invalidates the
  entire page of assignments. Within one page, published version UUIDs must
  map consistently to immutable program, version number and title; a program's
  version number cannot identify two version UUIDs. Reject duplicate ACTIVE
  assignments to the same version for the scoped athlete (case-insensitive
  UUIDs), while permitting historical reassignments and multiple versions.
  These checks mirror existing database constraints and are not cross-page
  reconciliation or a replacement for API authorization.
  Archived program history remains visible;
  no assignment participant email/workout arrays are passed to the browser.
- Links are no-prefetch, dynamic SSR, noindex. Uses the existing trusted
  host-only cookie transport, `@ovranto/api-client`, Next/i18n/layout and
  database. No write endpoints, dependency or schema changes.
- Unit tests cover real request shape, eight-item bounds and page selection,
  401/403/404 and redaction, malformed data, origins and timeout; the
  real-browser/PostgreSQL Trainer integration adds 9 owned + 1 foreign
  assignment fixtures, tests pages 1/2 and deletion after the suite.

## Trainer read-only published program/version chooser (#366)

The client progress page links to the protected dynamic
`/workspace/clients/[relationId]/select-program` **GET-only** route.
It first verifies a current persisted Trainer grant and loads the client's
ACTIVE owner-scoped progress + matching relation/contact using existing
read models. The existing uncached account identity read must match the
relationship trainer UUID (case-insensitive) before listing programs. A
mismatch or unavailable identity hides the entire private chooser, including
the contact and assignment action, without fetching programs or versions.
This joins the two projections without adding API requests; Nest remains
authoritative for authorization. Only then does it list up to **8 owned PUBLISHED programs per page**
from the existing typed `GET /training-programs?status=PUBLISHED` API.
A selected program must exist on **that exact paginated owner-scoped page**
before the server may call `GET /training-programs/:id/published-versions`.

- Only **PUBLISHED** versions are displayed as choices. Latest-title
  previews on a published program may themselves be a DRAFT; the UI labels
  this explicitly and _never_ offers a draft version. Archived/draft programs
  and foreign trainer programs cannot become selectable.
- SSR query params `page`, `programId`, `beforeVersion` and `versionId` are validated.
  Bad page numbers normalize to 1; invalid/foreign program IDs do not trigger
  a version request. The chooser asks for up to **40 published versions**
  at a time. The **Older versions** link uses the server's exclusive cursor;
  returning to **Newest versions** clears it. Version selection preserves the
  cursor and requires a matching row on that version page.
- The existing trusted host-only cookie transport uses `no-store`, rejects
  redirects and bounds each request to five seconds. Any 401/403 **during
  either follow-up read hides all earlier client data**; 5xx, malformed data,
  missing or archived programs show safe unavailable/not-found states.
  Malformed, out-of-order or cross-program version pages are rejected.
- `GET /training-programs` and `GET /training-programs/:id/published-versions`
  use the centralized `RateLimit('read')` preset (60/minute).
- Browsing and selecting a version perform GET requests. Creating an
  assignment requires a separate explicit confirmation as described below.
- uk/en responsive noindex route, unit transport/auth/selection tests and
  real Trainer Next/Nest/PostgreSQL browser verification cover client eligibility,
  published/draft/foreign boundaries and selection from a program with 41
  published versions.

## Trainer single-attempt assignment confirmation (#366)

The existing protected program/version picker now offers an explicit
**Assign version to client** button only for a server-validated PUBLISHED
version and currently ACTIVE trainer-owned client. The browser calls the
existing Nest `POST /training-programs/:programId/versions/:versionId/assignments`
once through Trainer's **same-origin `/backend`** proxy, with
`trainerAthleteId` in a strictly typed JSON body and HttpOnly cookies handled
by the browser. No browser JWT, new write endpoint, Prisma schema, or new
backend authorization. Nest validates current trainer approval, program/version
ownership and publication, active relationship, and persisted account
eligibility again within the locked transaction.

- A synchronous `useRef` lock prevents duplicate events _before React
  renders the disabled button_. Every attempted POST remains disabled for that
  page instance, including conflicts and uncertain outcomes.
- HTTP **201** is confirmed only if its response has a valid assignment UUID,
  matching program/version/relationship IDs, PUBLISHED program and version,
  ACTIVE assignment and relationship, and consistent trainer/athlete identity
  references across the assignment, collaboration and program projections.
  HTTP **409** is a conflict; 401/403/404/400/429 show distinct safe messages.
- **HTTP 5xx, network loss, timeout, redirect or malformed 201 are ambiguous**:
  the database transaction may already have committed. Never retry the POST
  automatically. The UI shows a clear ambiguous state, permanently blocks
  resubmission from the current page and provides a **read-only link to the
  existing client assignment list** for manual verification. Confirmation,
  conflict, and ambiguous states never appear as a fabricated success.
- Uses `credentials: 'same-origin'`, redirect rejection, no-store, an
  12-second request timeout and the API's existing CSRF/Origin policy.
  Test fixtures and unit tests cover duplicate taps, exact single POST,
  201/malformed/409/401/403/404/429/5xx/lost-response and successful real
  browser/Nest/PostgreSQL creation. **Not a cross-tab idempotency key**:
  another tab can initiate a separate request; the API's partial unique index
  prevents two ACTIVE assignments of the same version to the same athlete.

## Template pagination recovery (#302, #304)

The template library, archived folders, recipient chooser and issued-share
journal keep navigation within validated pagination metadata. When a saved
URL is no longer reachable, Previous links jump directly to the last
available page (or page one if empty); no automatic retry, redirect or write.
Each library axis preserves the other axis, selected folder and status filters.
Recipient page changes discard stale selection IDs, keeping the reviewed
template fixed. Nonempty collections with an empty page show a localized
page-empty message instead of implying that the whole collection is empty.
No empty pagination landmark is rendered on a single-page result.
The draft template importer uses the same explicit Previous recovery within
the selected folder. Page changes clear the preview; an empty later page is
not presented as an empty library. No import or save is triggered by navigation.

## Template sharing recipient integrity (#304, #366)

The protected new/existing template editor, lifecycle route, share chooser
and issued-share journal reuse the fresh same-cookie capability account UUID.
Modern API renders require no additional account GET. Without the capability
header, an independent uncached identity read must succeed before any template,
folder, recipient or receipt read; only an explicit missing versioned identity
route permits the legacy fallback. A malformed account header or identity
denial never triggers a resource read. Later resource denials still suppress
the affected protected view. No cross-render cache is introduced.
Template/folder projections do not include an owner UUID: Nest's scoped
authorization remains the authority for these resources. The independent
account check identifies the current editor or sender, not the resource owner.

The protected template-share chooser checks the current account independently
of its recipient list, and the ACTIVE relationship must name that verified
trainer both at the relationship level and in the nested trainer projection.
The nested athlete must match its relationship participant, with a valid
contact email and an explicit ATHLETE or TRAINER role value (not a coerced
value). Case-variant self relationships and repeated athlete UUIDs across
distinct active relationships invalidate the whole recipient page before a
selected-detail read or any grant. The selected relationship's fresh read
repeats the same checks. An inconsistent response never produces a grant
action or renders a partial contact list.

The existing write guard and receipt parser also reject self-recipient UUIDs
regardless of casing. This preserves the existing same-origin single-attempt
grant/revoke flow, exact reviewed template revision and independent API
authorization/transaction. No new request or contract; no inference of
capability from legacy role strings. Nest and the database remain
authoritative for current account eligibility and open-pair uniqueness.

## Real-browser security regression

The existing `Web / Integration E2E` workflow runs
`apps/athlete/e2e/integration/trainer-web-auth.spec.ts` against real NestJS,
PostgreSQL, and the independent Trainer Next app; it is not a mocked auth test.
The Trainer server only starts for that spec. `127.0.0.1:3200` (Athlete Web)
and `localhost:3202` (Trainer Web) are intentionally **different hosts**
so host-only session cookie isolation can be asserted.

The test checks unauthenticated and pending Trainer access, approval,
revocation, ADMIN denial, rejected forged Origin, cookie flags and host isolation,
and actual sign-out with subsequent 401. It uses **only** the disposable
`*_test` database guarded by the existing Web integration harness; the test
creates a reviewer fixture directly in that database and removes it afterward.
Never run it against development or production databases.

Run with the existing Playwright PostgreSQL setup using the documented Web
integration environment; use `WEB_E2E_TRAINER=1` to start Trainer when
running this one spec directly. CI sets that flag automatically for
`trainer-web-auth.spec.ts` and includes changes under `apps/trainer/**`
in the browser-regression trigger.

## Product and security boundaries

- One existing `User` identity and one NestJS API. No second Trainer users/passwords/service.
- `src/app` owns routes, `src/widgets` owns presentation shell and `src/shared` holds local utilities following FSD boundaries.
- Use `@ovranto/design-tokens/ovranto.css`, `@ovranto/ui-web`, `@ovranto/i18n` and `@ovranto/api-client`. No copied Athlete Web component tree.
- Root displays **only public bootstrap information**, never mock athlete data, private API responses or role-based content. Sidebar links to unimplemented features are disabled and do not imply access.
- `/workspace` is a protected, dynamic, uncached server dashboard. It first verifies `/v1/users/me/capabilities` (requires `trainer: true`, `admin: false`), then loads real client data **only** from the trusted Nest API with the request's host-only Cookie header. Missing/expired/revoked grants, invalid responses, redirects and network outages fail closed and never expose stale client data.
- `/login` uses browser credentials against same-origin `/backend/v1/auth/login` (the existing NestJS login), validates `/backend/v1/users/me/capabilities` before entering `/workspace`, and best-effort signs out newly issued unapproved/MFA sessions. Only the API issues the host-only session cookie; the client never reads session tokens. Set API `TRAINER_APP_URL` to the exact Trainer origin (and add it to `CORS_ORIGINS`); Nest already checks CSRF Origin for cookie-auth writes.
- The protected `/workspace` exposes **Sign out** only after server-side live capability verification. It posts to the Nest `POST /v1/auth/sign-out` via `/backend` with same-origin cookies, no redirects and no cache. A 204 response or an expired session (401) returns to `/login`; 403, 429, 5xx, network errors and unexpected responses retain the current UI with a retryable error. The control disables itself during requests and ignores double-clicks. Sign-out never relies on a client-only cookie deletion or on JWT/local storage.
- **No private-data authorization happens in client code.** `/workspace` rechecks live server grants and the Nest API enforces active-relationship row visibility at query time. The new `scope=trainer` list filter scopes SQL counts/pagination to collaborations where the signed-in identity is the trainer (not athlete-side relationships). No extra passwords, new JWTs, or migrations.
- The shared `gym-locale` cookie controls uk/en with Accept-Language fallback, and `ovranto-theme` follows OS Light/Dark by default with manual override. Cookie values never confer privileges.
- This app has `robots: noindex` until a controlled release and verified auth. No production domain or deployment is enabled here.
- Related milestones: #364 dashboard/client read models, #365 focused three-pane Program Builder, #366 assignment and feedback scope, #369 browser E2E/release gates. The implemented client progress, assignment reads and single-attempt assignment above are not evidence that all work in those milestones is complete.

Architecture: [ADR-005](../../docs/architecture/adr-005-product-ownership-trainer-migration.md). Visual design: OVRANTO Premium Athletic Minimal, full Light/Dark, responsive sidebar and focused editor; visual and release acceptance remain separate gates.

## DEP04 — Docker pilot

From the repository root:

```bash
docker build -f apps/trainer/Dockerfile -t ovranto-trainer:pilot .
node apps/trainer/scripts/docker-smoke.mjs ovranto-trainer:pilot
```

Optional standalone build preserves local dev/start. The non-root container
uses the fixed internal API alias `http://api:3000` at build and runtime;
startup rejects a conflicting runtime upstream. Use separate isolated networks
for staging and production. Disposable fixture smoke checks session cookie
and Origin transport, noindex, assets, fresh trainer capability, denied
athlete/admin access, revocation and invalid/unavailable capability responses.
It is not real NestJS authorization, browser HTTPS or CSRF acceptance.
Existing real API E2E and #351 remain required. No production release,
DNS changes or GHCR promotion. See the
[full-stack plan](../../docs/operations/full-stack-deployment-plan.md).

## Draft settings form pilot (CLA05)

The draft settings screen uses React Hook Form and the same Zod field schema
as the draft creation validator. Form state tracks raw edits; normalized PATCH
changes, the minimum scheduled week, synchronous single-flight protection,
and uncertain-write review remain application-owned. No other form migration
is implied. Use `useWatch` instead of the imperative `watch()` API for
render subscriptions, and keep hook libraries inline in the DOM test runner
to resolve the app-owned React renderer.

## Explicit exercise catalog search (CLA08)

Both the template and program draft editors use the shared
`useExerciseCatalogSearch` hook with the existing workspace QueryClient.
The query identity includes owner, mounted editor, term, page and explicit
request revision. Search is user-triggered; no automatic retry, background
refetch, persistent cache or previous-page placeholder is used. Inactive
queries are garbage-collected immediately; changing input or owner, clearing
the search, ending the session and unmounting discard obsolete reads through
the consumed cancellation signal. The existing API response checks and
owner filtering remain authoritative client-side guards; the server still
enforces access. Draft mutations and recovery are unchanged.
If the catalog shrinks while navigating, Previous jumps directly to the last
reachable page (page one if the result is empty), preserving the search term.
A filtered page with no eligible exercises is not treated as a write or an
automatic search; the API page count still governs navigation.

## Internal compatibility cleanup (CLA10)

The exercise catalog transport is owned by `src/shared/api/search-trainer-exercises.ts`.
Both editors use the shared query hook; tests of the transport import its
canonical implementation. The former feature-local forwarding module is
retired. No request, response, ownership or cancellation contract changes.

Retain active layer entrypoints and resolver mappings. The root developer
command aliases and deployed origin/identity compatibility remain intentional
under the naming acceptance policy; external usage is not established by an
in-repository grep alone.

### From reviewed draft to assignment

After a confirmed publication, **Assign program** opens the client picker for the exact version returned by the reviewed write. **Review program** remains available. The picker checks current eligibility and requires a separate confirmation. Creating a new draft, receiving a conflict or losing the publication response never offers this shortcut. Keyboard focus starts on Cancel during confirmation, returns to the action on cancellation and moves to the result after submission.

The [assignment journey](../athlete/e2e/integration/trainer-web-program-assignment.spec.ts) builds a day, exercise and set in the browser, saves one batch, checks the saved preview and publishes before selecting a client. A separate request creates a competing draft while the picker is open. The database assertion verifies the original published version. Account setup and competing changes use fixtures. This covers the local integration environment only. HTTPS staging and the legacy Athlete cutover remain separate.
