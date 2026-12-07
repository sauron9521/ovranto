# Git workflow and repository hygiene

Use a protected `main` as the single permanent branch. Start bounded changes
from a verified current `origin/main` in an isolated worktree, particularly if
another checkout has changes. Use descriptive `feat/`, `fix/`, `refactor/`,
`infra/`, `ci/`, `docs/`, `test/`, or `chore/` branches.

Independent PRs target main. For dependent changes, explicitly document the
dependency and retarget the child only after the parent is merged and the
remaining diff has been checked. The owner retains merge approval; existing
Husky, required CI, exact-source release and staging gates remain authoritative.

## Read-only diagnostics

- `pnpm git:doctor` — local branch, worktree and main divergence summary.
- `pnpm git:status` — summary plus registered worktrees.
- `pnpm git:cleanup` — dry-run by default, without live evidence.
- `pnpm git:cleanup --github` — query live GitHub refs and PR history via Git and
  authenticated GitHub CLI. Add `--json` to any command for full branch details.

Run from any worktree of the repository with local main and origin/main present.
The diagnostic commands never fetch, prune, stash, switch, delete, or rewrite refs. A stale
tracking main, failed network query or incomplete open PR inventory cannot
authorize a cleanup candidate. Merged PR history is bounded to 2,000 entries;
unmatched branches remain subject to manual review.

## Candidate evidence

A candidate must not be main, registered in any worktree (even stale), associated
with an open PR, or present on the live origin. Its exact local tip must either
be reachable from the verified main or match the head of a same-repository PR
merged into main whose merge commit remains reachable from main.

A gone upstream or branch name alone is not evidence of integration. Squash
merges require exact PR head evidence rather than relying on branch ancestry.
A candidate is advisory, not authorization to delete. Recheck live evidence and
worktree state, preserve recoverable refs and local changes before any future
mutation. Never remove worktrees with uncommitted or untracked changes.

Use Git's worktree removal command for completed clean worktrees instead of
deleting their directories directly. Investigate stale or locked records before
pruning them. Do not reset a dirty main to synchronize it.

## Explicit local branch cleanup and recovery

Stop other Git operations (including concurrent agents, worktree creation and
branch changes) before applying or restoring. Git cannot atomically lock the
worktree registry together with refs; `--exclusive` is an operator assertion,
not a repository-wide lock.

First review `pnpm git:cleanup --github` and copy the exact branch and full SHA
from the candidate table. Archive one branch at a time:

```sh
pnpm git:cleanup --github --apply --exclusive --branch feat/example --sha FULL_OID
pnpm git:restore --exclusive --branch feat/example --sha FULL_OID
```

Replace FULL_OID with the actual full object ID. Apply refreshes live evidence,
rejects non-candidates and rechecks worktree registration. An atomic Git ref
transaction verifies the tracked main and selected branch tip, creates (or
verifies) a recovery ref, and deletes only that local branch. A changed tip,
missing proof or conflicting recovery ref fails closed.

Recovery refs live under `refs/ovranto/cleanup/<sha>/<branch>`. They are local,
not ordinary branches, and are not pushed by the normal branch push. They retain
the exact commit and its history, not a separate copy of reflogs or uncommitted
files. Local branch configuration is left untouched. Restore recreates the
original branch only if it is absent, and retains the recovery ref. List
backups with `git for-each-ref refs/ovranto/cleanup`. No automatic expiry,
remote deletion, worktree pruning or batch apply is provided. Do not use mirror
pushes or delete recovery refs without a separate retention decision.

## Worktree lifecycle

Use `pnpm git:worktree` to list registered worktrees and review their status;
`pnpm git:worktree --json` produces a machine-readable inventory. A missing
directory is not proof that its private index or detached commits are disposable.

After stopping other Git operations, inspect and explicitly select one completed
worktree by its absolute path and full HEAD SHA:

```sh
pnpm git:worktree remove --apply --exclusive --path /absolute/worktree --sha FULL_OID
```

Primary, current, locked and main worktrees are protected. Existing worktrees
must have no tracked, untracked or ignored files reported by Git. A missing
checkout must have a readable index with no staged changes. In-progress
operations and ambiguous metadata are rejected. Review any external or
temporarily unavailable filesystem before treating a path as missing.

Before native non-force worktree removal, the command copies private Git
metadata into the common Git directory under `ovranto-worktree-recovery/<id>`,
writes a manifest, and retains HEAD and reflog commit endpoints under
`refs/ovranto/worktrees/<id>/<sha>`. Use the recorded SHA to recreate a
detached checkout with Git if needed; the metadata copy is for manual forensic
recovery, not an automated registry restore. The backup is local, not an
off-host backup, and cannot recover files already missing from disk. If removal
fails after backup creation, recovery data is retained.

The command never deletes a branch, uses force, or performs global pruning.
Exclusivity is an operator assertion, not an atomic worktree lock. Apply one
reviewed entry at a time; no automatic expiry or batch operation is provided.
