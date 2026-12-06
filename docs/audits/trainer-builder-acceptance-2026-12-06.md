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

Remaining differences: legacy displays created/updated timestamps and exercise type snapshot; Trainer's current projections do not expose all of these display fields. The implemented builder uses explicit per-entity saves and a responsive three-column layout, but the right pane is day metadata while set forms are inline with exercises. It is not yet the exact signed-off selected-parameter pane or a single whole-draft Save Draft operation. Review those differences against #386/#389 rather than declaring visual parity. The server remains authoritative for exercise availability at publication. No claim of RHF/TanStack Query implementation parity: Trainer uses local state and canonical no-store API projections.

## Compatibility mapping (proposed only)

| Current Athlete path          | Intended Trainer path           |
| ----------------------------- | ------------------------------- |
| /trainer/programs             | /workspace/programs             |
| /trainer/programs/new         | /workspace/programs/new         |
| /trainer/programs/[programId] | /workspace/programs/[programId] |

All three legacy paths remain unchanged. Preserve authenticated owner checks and the exact encoded UUID. No session or token in a cross-host URL; fresh Trainer login may be necessary. Prefer temporary navigation/redirects after deployment and explicit approval, not permanent redirects yet. Keep the old implementation until the separately approved cutover is verified.

## Evidence and remaining gates

The merged feature PRs and their CI provide historical implementation evidence. This slice adds archived-draft access without mutation controls, direct latest published view, removal of a stale builder-coming-soon label, locale-specific component regressions, and extends the real API lifecycle E2E with direct URL checks, archived permissions, mobile dark Ukrainian and desktop light English screenshots plus horizontal overflow checks. Browser screenshots are evidence for review, not automatic visual approval.

Before #367 route cleanup:

- Complete #365 visual and metadata acceptance, including keyboard navigation, responsive editing and dirty-state guards; compare with approved #386 design.
- Finish #366 remaining templates/folders and feedback, and review client management parity (#364).
- Verify #369 release readiness on the actual HTTPS Trainer host, permission matrix including revoked grants, host-only session behavior and ordinary Athlete functionality; confirm staging rollout and rollback.
- Review old deep links and cross-product login recovery, obtain explicit owner GO, then add temporary compatibility links/redirects in a separate PR. Remove old UI only after a successful cutover.

**Cutover: NO-GO.** Keep #365/#366/#367 open. No deployment, issue closure, legacy removal or permanent redirect is authorized by this report.
