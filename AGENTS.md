# OVRANTO agent guidance

Apply the owner-approved [Naming & Terminology Strategy N01–N10](docs/architecture/naming/README.md), [registry and glossary](docs/architecture/naming/registry.md), and [migration roadmap](docs/architecture/naming/migration-roadmap.md). Target names are not necessarily implemented yet; inspect current main and follow the staged migration rather than mixing unrelated renames into a task.

- Read the relevant architecture decision, owning application/package guide and existing issue before editing. Preserve ADR-006/007/009/010, modular monolith, FSD and app-local-first boundaries.
- Use a bounded task per PR and an isolated, task-owned worktree for every implementation task, even when the primary checkout is clean. Follow [CONTRIBUTING.md](CONTRIBUTING.md) and the [Git workflow](docs/development/git-workflow.md); never bypass Git hooks or weaken CI. Do not merge on the owner's behalf.
- Backend application contracts use public-api.ts; Nest module composition is separate. Frontend/mobile slices use registered index.ts and narrow runtime entrypoints; run `pnpm architecture:cruise:clients` for client changes and keep the exact peer registry non-growing; keep framework-specific route files. Use explicit named/type-only exports, direct internal imports, no global barrels or own-barrel imports. Never bypass package exports or public boundaries through aliases.
- Prefer the approved aliases only after they are actually configured and tested. Maintain runtime, compile-time, dependency graph and test resolution parity; do not introduce unsupported aliases ahead of the migration.
- Keep public routes, generated contracts, applied migrations, persisted identifiers, production resource names, secrets and user data stable unless a separately authorized compatibility plan applies.
- Reuse existing issues and tooling. Record evidence, limitations, and exceptions; no closure, release or Beta approval without the applicable acceptance evidence. English-first technical artifacts; owner communication may be Ukrainian.

## Mandatory agent coordination (AGT01)

These rules apply to every new or resumed agent session, including parallel chats, local tools and GitHub-based agents. Do not assume another chat has shared its context or stopped working.

- Before editing, verify the live main SHA and read the current root AGENTS.md from that revision, the [parallel development protocol](docs/development/git-workflow.md#parallel-agent-coordination-agt01), and relevant architecture decisions. If current instructions or required evidence cannot be obtained, stop implementation and report the blocker.
- Inspect registered worktrees, active Issues and open PRs (including their scope and dependencies). Announce the task identifier, intended paths, base SHA, branch and worktree to the owner before editing. Check for overlap again on resume, scope expansion and before publishing.
- Use the existing Git task lifecycle: `git:health`, `git:sync --check-base`, `git:start`, local quality gates, `git:pr`, `git:merge-plan` and `git:finish`. Use the actual supported arguments documented in the Git workflow. Do not edit the primary main checkout or reuse another agent's worktree or branch without an explicit owner-approved handoff.
- Independent tasks may develop and run CI in parallel. Serialize or explicitly coordinate overlapping files, shared contracts, schema/migrations, root dependency changes, CI and deployment configuration. Keep test databases, ports and generated outputs isolated. Record dependencies; use the stacked PR workflow only for genuine dependencies.
- Only the owner merges PRs. Recheck current main and exact-head CI before recommending a merge; review one candidate at a time and recompute after main CI succeeds. A green check on an older revision is not sufficient.
- Repository-wide maintenance, main synchronization, branch/worktree cleanup, recovery and stack promotion require owner-confirmed exclusive access. Never infer exclusivity from an idle process list or a chat being quiet. Do not remove or overwrite another task's files, refs, index, caches or recovery data.
- Report the task's branch, worktree, base/head SHA, changed scope, checks, PR, dependencies and blockers at handoff. Keep unfinished work intact. Use `git:finish` after a confirmed merge; removal remains a separately reviewed operation.

The active-task registry, conflict detector and cooperative lock are planned follow-up work, not available commands. Until then, use Issues, PR descriptions and explicit owner coordination; an empty inventory does not prove that no unpublished task exists.
