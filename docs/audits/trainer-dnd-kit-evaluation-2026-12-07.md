# Trainer drag-and-drop evaluation (CLA09)

- Baseline: [56f4ec46](https://github.com/sauron9521/ovranto/commit/56f4ec46c0e478429bd62b2d433ae6a5c3d3b095), reviewed 2026-12-07.
- Owning work: [#337](https://github.com/sauron9521/ovranto/issues/337), [#365](https://github.com/sauron9521/ovranto/issues/365).
- Decision: **conditional pilot candidate; production adoption not approved or verified**.
- Scope: one canonical Trainer program-draft exercise list, not a cross-app rollout.

## Current implementation

Trainer declares Next 16.4.6 and React/React DOM 19.3.1; its manifest has no
dnd-kit dependency. The relevant source is:

- `apps/trainer/src/features/training-programs/ui/use-draft-reorder.ts`:
  native HTML drag events, a mounted-list source and original-order snapshot,
  target highlighting and transfer-data checks; rejects blocked or changed
  source lists before invoking the reorder callback.
- `apps/trainer/src/features/training-programs/lib/draft-order.ts`:
  full changed-permutation validation (2–100 distinct rows), pure single-row
  and selected-block moves.
- `apps/trainer/src/features/training-programs/ui/trainer-draft-exercises.tsx`:
  explicit move buttons, selected-block controls and drag handle; lock combines
  blocked state, set editing, dirty notes and list-size limits.
- `apps/trainer/src/features/training-programs/ui/trainer-draft-schedule-editor.tsx`:
  local draft staging, explicit save, recovery and in-flight guards.
- `apps/trainer/test/trainer-draft-order.test.ts`: nine existing pure-order
  test cases by source inspection (not rerun).

The current hook is small. Do not justify a dependency by line count alone.
The meaningful gap to investigate is reliable touch and keyboard dragging,
focus restoration, announcements and scroll interaction. Existing move
buttons already offer a non-drag alternative; do not claim the editor lacks
all keyboard or touch reorder support.

## Candidate comparison

| Option                           | Benefit                                                    | Trade-off                                                       |
| -------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| Retain native drag and buttons   | Zero additional dependencies; existing guards              | Native drag interaction needs device and accessibility evidence |
| Current dnd-kit React API        | Pointer and keyboard sensors, sortable hooks, drag handles | Additional runtime graph, integration and accessibility testing |
| Legacy dnd-kit core/sortable API | Established examples and familiar sortable primitives      | Older API family; migration and maintenance cost                |

Upstream documentation now distinguishes the current
`@dnd-kit/react` integration from legacy `@dnd-kit/core` and
`@dnd-kit/sortable`. Evaluate the current API first, with
`DragDropProvider`, `useSortable` from its sortable subpath, and the
documented pointer/keyboard sensors. Do not mix the API generations.
Use the existing OVRANTO permutation functions rather than adding a helper
package solely for array movement. Directly declare any package actually
imported, including the DOM sensor package if explicitly configured.

Sources reviewed:

- [Upstream migration guide](https://dndkit.com/react/guides/migration/)
- [Upstream sensor configuration](https://dndkit.com/react/guides/sensors/)
- [Upstream sortable hook](https://dndkit.com/react/hooks/use-sortable/)
- [Package registry page](https://www.npmjs.com/package/@dnd-kit/react)

No exact release pin or peer compatibility is asserted: registry metadata
could not be independently retrieved in this session. The official docs
describe capabilities, not acceptance on our exact React/Next/TypeScript
versions.

## Proposed bounded pilot

1. Confirm owner approval for the new dependency. The historical #711
   library-first decision treats dnd-kit as evaluation-only. #337 remains
   open; do not reopen or close issues in this PR.
2. On an isolated worktree, use the existing pnpm tooling to inspect the
   candidate version, license, exports, peer requirements, transitive
   dependencies, maintenance and security advisories. Pin the selected
   release only after review; generate and review the actual lockfile.
3. Measure a clean baseline build and route JS size. Verify React 19.3.1,
   Next 16.4.6, TypeScript 6 and current React compiler/lint and Vitest
   resolution before replacing the drag hook.
4. Limit the new provider to one exercise list. A dedicated focusable handle
   activates drag; existing move buttons and selection actions remain.
   Keep form controls interactive, vertical scrolling usable and reduced
   motion respected. Provide Ukrainian/English accessible instructions and
   announcements using the established catalog.
5. Capture source row identity and full original order at drag start. On
   drop, reject cancellation, missing/foreign targets, changed source order,
   stale identity, locks and invalid permutations. Map the final index to
   the existing validated full-order operation exactly once. No writes on
   hover or drag movement. Verify optimistic sortable visual state returns
   to canonical local order on cancellation or rejected drops.
6. Keep API routes, stable IDs, draft revision and explicit Save Draft,
   recovery, concurrency and uncertain-write review unchanged. No
   automatic save or retry. No shared UI extraction until reuse is proven.

## Acceptance matrix for the implementation PR

| Area            | Required evidence                                                                      |
| --------------- | -------------------------------------------------------------------------------------- |
| Pure order      | Existing tests plus unchanged, duplicate, foreign, over-limit and changed-source cases |
| Component       | One callback on valid drop; zero on cancel, no-op, blocked or cross-list drops         |
| Keyboard        | Start, move, cancel and commit via focused handle; announcements and focus restored    |
| Pointer         | Mouse and touch; no accidental drag when scrolling, editing or selecting               |
| Draft lifecycle | Local-only reorder, explicit save once, conflict/uncertain result retains recovery     |
| Compatibility   | Frozen install, lint, typecheck, production build, architecture graph and existing CI  |
| Device          | Real touch browser/device evidence, desktop keyboard, both locales and themes          |
| Cost            | Measured route bundle delta, dependency/peer review, no new architectural exception    |

Use the existing Vitest and browser E2E tooling. A synthetic DOM test alone
does not demonstrate touch or screen-reader behavior. Retain the current
implementation if compatibility, UX, security or measured cost fails the
review. The pilot should be separately revertible without schema or API
changes.

## Evidence boundary

This is a source and upstream documentation evaluation, not an integration.
The development PC was offline. No package installation, lockfile change,
local hooks, tests, browser/device QA or runtime benchmarks were performed.
The implementation remains pending owner dependency approval and successful
compatibility and interaction evidence. No claim of issue completion,
production readiness or Beta approval.
