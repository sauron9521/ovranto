# Selective pre-push checks

The Husky pre-push hook reads Git's ref updates from stdin and compares the
local and remote commit tips. On the **first push of a new branch** it uses
the merge-base with `origin/main`, instead of checking every historical commit.

- Web-only: Prettier for changed supported files, Web lint and typecheck.
- Mobile-only: Prettier, Mobile lint and typecheck.
- API-only: Prettier, generate Prisma client, API lint and typecheck.
- Landing, Admin or Trainer-only: Prettier and that workspace lint/typecheck.
- Shared API client: client typecheck plus Web, Admin, Trainer and Mobile lint/typecheck.
- Shared UI, design tokens, i18n and tooling config: consumer scopes follow the [CI routing policy](ci-affected-workspaces.md); API scope also generates Prisma.
- Exempt documentation-only paths: Prettier for changed supported files; no workspace lint. Other Markdown uses the same conservative path rules as CI.
- Root dependencies, CI, tooling or unknown paths: full Prettier, workspace
  lint and typecheck, with Prisma client generation first.

For multiple refs in one push, the script checks the union of their changes.
Deleted refs or valid ref updates with no net file changes require no local checks. Deleted files still select affected
workspaces, but are excluded from scoped formatting. A move between workspaces
is treated as a deletion plus an addition. If the same path is deleted in one
ref and present in another, the hook falls back to the full check plan.
Git failures, malformed diff output, invalid ref input or a missing
`origin/main` fall back to whole-repository checks: **never silently skip
source verification**.

The hook uses explicit pnpm workspace commands, not a Turbo affected replacement. Scoped formatting falls back to full formatting above 100 supported paths. It does not run expensive E2E or Docker jobs. GitHub Actions remains the
source of truth for mandatory PR checks and main branch protection.

To verify the selection logic, run:

```sh
pnpm test:tooling scripts/pre-push-checks.test.mjs
```

To bypass a hook intentionally for a local one-off diagnostic, set
`HUSKY=0` only if you understand that GitHub CI will still enforce the
required checks. Do not disable branch protection.

## Windows process safety

Windows pnpm typically uses a `.cmd` shim, which needs `cmd.exe` to
launch. The hook allows that shell **only for an explicit allowlist of
filename-free, fixed pnpm commands** (lint, typecheck, Prisma generation
and full formatting).

Scoped Prettier checks are different: changed Git filenames are untrusted
arguments and can contain spaces or shell metacharacters. The hook invokes
the installed Prettier CLI directly using `process.execPath` and an argument
array with `shell: false`. This keeps each filename literal and prevents
Windows command expansion or accidental invocation of other commands.
Unexpected command shapes fail the push instead of entering a shell.

The CI runs pre-push unit tests on Linux and, for cross-cutting changes,
on a Windows runner. A passing Windows test covers the argument handling;
interactive Git for Windows / Corepack end-to-end behavior still depends
on the local installation.

## Scoped Turbo feasibility (report only)

A Linux dry-run using Turbo 2.11.11 against main
`10741fcb9e1a8439292d28387c821bbd3844989a` found that a conventional
`turbo run lint typecheck --filter=@gym/athlete` includes two additional
executable dependency typechecks (API client and shared UI). The full
dependency graph also includes non-executable task placeholders.
Replacing the existing scope classifier with this filter is not equivalent.

Explicit package task IDs with `--only` preserve the selected executable
task set. The following commands are illustrative dry-runs, not hook changes:

```sh
pnpm exec turbo run '@gym/athlete#lint' '@gym/athlete#typecheck' --only --env-mode=loose --cache=local:,remote: --concurrency=1 --dry=json
```

| Scope      | Current lint/typecheck commands | Explicit Turbo executable tasks |
| ---------- | ------------------------------: | ------------------------------: |
| Web        |                               2 |                               2 |
| API        |                               2 |                               2 |
| Shared UI  |                               8 |                               8 |
| API client |                               9 |                               9 |

The pre-push test suite now compares actual Turbo JSON plans against the
existing classifier for these scopes plus Mobile and i18n. It uses the
installed CLI through Node without passing Git filenames through a shell.
The probe does not execute the planned tasks. Formatting and API Prisma
generation remain outside this proposed batch.

**No runtime cutover yet.** Task-set parity is not runtime parity. Preserve
the direct pnpm checks until representative cold/warm timing, failure
propagation, inherited environment, Next type generation and Linux/Windows
execution are verified. The probe disables cache reads and writes to avoid
claiming safety for cached typechecks with generated output or incomplete
dependency hashes under `--only`. Do not use this result to replace the CI affected selector.

## Landing runtime benchmark (2026-11-24)

