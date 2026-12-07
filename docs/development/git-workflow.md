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
- `pnpm git:cleanup` — dry-run only, without live evidence by default.
- `pnpm git:cleanup --github` — query live GitHub refs and PR history via Git and
  authenticated GitHub CLI. Add `--json` to any command for full branch details.

Run from any worktree of the repository with local main and origin/main present.
The tools never fetch, prune, stash, switch, delete, or rewrite refs. A stale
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

This foundation intentionally provides no apply mode or automatic cleanup.
