# Trainer program builder — scoped acceptance and cutover gates

Baseline: main `b0125285`, following merged #1424–#1432 (program builder, lifecycle, assignment and atomic day duplication). Issues #365, #366, #367, #369 and #389. This is a scoped source and browser acceptance slice, not an owner GO for deployment or route removal.

## Feature comparison

| Workflow                                | Legacy Athlete Web                              | Standalone Trainer Web                                                              |
| --------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| Owned program library and status filter | List, pagination, latest summary                | Bounded list, pagination, status filter                                             |
| Create program/draft metadata           | Form and explicit save                          | Separate create and settings routes, explicit save                                  |
| Day create/edit/delete                  | Inline forms                                    | Focused schedule editor, free-slot picker, week filter                              |
| Exercise catalog add                    | Inline search/select                            | Scoped search and add; notes, remove and reorder added                              |
| Set create/edit/delete/order            | Inline forms and step buttons                   | Full target editor, duplicate, reorder, drag handles and position selectors         |
| Saved structure preview                 | Latest version's nested read                    | Dedicated preview, structural blockers and all prescription values                  |
| Published version history               | Latest version shown read-only                  | Bounded immutable history and exact-version views; direct latest link in this slice |
| Archived latest draft                   | Read-only latest nested content                 | Read-only archived draft view added in this slice                                   |
| Publish and create next draft           | No equivalent dedicated flow on inspected pages | Explicit confirmation, no automatic assignment                                      |
| Assign exact published version          | Not exposed in inspected builder                | Program-first and client-first, active relationship checks                          |
| Full day duplication                    | Not exposed                                     | One transactional API operation, new nested IDs                                     |

Source inventory: legacy `apps/athlete/src/features/training-programs/ui/` (trainer-programs-list, trainer-program-details, training-program-workouts, program-workout-item, program-exercise-item, program-set-item and form components); Trainer `apps/trainer/src/app/workspace/programs/` and `features/training-programs/`. Existing API/identity retained. No second program database or parallel assignment implementation.

## Final local acceptance increment

Updated baseline: main `c37d6271`, after #1435–#1441. The original comparison
above records the earlier migration scope. The current focused workspace
has three panes (days/metadata, exercises/order, selected exercise/sets);
keyboard and drag controls, responsive navigation, explicit Save Draft and
dirty/leave guards are implemented. Field and structural edits accumulate
locally and compile to a revision-checked atomic batch. Opt-in browser
recovery supports unchanged-baseline restoration and explicit safe
non-overlapping field merges; divergent structural or overlapping edits
are not force-replayed.

This increment restores the missing display metadata: program creation
and update timestamps in detail, update timestamps in the library,
version timestamps and the saved exercise type in preview and published
snapshots. Dates are localized and explicitly UTC; invalid or missing
display fields remain unavailable rather than being invented. Exercise
type is read from the saved version, not the live catalog. Display data
does not participate in local editable projections or recovery storage.

Remaining differences: program settings and full saved-day duplication
are separate confirmed operations, not commands inside the same local
batch. Cyclic day-slot swaps require an intermediate saved move. Recovery
is optional, browser-local, and includes applied changes only. The
bounded library response exposes the latest version, not the complete
legacy version list; Trainer provides dedicated paginated version history
instead of treating the single returned item as a total version count.
The implementation uses local state and canonical no-store API projections;
no claim of RHF/TanStack Query implementation parity is made. Exercise
availability is still authoritative on the server at publication.
Publication concurrency is now guarded in Trainer Web: the editable
preview is loaded with its exact server revision in one response and
publication requires that revision. The server checks it before attempting
publication and again under the locked authoritative transaction. A stale
review returns conflict without publishing; the trainer must review the
current draft. The separate legacy publish endpoint remains compatible
during migration and does not require a revision.

## Compatibility mapping (proposed only)

| Current Athlete path          | Intended Trainer path           |
| ----------------------------- | ------------------------------- |
| /trainer/programs             | /workspace/programs             |
| /trainer/programs/new         | /workspace/programs/new         |
| /trainer/programs/[programId] | /workspace/programs/[programId] |

All three legacy paths remain unchanged. Preserve authenticated owner checks and the exact encoded UUID. No session or token in a cross-host URL; fresh Trainer login may be necessary. Prefer temporary navigation/redirects after deployment and explicit approval, not permanent redirects yet. Keep the old implementation until the separately approved cutover is verified.

## Evidence and remaining gates

The earlier slice added archived-draft read-only access, direct latest
published view, and mobile dark Ukrainian / desktop light English browser
evidence. The focused builder and unified save/recovery increments add
keyboard selection and reorder, staged creation, one transactional write,
concurrent revision rejection, confirmed recovery and immutable history.
The current increment verifies display metadata using localized unit tests
and actual API lifecycle/library browser assertions. See the associated
PR for fresh local test outcomes. Browser screenshots are evidence for
review, not automatic visual approval.

Before #367 route cleanup:

- Complete #365/#386/#389 owner visual and device acceptance against the approved design, including phone sequential navigation, keyboard and both themes. Confirm residual separate settings/duplication workflows and revision-checked publication on staging. Local metadata coverage is implemented; do not infer deployment acceptance.
- Finish #366 remaining templates/folders and feedback, and review client management parity (#364).
- Verify #369 release readiness on the actual HTTPS Trainer host, permission matrix including revoked grants, host-only session behavior and ordinary Athlete functionality; confirm staging rollout and rollback.
- Review old deep links and cross-product login recovery, obtain explicit owner GO, then add temporary compatibility links/redirects in a separate PR. Remove old UI only after a successful cutover.

**Cutover: NO-GO.** Keep #365/#366/#367 open. No deployment, issue closure, legacy removal or permanent redirect is authorized by this report.