Measured the actual lint and typecheck commands on Linux against main
`649f7efe65e8927d8e2938c86facfd7c574b7008` (merged PR #782). The isolated
Git archive used a successful frozen-lockfile install with supply-chain
checks enabled, Node 24.22.3, pnpm 12.18.0 and Turbo 2.11.11, on a machine
with four logical CPUs and 11 GiB reported RAM. The initial offline
install lacked registry metadata; the normal frozen install succeeded.
Installation time is excluded.

Compared two sequential pnpm commands with a single explicit Turbo
invocation:

```sh
pnpm --filter @gym/website lint && pnpm --filter @gym/website typecheck
pnpm exec turbo run '@gym/website#lint' '@gym/website#typecheck' --only --env-mode=loose --cache=local:,remote: --concurrency=1
```

The execution order was pnpm, Turbo, Turbo, pnpm. Before each sample,
the isolated Landing `.next` directory and top-level TypeScript build
info files were removed. The same installed dependencies and CI
environment were used. Turbo cache reads and writes were disabled.
OS filesystem caches were not cleared. All four samples exited zero.

- pnpm: 11.406 s and 9.904 s; mean 10.655 s.
- Turbo: 8.320 s and 7.982 s; mean 8.151 s.
- Observed reduction in mean wall-clock time: 23.5% (2.504 s).

**Decision:** positive preliminary evidence for a cache-disabled Landing
pilot; no general runtime cutover or speed guarantee. Two samples per
variant on a single Linux machine are not a robust benchmark of all
workspaces. Multi-workspace timings, warm generated-output behavior,
failure propagation and actual Windows execution remain unverified.
Keep the current hook until these gates are satisfied. Do not enable
Turbo caching or change CI selection based on this experiment.

## Multi-workspace runtime benchmark (2026-11-24)

Used an isolated archive of main `8e58422c6e6512311eaf23ba2e6f2791ebffb957`
(merged #785), with a frozen-lockfile install on the same Linux machine.
The initial direct pnpm attempt failed during Admin Next type generation:
`GYM_API_INTERNAL_URL` was missing. It is excluded from the timings.
Repeated both variants with the CI loopback URL
`http://127.0.0.1:3001`, `CI=true`, and telemetry disabled.

Compared four direct pnpm commands (Landing lint/typecheck, then Admin
lint/typecheck) with one Turbo invocation containing the same four task IDs,
`--only --env-mode=loose --cache=local:,remote: --concurrency=1`.
For each variant, cleared both apps' `.next` directories and top-level
TypeScript build info before the first sample; retained generated files for
the second sample. OS caches were not cleared. All measured runs exited zero.

| Generated output | pnpm (s) | Turbo (s) |
| ---------------- | -------: | --------: |
| Cleared          |   16.744 |    15.440 |
| Retained         |   11.575 |    12.048 |

Turbo reduced the cleared-output sample by 7.8% but was 4.1% slower
with retained output. One sample per condition is not enough to infer
a reliable speedup. A deliberate Landing lint failure in the temporary
archive returned exit code 7 from Turbo, with three of four tasks successful.
The real task order differed from the direct pnpm sequence, so task ordering
must not be assumed equivalent.

The pre-push suite also exercises actual Turbo execution with a temporary
two-package fixture: an inherited environment variable must reach both
tasks and a controlled task failure must propagate exit code 7. The
fixture never runs real application checks or modifies the working tree.

**Decision:** retain direct pnpm pre-push commands for now. The multi-workspace
results are mixed, and actual Windows application execution has not been
verified. Do not enable caching or change CI routing. The synthetic
runtime test is a cross-platform contract probe, not proof of equivalent
application behavior or faster hooks.

## CLA12 — static command policy consolidation (2026-12-07)

On the stacked CLA11 baseline
[`c16f701e`](https://github.com/sauron9521/ovranto/commit/c16f701e1ec36d86de1c0a0d9b3cc932e4377751),
consolidate the duplicated fixed-command declarations in
`scripts/pre-push-checks.mjs`. A single ordered scope-to-workspace task
table now supplies the scoped command plan and the Windows shell
allowlist. Full-check commands have one shared declaration. Returned
command arrays are copies, so callers cannot mutate the static policy.
Untrusted filenames still go directly to Node/Prettier, never a shell.

The ref/diff parser, classifier, exact task order, Prisma generation,
formatting fallback, full checks and failure propagation are unchanged.
No new dependency, Turbo cache or CI routing change. A regression test
checks exact commands and Windows invocation shape for all 128
combinations of the seven representative workspace paths (including
shared API-client consumer propagation). Another tests full-plan order,
mutation isolation and invalid workspace/task pairs. Existing real Git,
Windows argument-safety, Turbo dry-run and synthetic runtime fixtures
remain in place.

Local Linux evidence: all 36 pre-push and 45 selector tests passed.
The previous mixed Turbo runtime measurements still do not justify
replacing direct pnpm execution. This consolidation reduces duplicated
policy maintenance, not measured hook duration. Real Windows execution
and required hosted CI remain separate acceptance gates.
