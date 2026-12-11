# Git workflow and repository hygiene

## Current workflow: single-agent GitHub Flow

The owner has retired mandatory Agent Registry coordination. GitHub Issues and
PRs are authoritative for new work; use one primary implementation agent, a
unique branch, and an isolated checkout. A separate clone may be used while the
home PC is offline. Batch related commits and update the branch only as needed
for final review. Required CI, owner-only merge and all release gates remain.

The tracked `git-coordination-mode.json` selects the new workflow in updated
checkouts. Ordinary task start and first publication no longer need claims or
heartbeat. For existing PR updates use a normal non-force push on the owned
branch, with the installed hooks. GitHub web/API authoring follows
CONTRIBUTING.md. The registered update/resume and stack lifecycle are retired
for new work; do not start new Registry tasks.

The AGT01–AGT13 sections below describe the historical protocol and recovery
evidence, not mandatory steps for new work. Keep all existing refs, claims,
worktrees, uncommitted changes and backups intact. Old checkouts may still
enforce the old mode. Existing maintenance protections remain in place: if
historical claims block local cleanup or synchronization, review them separately
with the owner rather than deleting or editing the registry. DISK06 is not
implicitly completed by this policy. Do not resume an old task until its scope
and ownership have been reviewed.

Use a protected `main` as the single permanent branch. Start bounded changes
from a verified current `origin/main` in an isolated, task-owned worktree,
even when the primary checkout is clean. Use descriptive `feat/`, `fix/`, `refactor/`,
`infra/`, `ci/`, `docs/`, `test/`, or `chore/` branches.

Independent PRs target main. For dependent changes, explicitly document the
dependency and retarget the child only after the parent is merged and the
remaining diff has been checked. The owner retains merge approval; existing
Husky, required CI, exact-source release and staging gates remain authoritative.

## Parallel agent coordination (AGT01)

The root [AGENTS.md](../../AGENTS.md) is the common instruction entrypoint for
new and resumed sessions. Chat history and memory are not authoritative
coordination state. Read the rules at the verified live main revision, not
only the copy in an older task branch. Do not automatically execute tooling
from an unreviewed revision.

### Start or resume a task

1. Inspect the current repository, live main, worktree inventory and active
   Issues/PRs. Use `git:health --github`, `git:worktree` and
   `git:sync --check-base` from an up-to-date tooling checkout. Inspect
   existing PR descriptions and changed paths; a local-only report is not
   evidence of live GitHub state. If live main is stale, coordinate a verified
   fetch using the main synchronization guidance below.
2. Reuse an existing Issue when applicable. Tell the owner the task ID,
   intended paths (including shared/generated files), dependencies, exact base
   SHA, unique branch and absolute worktree path. Check for overlapping active
   or unpublished work with the owner before creating the worktree. Do not
   claim an existing branch or directory based on its name alone.
3. Use the documented `git:start` dry-run and apply flow for independent
   implementation. Read-only audits may inspect existing checkouts without
   changing them. Never run writes, dependency installs or code generation in
   another task's checkout. If taking over a task, explicitly agree ownership
   and verify its current HEAD, staged/untracked state and PR first.
4. Recheck scope on resume, before adding new shared paths, and before
   publication. If a conflict or missing coordination evidence appears,
   preserve the worktree and ask the owner to resolve ownership or sequence
   the tasks. Do not silently overwrite another task's changes.

### Scope and shared resources

| Situation                                                     | Required coordination                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| Disjoint application paths and no shared resources            | Independent branches and parallel CI                          |
| Same files or overlapping module contracts                    | Agree ownership or sequence dependent changes                 |
| Prisma schema, migrations, public API or generated API client | Coordinate as one contract change or explicit dependency      |
| Root dependencies, lockfile, Git hooks or CI                  | Serialize changes to the shared surface                       |
| Deployment, staging or production configuration               | Owner-approved resource and rollout coordination              |
| Database tests, ports, containers or generated outputs        | Task-isolated resources; never reset another task's resources |
| Global Git maintenance or recovery                            | Owner-confirmed exclusive access                              |

The examples are not permissions: changes in different applications can still
overlap in shared packages, contracts and generated artifacts. Use the stacked
PR procedure below for a genuine dependency; otherwise target main.

### Publish, merge review and handoff

Use `git:pr` after local quality gates. Include task ID or Issue, scope,
base/head SHA, dependencies and test evidence in the PR description. Update
only the task-owned PR with fresh evidence. Do not treat API publication as
a hook bypass: if explicitly using GitHub web/API authoring, follow
[CONTRIBUTING.md](../../CONTRIBUTING.md), run applicable local checks, and
disclose that local hooks did not execute.

Use `git:merge-plan` to recommend one owner-approved merge at a time.
Recompute after the preceding main CI succeeds; if a PR is behind, update
only its own branch through a reviewed, non-rewriting operation and rerun
the required checks. Do not merge on the owner's behalf. Run `git:finish`
after confirmed merge and report remaining cleanup; it is not deletion.

Every handoff (including a blocked or interrupted task) records:

- Task/Issue and owner-agreed scope, dependencies and status.
- Branch, absolute worktree path, base SHA and latest head SHA.
- Changed paths, local checks and exact-head CI evidence or limitations.
- PR number/link if published, next action and unresolved blockers.

Unpublished and dirty work is still owned work. A closed chat, stale
timestamp, missing directory, gone upstream or idle process list does not
authorize another agent to take over or clean it.

### Current coordination boundary

AGT01 is a procedural policy, not an enforced cross-agent lock. AGT02 provides
local registry storage and AGT03 provides snapshot conflict inspection;
AGT04 provides a cooperative Linux repository lock primitive. AGT05 exposes
the coordination CLI and AGT06 guards sensitive Git CLI operations.
Confirm overlapping or unpublished task ownership with the owner. The owner confirms that all other
Git operations are stopped before any `--exclusive` operation; normal Git
does not enforce this assertion. Periodic health reporting remains read-only.
Do not run global pruning, force removal, mirror pushes or delete recovery
refs as routine maintenance.

## Local task registry (AGT02)

`scripts/agent-registry.mjs` is the storage and validation contract for the
future agent CLI. It exposes `readRegistry`, `registerTask` and `updateTask`
as programmatic storage functions. Use the AGT05 CLI for reviewed live
registration, not direct calls to these functions; use disposable Git
repositories for tests.

### State and ownership

A versioned JSON blob is referenced by
`refs/ovranto/agents/registry-v1` in the repository's common Git storage.
All linked worktrees of one clone share this ref. Separate clones, machines
and GitHub-only sessions do not automatically share it. The ref is not a
branch, is not part of normal branch pushes and must never be mirror-pushed
or published. Keep task labels and paths non-secret; never store credentials,
chat transcripts or user data. The registry is local, not an off-host backup.

| Field                 | Meaning                                                                     |
| --------------------- | --------------------------------------------------------------------------- |
| id, owner, title      | Stable task identity, cooperative owner label and short title               |
| scopes                | Literal repository-relative paths/prefixes; dot means the entire repository |
| branch, worktree      | Intended task branch and normalized absolute local path                     |
| baseSha, headSha      | Full Git object IDs; head is initially null                                 |
| issueNumber, prNumber | Optional positive GitHub identifiers                                        |
| dependencies          | Other task IDs; no self-reference                                           |
| status                | Planned, active, blocked, PR open, finished or cancelled                    |
| createdAt, updatedAt  | UTC timestamps, including the last explicit update                          |

Use distinct IDs for distinct tasks. Active records cannot claim identical
branch names, worktree paths or non-null PR numbers; finished and cancelled
records are retained and immutable. Task ID, branch, worktree and initial base are immutable; ownership can change only through the explicit AGT10 handoff.
update status, head, PR, scopes and dependencies through the owning record.
A recorded PR number cannot be replaced. A finished record requires a head
and PR number, but recording that state is not verification of a merged PR.
Use the AGT05 finish command to validate actual Git/GitHub evidence
before marking completion or releasing an ownership claim.

### Read and update contract

Read returns `{ revision, state }`, where revision is the exact blob object
ID, or null only for an absent registry. State has schemaVersion 1, a
monotonically increasing generation and a task array. Unsupported schemas,
malformed records, symbolic refs, missing objects and ambiguous active
ownership fail closed. Read performs no network or checkout mutation.

Registration requires the explicit expected revision, task identity, owner,
title, scopes, branch, worktree, base SHA, nullable Issue number and dependency
IDs. It creates a planned record; the path need not exist yet. Updates require
the expected revision, task ID, owner and allowed changes. An empty update
can record activity. Timestamps never authorize takeover, expiration, removal
or closure. Terminal records are retained rather than deleted.

Every update writes a validated blob and uses Git's compare-and-swap ref
update with the exact previous revision (or the zero object ID for creation).
Concurrent writers cannot silently lose a committed update. A losing writer
must reread and review ownership and scope; never blindly retry a stale
mutation. The current snapshot is retained by its ref; previous blobs are
not a guaranteed audit history. Registry writes do not change branch tips,
indexes or worktree files. The owner label is a cooperative identity, not
authentication or a security boundary.

This is not a reservation of the actual filesystem, PR, database or Git
worktree. AGT03 inspects lexical scope overlaps, but real filesystem aliases,
external evidence reconciliation, lock integration across Git operations,
stale task recovery and operator commands remain separate concerns.
Do not rely on this module to permit cleanup or override AGT01.

## Registered task conflict inspection (AGT03)

`scripts/agent-conflicts.mjs` exposes `classifyTaskScopes(scopes)` and
`inspectTaskConflicts({ cwd, proposal })`. These are programmatic,
read-only functions, not operator commands. The proposal supplies task ID,
owner, literal scopes, branch, normalized absolute worktree, dependency IDs,
and nullable Issue and PR numbers. On resume, use the registered identity;
do not exclude another task just because it has the same owner.

The detector compares the proposal with the validated AGT02 snapshot.
Planned, active, blocked and PR-open records retain their claims regardless
of age. Finished and cancelled records release only their registered
claims; this is not evidence that the underlying worktree or PR is safe
to reuse. A terminal task ID cannot be reused.

### Conflict policy

| Group                  | Examples of paths requiring coordination                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| Literal scope          | Same file, parent/child directory or repository-wide dot scope                              |
| Database schema        | Prisma schema, migrations, configuration and generated Prisma client                        |
| API contract           | API interfaces, OpenAPI, API client, core DTO/type/contract surfaces and public entrypoints |
| Workspace dependencies | Root and workspace manifests, lockfile, workspace configuration and patches                 |
| CI and hooks           | Workflows, composite actions, Husky, CI scripts, pre-push checks and Turbo configuration    |
| Deployment             | Infrastructure, Dockerfiles and deployment/release/staging scripts                          |
| Agent coordination     | AGENTS.md, this guide and agent/Git tooling                                                 |

Path comparisons use segment boundaries, Unicode NFC and case-folding by
lowercasing as a conservative policy. A broad directory includes its
potentially shared files; declare narrow paths when appropriate. Same-named
branches, overlapping absolute worktree paths, identical non-null Issue or
PR IDs and conflicting task identity also require coordination. An explicit
dependency must be recorded finished; missing, cancelled, unfinished or
cyclic dependencies block independent work. A finished registry record is
not verified GitHub merge evidence.

The rules classify declared repository paths, not runtime activity or
the semantic contents of files. For example, declare the API schema and
generated client paths when a change affects them, even if the initial
edit is in a frontend application. Shared databases, ports, containers,
symlinks, filesystem aliases and production resources still require explicit
owner coordination. The resource groups are intentionally conservative
and not an exhaustive dependency graph.

### Snapshot result

The report returns the exact registry revision, generation, task ID,
classified resource groups, conflicts and status. Each conflict identifies
the other task and, where applicable, a representative overlapping path
pair or shared group. `blocked` requires coordination; do not override
it simply because the changes are in different files.
`no-registered-conflict` means only that no conflict was found in this
snapshot. An absent registry is not a complete inventory.

Inspection never mutates refs, indexes, task state or checkout files and
does not contact GitHub. The subsequent integration must use the inspected
revision for any compare-and-swap registry mutation, recheck on a changed
revision, and reconcile live Git/GitHub evidence. AGT03 does not enforce
the policy at register/update time and does not reserve resources. Until
the AGT07 rollout is complete, the owner remains responsible for coordinating unpublished
and overlapping work under AGT01.

## Cooperative repository lock (AGT04)

`scripts/agent-lock.mjs` exports `withRepositoryLock(options, operation)`
and `RepositoryLockBusyError`. This is a synchronous programmatic
primitive, not a package command or an automatically installed Git hook.
AGT05 uses this primitive around its coordination commands, and AGT06 wraps
the sensitive Git CLI entrypoints.

The Linux implementation uses util-linux `/usr/bin/flock` on an open file
descriptor for a persistent, owner-private file named
`ovranto-agent-coordination-v1.lock` inside the real common Git directory.
All linked worktrees in one clone resolve the same file. Separate clones
or machines do not share the lock. Non-Linux platforms or unavailable
flock fail closed; there is no unlocked fallback. Use a local filesystem
with reliable flock semantics.

### Acquisition and lifetime

- Exclusive mode allows one holder; shared mode permits concurrent shared
  holders but excludes an exclusive holder. Use exclusive mode for
  coordinated read-check-mutate sequences. A shared lock does not grant
  write permission.
- Default acquisition is nonblocking; optional waitMs is an integer from
  zero to 30,000 milliseconds. Contention raises RepositoryLockBusyError
  (code AGENT_LOCK_BUSY); reread evidence before retrying.
- The file persists after release. Never unlink, rename, truncate or
  replace it as a way to unlock. Its presence does not imply a held lock.
  Symbolic links, hard-linked or nonregular files, wrong ownership and
  group/other permissions are rejected.
- Nested acquisition of the same repository in one process is rejected,
  including attempted shared-to-exclusive upgrades. Compose operations
  under one outer critical section instead.
- The callback must finish synchronously. Exceptions close the descriptor.
  Process death releases it when the last inherited descriptor closes;
  no timestamp-based expiry, PID takeover or manual stale-lock deletion.

Example of the programmatic contract for future integration:

```js
import { withRepositoryLock } from './scripts/agent-lock.mjs';

const head = withRepositoryLock({ mode: 'shared', waitMs: 1000 }, ({ run }) => {
  const result = run('git', ['rev-parse', 'HEAD']);
  if (result.error || result.status !== 0) throw new Error('Git failed');
  return result.stdout.trim();
});
```

The supplied synchronous runner executes an argument array without a
shell, inherits the locked descriptor as fd 3, and returns the spawnSync
result. Check errors, signals and exit codes explicitly. It is invalid
after the callback returns. The child retaining that descriptor keeps
the lock if the parent dies. A child or descendant that closes the
descriptor is not independently protected. Do not launch detached or
asynchronous mutations, use arbitrary callbacks that leave live children,
or assume this primitive cancels a process tree. Integrations must retain
the descriptor throughout the actual operation and reconcile incomplete
operations after a crash. The bounded wait applies to acquisition, not
to the entire operation.

### Integration boundary

AGT04 only provides cooperative mutual exclusion. It is not an operating
system permission boundary; other processes using raw Git or older tooling
may ignore it. It does not lock GitHub, reserve a task for the duration of
a chat, or establish that a repository is clean. Never treat obtaining the
lock as proof that no other agent owns a task. Keep the existing
owner-confirmed exclusivity requirement for maintenance. AGT05 uses this primitive around its registry conflict checks and CAS
updates. AGT06 integrates sensitive Git CLI operations; registry validation
and live evidence remain required. Do not initialize live coordination data just to test locking.

## Agent coordination CLI (AGT05)

Use the CLI from an up-to-date tooling checkout on Linux. It shares state
across linked worktrees in one clone. It does not automatically coordinate
separate clones, GitHub-only sessions, raw Git, or older tool versions.
Every command takes a cooperative shared lock for inspection or an
exclusive lock for apply. The lock file may be created even by a read
command; dry-runs do not initialize or mutate the task registry.

| Command                | Purpose                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `pnpm agent:status`    | List recorded tasks, registry revision and generation                                  |
| `pnpm agent:doctor`    | Review unregistered/missing worktrees, mismatched heads and recorded conflicts         |
| `pnpm agent:check`     | Inspect a proposed or existing task against registered claims                          |
| `pnpm agent:start`     | Plan or register a new independent task before creating its worktree                   |
| `pnpm agent:heartbeat` | Verify the owned checkout, record activity, head, additive scope and exact open PR     |
| `pnpm agent:finish`    | Record completion only after verifying the exact merged PR and clean recorded checkout |

Status and doctor are local-only. Doctor reports unregistered worktrees,
not whether they can be removed. No stale timestamps expire a claim.
A successful check means no registered conflict in the inspected snapshot,
not that external work, runtime resources or live PRs are safe.

### Register and begin a task

Prepare a JSON registration file outside the repository with these exact
fields. Replace the example path and full base SHA with reviewed values.

```json
{
  "id": "trainer-editor",
  "owner": "trainer-agent",
  "title": "Trainer editor improvements",
  "scopes": ["apps/trainer/src/features/editor"],
  "branch": "feat/trainer-editor",
  "worktree": "/absolute/worktrees/trainer-editor",
  "baseSha": "0123456789012345678901234567890123456789",
  "issueNumber": null,
  "dependencies": []
}
```

Inspect open Issues/PRs, live main, unregistered worktrees and resource
ownership under AGT01. Then run:

```sh
pnpm agent:status
pnpm agent:doctor
pnpm agent:check --file /absolute/task.json
pnpm agent:start --file /absolute/task.json
```

Start additionally checks the live base and absence of the branch and
worktree, rejects nested registered paths and requires a canonical existing
parent. A reviewed start-plan contains the registry revision. To register,
use the same proposal and exact revision:

```sh
pnpm agent:start --file /absolute/task.json --apply --reviewed --revision absent
```

Use `absent` only if the plan reports a null revision; otherwise replace
it with the full reported registry SHA. All mutations require these flags;
`--reviewed` is an operator assertion that the exact inputs and external
evidence have been checked, not automatic verification of other chats.
On contention or a changed revision, repeat inspection and review, never
blindly retry. The registration creates a planned record only. Run
`git:start` separately with the exact branch, path and verified base;
if the base changes between commands, stop and coordinate recovery rather
than attaching a different checkout to the claim.

### Worktree activity and publication

Run heartbeat from the registered worktree, first without apply, then
repeat with `--apply --reviewed --revision REVISION` using its fresh plan:

```sh
pnpm agent:heartbeat --id trainer-editor --owner trainer-agent
pnpm agent:check --id trainer-editor --owner trainer-agent
```

Heartbeat checks canonical checkout path, branch, registered head, ancestry
from the recorded base and previous head, and hidden index/operation state.
It records active status and current head. An optional `--scopes-file`
accepts a JSON array with the existing scopes and additions; a conflicting
expansion fails and existing claims remain. Scopes cannot be removed by
heartbeat. Use `--blocked` to retain the claim while marking a blocker.
Dirty local work can be reported before publication, but not attached as
an exact clean PR head.

Publish through git:pr and run heartbeat with `--pr 123` before owner
merge. Record the new exact head again after any non-rewriting branch
update. PR heartbeat verifies the same-repository open PR targeting main,
branch, head SHA and live remote tip. A planned task must first be
activated without a PR. A closed or merged PR is not an open-PR heartbeat;
review the state before continuing.

### Finish

After owner merge and a verified fetch of main, from the task worktree:

```sh
pnpm agent:finish --id trainer-editor --owner trainer-agent
```

Review the plan and repeat with the same apply/review/revision flags.
Finish calls the existing Git finish evidence checks and requires the
recorded exact branch/PR head, clean worktree, reachable same-repository
merge into current main and no conflicting open PR. It only records the
finished state; it does not remove the branch or worktree. Cleanup
remains separately authorized. Cancelled/abandoned tasks, missing
worktrees, or unrecorded PRs already merged require manual reconciliation;
AGT09 supports cancellation only for verified unstarted planned reservations; started or abandoned tasks still require reconciliation. No automatic claim release is provided.

Exit codes are 0 for a completed command, 1 for invalid/incomplete
evidence or lock contention, and 2 for review findings or a blocked
conflict report. AGT05 performs no Git branch/worktree creation, pushing,
merging, fetching or cleanup. It validates declared scope and, when attaching a PR, its committed net diff
against the verified main merge base. Registry writes still use CAS.
AGT06 guards the Git lifecycle; maintain the owner coordination rules
and do not infer permission from a claim.

## Guarded Git lifecycle (AGT06)

The current Git CLI takes the same cooperative exclusive lock as the agent
CLI around start, PR publication, branch archive/restore, worktree removal,
main synchronization and stack promotion. This includes the start and
publication plans. Direct synchronous Git/gh children of these guarded
operations inherit the lock descriptor. Read-only diagnostics stay
read-only; the hygiene report marks nonterminal claimed branches as
registered-agent-task, and health compares the registry revision when
checking snapshot consistency.

### Rollout boundary

An absent registry preserves the legacy start/publication workflow, with
the cooperative lock. The first registration activates the guarded mode
for this clone; the guard remains active even when all tasks are terminal.
Do not remove the registry ref to disable the guard. Before initialization,
the owner must review existing worktrees, branches and PRs, reconcile
unregistered tasks, and arrange for all sessions to use the current
tooling. An existing unregistered task cannot be adopted automatically.
Follow the AGT07 acceptance and rollout checklist below. Passing fixture
tests alone does not authorize activating a live clone.

For a new independent task, register its scope through the reviewed
agent:start protocol. Set the following task identity in that session
before running the Git CLI:

```sh
export OVRANTO_AGENT_TASK_ID=trainer-editor
export OVRANTO_AGENT_OWNER=trainer-agent
```

These are cooperative identifiers, not authentication credentials.
git:start requires the exact planned branch, canonical worktree path and
registered base. The existing live-main check still applies. If the
base advances before creation, stop and reconcile the planned record.
After creation, activate the task using agent:heartbeat. Before publication,
record the exact current HEAD with heartbeat, and resolve any conflicts
or additive scope expansion.

git:pr requires an active or PR-open claim matching the current checkout
and recorded HEAD, a conflict-free registry snapshot, and the existing
clean-checkout, verified-base and hook requirements. The committed net
diff against current main must stay within the declared literal
repository-relative paths or directory prefixes. Rename detection is
disabled for the path check so both removed and added names are checked.
Path coverage is case-sensitive; invalid path encodings require review.
This is a net committed diff check, not a scan of every intermediate
commit, ignored file, runtime resource or uncommitted editor change.

After publication, record the exact open PR through heartbeat. A recorded
PR cannot be silently replaced; keep the task claim until agent:finish
verifies the merge. A failed push, PR creation, heartbeat or process crash
may leave a partial state. Inspect actual branch, worktree, remote and PR
evidence before retrying; do not blindly repeat or discard the claim.

### Reconcile a merged standalone PR with a stale registered head

Use this recovery path when a standalone PR was squash-merged after GitHub's
head advanced without a heartbeat. Run from the original clean task worktree.
Use normal `agent:finish` when GitHub and the Registry already agree.

```sh
pnpm agent:reconcile-merged --id task-id --owner task-owner \
  --expected-head FULL_MERGED_PR_HEAD --merge-commit FULL_SQUASH_SHA
pnpm agent:reconcile-merged --id task-id --owner task-owner \
  --expected-head FULL_MERGED_PR_HEAD --merge-commit FULL_SQUASH_SHA \
  --apply --reviewed --revision REVIEWED_REGISTRY_REVISION
```

Fetch and verify current main and obtain the exact GitHub PR head object
before the dry run if it is missing locally. A fetch of
`refs/pull/PR_NUMBER/head` can obtain the object without moving the task branch.
Review the reported PR number, recorded and merged heads, squash commit,
main SHA and exact-head workflow results. The squash must be reachable from
main with one parent, an identical tree to the merged head and changes within
the existing registered scope. The merged head must descend from the recorded
head and the squash parent. Active dependents require separate review.

Apply repeats the checks under the repository lock and atomically records the
verified merged head and finished status using the inspected Registry
revision. The worktree and branch remain at their existing revisions. Their
retirement remains a separately reviewed operation.

### Updating a registered open PR (AGT08)

After recording an open PR with heartbeat, review its current exact head
and scope. Reserve any additive scope before editing, while the recorded
head still matches the open PR. If main has advanced, fetch and verify
origin/main without synchronizing the primary checkout during active
claims. Merge the verified current main into the task branch without
rewriting history, commit the intended changes and run local checks.

From the owned task worktree, with its task identity environment variables:

```sh
pnpm git:pr --update --expected-head PREVIOUS_FULL_SHA
pnpm git:pr --update --expected-head PREVIOUS_FULL_SHA --apply
```

Use the exact previous SHA from the recorded PR and review the plan before
apply. This mode requires an initialized registry, an existing PR-open
claim, the same PR number, a clean checkout, a verified current main
ancestor, a descendant of the previous recorded head, and a committed
net diff inside the registered scope. The current remote and GitHub PR
head must agree with the previous SHA (or the exact intended new SHA for
a retry). Normal pre-push hooks run for a new push. No force flag, PR
creation, automatic merge or history rewrite is supported.

The update runs under the cooperative repository lock and pushes the
exact checked local commit. Recheck the remote afterward. The lock does
not serialize external GitHub changes; normal Git fast-forward rules
apply, and external writers must remain coordinated. If GitHub has not
yet reflected the new head, or a post-push check fails, inspect the exact
remote and PR before retrying. An exact already-updated head is idempotent.

After successful publication, run the reviewed heartbeat protocol with
the same PR number to record its new exact head. The old claim remains
until that step succeeds. Do not merge before recording the new head and
rechecking its CI and current main. A push may generate local declarations;
review and preserve or restore only those known generated changes in the
owned worktree before heartbeat. A closed or replaced PR, divergent
remote, or changed base requires reconciliation rather than blind retries.

### Recovering a pushed task without a PR

If an active task's push succeeded but PR creation failed and main advanced,
ordinary first publication and AGT08 cannot recover it. Keep the original
claim and recorded head. Review live remote branch, all PR history, current
main, registered scope and clean canonical worktree. If the remote equals
the recorded head and no PR exists, merge verified origin/main into the
owned task branch without rewriting history. Run local checks. Do not
heartbeat the new head before this recovery operation.

```sh
pnpm git:pr --resume-published --expected-head PREVIOUS_FULL_SHA --title "fix: example" --body-file /absolute/pr.md
pnpm git:pr --resume-published --expected-head PREVIOUS_FULL_SHA --title "fix: example" --body-file /absolute/pr.md --apply
```

This mode requires an active registered task without a PR, its exact
previous head, current main ancestry, preserved unmerged previous commit,
clean checkout, and in-scope net diff. It runs under the existing repository
lock, rejects missing or unexpected remote tips and prior PR history, and
uses normal hooks and a non-forced fast-forward push of the exact commit.
If the push succeeded but creation failed, retry after checking the exact
remote and local state; an already-open matching PR is returned without a
second creation. A closed, merged, foreign or divergent PR is a blocker.
External writers are outside the cooperative lock; coordinate them.
Record the exact new PR head through heartbeat before owner merge.
Never activate unreviewed tooling to recover a live task.

### Maintenance and limitations

The guarded maintenance commands reject all nonterminal registered claims,
even claims unrelated to the selected branch or worktree. This deliberately
conservative policy also requires the existing owner-confirmed exclusive
access and exact recovery evidence. A lock does not prove that no editor
or unregistered agent is working. A stale local main checkout may remain
behind while tasks are active; coordinate an explicit fetch of origin/main
and recheck the base without synchronizing the primary checkout.

Stack promotion is unavailable through the guarded CLI once the registry
has been initialized, pending a registered-task reconciliation protocol.
Do not bypass it with an older script. Read-only stack inspection remains
available.

The guard applies to current operator CLI entrypoints on Linux, not
arbitrary raw Git commands, imported low-level primitives, separate clones,
GitHub API calls or older versions of the scripts. It does not enforce
all file writes and cannot guarantee descendant processes retain fd 3.
Owner coordination, exact Git/GitHub evidence and normal CI gates remain
mandatory. No automatic merge, force push, automatic cancellation, registry adoption
or cleanup is introduced.

## Parallel rollout and acceptance (AGT07)

The end-to-end test suite is in `scripts/agent-parallel.test.mjs`. It
runs the actual operator CLI entrypoints in separate processes against
disposable Git repositories and linked worktrees, with a local bare
remote and fixture GitHub responses. It exercises concurrent registration,
replanning after contention, disjoint scopes, rejection of overlapping
scope, isolated commits, maintenance denial, normal pre-push hooks,
owner-simulated squash merges, stale-base rejection, non-rewriting
updates, exact PR finish evidence, and retry after push succeeds but PR
creation fails.

```sh
pnpm test:tooling scripts/agent-parallel.test.mjs
```

The tests do not contact production, create live PRs, prove live GitHub
CI policy, or activate the operator's real task registry. They complement
the individual registry, conflict, lock, CLI and Git lifecycle tests.

### Owner-reviewed activation checklist

Complete the following in order for each local clone:

1. Merge the coordination implementation through normal owner review and
   required CI. Verify current main and its push CI using the existing
   merge-plan evidence. Do not activate using an older script revision.
2. Ask the owner to confirm a maintenance window: all other sessions,
   automation and Git operations that may write repository state are
   stopped. Inventory local branches and worktrees, dirty/staged/untracked
   files, open PRs and unfinished Issues. Inspect agent:status and
   agent:doctor with the current tooling. An absent registry and an idle
   process list do not establish exclusivity.
3. Reconcile all unpublished or unregistered work with its owner.
   Preserve dirty worktrees, mismatched heads and closed-but-unmerged
   branches; do not infer abandonment from timestamps or PR names.
   Existing unregistered tasks cannot be automatically adopted. Finish
   them under reviewed legacy coordination before activation, or defer
   activation until a separate adoption procedure exists. Old completed
   worktrees may remain as explicitly reviewed, inactive recovery assets;
   do not repurpose or delete them merely to obtain a clean doctor report.
4. Synchronize a clean primary main with git:sync during the confirmed
   maintenance window. Preserve local changes first, if any. Verify the
   exact current tooling revision and ensure every new or resumed session
   will use it. Retire use of old CLI entrypoints, without destroying
   their checkouts. Review any scripts, timers or local workflows that
   perform Git mutations; they must respect the same coordination rules.
5. Choose a real, bounded first independent task and review its exact
   registration plan against current main, active Issues/PRs and the
   worktree inventory. Apply the reviewed registration only after the
   owner approves activation. The first registration activates guarded
   mode; do not register disposable live tasks simply to test it.
6. Verify agent:status from the primary and new linked worktree, run the
   planned start and heartbeat protocol, and retain the claim throughout
   development and publication. Review agent:doctor findings rather than
   assuming all pre-existing worktrees belong to the new registry.
   Add further independent tasks only after their separate reviewed
   plans. Recheck merge-plan before each owner merge and verify the exact
   PR through agent:finish afterwards.

Do not delete the registry ref or lock file to roll back activation.
If an operation stops partway through, inspect the exact task, branch,
worktree, remote head and PR before repeating it. In particular, a
successful push followed by failed PR creation retains the original
claim and permits retry with that exact remote head after fresh review.
If main advanced between registration and start, or a task cannot reach
a verified merged PR, retain its claim and escalate for reconciliation;
use AGT09 cancellation only for a verified unstarted plan. Started-task cancellation, adoption and plan rebasing remain unsupported.
Do not write the registry directly to make an operator report green.

### New and resumed sessions

The owner can open separate conversations for Trainer, Admin, API,
Mobile or infrastructure. Each session reads the current main AGENTS.md,
checks the shared registry and open PRs, and registers its actual narrow
scope before editing. Use the exact task identity for Git CLI calls.
Before broadening scope, heartbeat with an additive scope declaration
and fresh reviewed revision. If a conflict is reported, stop the
overlapping part and coordinate with the owner; do not claim unrelated
paths merely to avoid the detector.

The shared registry is the durable local coordination record, not chat
memory. A handoff includes the task ID and owner, branch, worktree,
base/head, scope, PR and checks. Resume by reading current evidence, not
by creating a duplicate task. The owner retains merge authority and
coordinates cross-clone sessions, raw Git, shared runtime resources and
legacy work outside the registry.

## Cancelling an unstarted reservation (AGT09)

If a planned task cannot start (for example, main advanced after
registration), the owner may review cancellation of that reservation.
From the current tooling checkout run:

```sh
pnpm agent:cancel --id trainer-editor --owner trainer-agent
pnpm agent:cancel --id trainer-editor --owner trainer-agent --apply --reviewed --revision FULL_REGISTRY_SHA
```

Use the exact revision returned by the dry-run. Confirm the task owner
has stopped and there are no unpublished external changes. The command
requires planned status, null head and PR, no nonterminal task depending
on it, and no existing worktree path or overlapping registered checkout.
It checks local branches, remote-tracking refs, the live origin branch
and same-repository PR search history. Missing or unavailable evidence
blocks cancellation. The original base need not still be current, so
a stale plan can be released without altering its immutable base.

Dry-run takes the shared lock; apply repeats the checks under the
exclusive lock and uses registry CAS. It changes only the task status
to cancelled, preserving the record and releasing its scope claim.
It does not delete any file, ref, worktree, PR or Issue. Use a new task
ID for a later registration. A cancelled record is not evidence that
any dependency was fulfilled.

This is intentionally not a cancellation command for started, blocked
or published tasks, nor a recovery or adoption procedure. Historical
objects, external clones and raw Git activity are not an exhaustive
part of the check. The owner must still coordinate external work and
must not remove evidence to make cancellation pass. No expiry or
automatic claim release is introduced.

## Resuming and handing off a started task (AGT10)

After an interruption, read the current main guidance, inspect the
registry status and doctor report, then find the exact existing task
record. Do not create a replacement task or reset the registry. Check
the worktree, branch, index, HEAD, in-progress Git operations, live main,
open PRs and remote head. Preserve local changes. If publication was
interrupted, reconcile the remote and PR before retrying; if the PR was
merged, use the verified finish protocol instead of an open-PR heartbeat.
The same owner may resume with the reviewed heartbeat protocol once the
evidence is consistent. A missing worktree, unknown commit, divergent
remote or unresolved operation requires manual reconciliation.

For a different agent to continue the same started task, obtain explicit
owner approval and confirm that the previous agent has stopped writing
and that the receiving agent has accepted the handoff. Worktree-local
ignored artifacts, runtime processes, databases, credentials and external
clones must be reviewed separately. Save a handoff record with the check
results, remaining work, blockers, prior/new owner, exact head and revision.

From the canonical task worktree, using current tooling:

```sh
pnpm agent:handoff --id trainer-editor --owner trainer-agent --to-owner trainer-agent-two --expected-head FULL_TASK_HEAD
pnpm agent:handoff --id trainer-editor --owner trainer-agent --to-owner trainer-agent-two --expected-head FULL_TASK_HEAD --apply --reviewed --revision FULL_REGISTRY_SHA
```

Replace the placeholders with the reviewed full hashes. Dry-run requires
an active, blocked or PR-open task with the exact recorded head, clean
checkout, verified live main, in-scope committed changes, and no registered
conflicts. For an unpublished task, require no live branch or PR history;
for a published task, verify the existing open PR and exact remote head.
Unrecorded remote publication must be reconciled first. Apply repeats the
checks under the exclusive repository lock and compares the reviewed
registry revision. It changes only the owner and update timestamp; task
ID, base, head, scopes, dependencies, status, worktree and PR stay intact.
No claims are released and no files or refs are removed. The existing
registry schema is unchanged; it does not store a permanent ownership
audit trail. Keep the reviewed handoff evidence outside the registry.

The recipient sets the new task owner environment variable, checks the
existing claim and uses the reviewed heartbeat before editing. The former
owner must stop using the task. The current CLI rejects the former
identity after transfer, but cooperative identifiers are not credentials
and raw Git, old scripts and external writers are outside that guarantee.
Do not transfer a dirty checkout, unrecorded head, planned or terminal
task. This is not automatic stale-task takeover, worktree reconstruction,
adoption or cancellation of an already started task.

## Registry-aware stack consolidation planning (AGT11)

The first consolidation stage is deliberately read-only. Inspect an
existing, explicitly reviewed chain of two to four open same-repository
PRs before designing any consolidation operation. The root must be the
exact open PR of a registered task, targeting main. Every subsequent PR
must be a draft targeting the preceding branch and descend linearly
from that branch's exact live head. Use the existing task owner and
ordered PR numbers:

```sh
pnpm git:stack consolidation-plan --task trainer-editor --owner trainer-agent --prs 123,124,125
```

The plan requires a clean canonical root worktree, a consistent registry
revision, no registered root conflicts, verified live main and exact
remote PR heads. Child branches must not belong to another nonterminal
claim. It checks each child commit and the cumulative tracked diff
against the root's reserved scope, rejects omitted PRs sharing a stack
branch, bounds the inventory and commit ranges, and rechecks external
evidence before returning. The output records the root, tip, main,
merge base, individual steps, paths and registry revision. Missing local
objects or incomplete GitHub evidence block inspection rather than
triggering an implicit fetch.

A stale main ancestor produces main-integration-required. Otherwise
review-required means evidence is available for human review, **not**
merge readiness or permission to consolidate. Both states explicitly
return mutationAuthorized false. GitHub evidence is not an atomic
snapshot and does not prove external child ownership or absence of
unregistered work.

This command does not register child tasks, create branches or PRs,
update a root branch, close PRs, transfer claims, or merge anything.
There is no apply mode. The existing guarded stack promotion restriction
remains unchanged. Do not create an unregistered stack to exercise this
diagnostic. Until a coordinated stack lifecycle is implemented and
rolled out, accumulate related work in one registered PR using AGT08.
A subsequent stage must reserve stack ownership, protect all member
heads and reconcile partial publication and consolidation before
releasing any claim. Owner review, exact-head CI and current-main CI
remain mandatory.

## Stacked child reservation and draft publication (AGT12)

This is the implementation stage for a single child of a registered
root PR. **Do not activate it for live tasks until the consolidation and
reconciliation lifecycle is implemented and explicitly rolled out.**
Continue using AGT08 for related work in one PR in the meantime.
The following commands describe the protocol and can be exercised in
disposable test repositories. They are not permission to create a live stack.

The root must be an owned, recorded open Draft PR targeting main,
with a clean canonical checkout, exact local/remote/recorded head,
finished dependencies and no unrelated conflicting claims. At reservation,
the root must descend from verified current main. The owner must approve
the stack and stop editing, updating or readying the root while a child
exists. Review all open PR scopes and worktree evidence first.

Use current tooling, not scripts from stale worktrees. Supply exact
full object IDs in place of the placeholders. Every mutation requires
its own dry-run and reviewed registry revision. For example:

```sh
node scripts/agent-stack-child.mjs reserve --parent root-task --owner trainer-agent --id child-task --parent-head ROOT_HEAD --branch feat/example-child --path /absolute/worktrees/example-child --title "Dependent improvement"
node scripts/agent-stack-child.mjs start --parent root-task --owner trainer-agent --id child-task --parent-head ROOT_HEAD
node scripts/agent-stack-child.mjs publish --parent root-task --owner trainer-agent --id child-task --parent-head ROOT_HEAD --head CHILD_HEAD --title "Dependent improvement" --body-file /absolute/pr-body.md
```

For each reviewed plan, repeat that command with
`--apply --reviewed --revision FULL_REGISTRY_SHA`. Reserve first, then
start. Install isolated dependencies and run applicable local quality
gates in the child checkout; commit with normal hooks before publish.
The publication command verifies each child-only commit and the net
diff against the inherited scope, requires a linear history from the
exact root head and runs the native pre-push hook. The resulting PR is
a draft targeting the root branch, never main.

The child is an ordinary v1 registry record with the same owner and
scope, a single dependency on the root, no separate issue claim and
an immutable base equal to the root head. Only the exact reviewed pair
may share scope and resources in this CLI. Existing ordinary lifecycle
commands continue to report the overlapping claim/pending dependency
as conflicts: this is deliberate fail-closed compatibility, not an
error to bypass. Unrelated tasks still use the normal lifecycle.
No live schema migration is required.

Reserve persists the claim before creating a worktree. Start can
reconcile an already-created exact clean planned checkout after
interruption, but never adopts a divergent or dirty checkout. Publish
records the child PR only after the exact remote head and open draft
evidence have been confirmed. If push succeeds and PR creation fails,
preserve the claim and retry only the same reviewed head; do not force
push, remove refs or release the reservation. If evidence changes,
reconcile manually. Main may advance after reservation: the child
remains a draft and must not merge. Final main integration belongs to
the consolidation stage.

AGT12 supports one child per root and one initial draft publication.
It does not update a published child, create deeper stacks, ready/merge
PRs, close superseded PRs, finish a child or release claims after
consolidation. AGT11's existing advisory external-chain planner remains
unchanged and does not accept a separately registered child. The next
stage must reconcile registered membership and exact heads, combine
changes into a reviewed root PR and retire the child without losing
work. No automatic cleanup is introduced. Cooperative locks and
registry IDs are not distributed locks or authentication boundaries;
external writers and old sessions still require operator coordination.

## Registered stack consolidation and reconciliation (AGT13)

**Implementation and disposable acceptance fixtures only. Do not activate
a live stack until AGT14 and an explicit owner-reviewed rollout.**
AGT13 complements AGT12 for precisely one root and one published child.
AGT11 remains an advisory external-chain inspector. No schema migration,
global cleanup or ordinary guard relaxation is required.

Both claims must be PR-open, owned by the same agent, with identical
scope, a single child dependency on the root, and the child's immutable
base equal to the root's recorded head. The owner freezes edits and
ready/merge operations for both draft PRs and reviews unrelated open PR
scopes. The CLI checks both canonical worktrees, exact PR identities,
remote refs, all child-only commits, current registry revision and all
unrelated claims. No other task may depend on either member.

Use full reviewed object IDs, not the placeholders below. Each phase
defaults to read-only inspection; to apply, repeat the same arguments
with `--apply --reviewed --revision FULL_REGISTRY_SHA`. Recompute the
plan after any revision or evidence change. Save each plan and result
in the operator's handoff record.

```sh
node scripts/agent-stack-consolidation.mjs prepare --root root-task --child child-task --owner trainer-agent --root-head ROOT_HEAD --child-head CHILD_HEAD --main MAIN_HEAD
node scripts/agent-stack-consolidation.mjs publish --root root-task --child child-task --owner trainer-agent --root-head ROOT_HEAD --child-head CHILD_HEAD --main MAIN_HEAD --combined-head COMBINED_HEAD
node scripts/agent-stack-consolidation.mjs reconcile --root root-task --child child-task --owner trainer-agent --root-head ROOT_HEAD --child-head CHILD_HEAD --main MAIN_HEAD --combined-head COMBINED_HEAD
```

### Prepare, publish, reconcile

1. Prepare fast-forwards the root worktree to the exact child head.
   If the reviewed live main is not already included, merge main into
   that worktree without rewriting history or overwriting ignored files.
   Automatic integration is restricted to disjoint changed paths
   relative to the single merge base (including directory-prefix
   collisions). A combined merge must have the exact child and main
   parents; comparisons to both parents prove that neither side's
   changed tree entries were discarded or altered. Any overlap,
   unexpected tree, conflict, dirty checkout or missing evidence
   blocks the operation. Never reset the root to recover automatically.
2. Run all applicable local gates in the combined root worktree.
   Publish requires the exact reviewed combined head on current main
   and an executable native pre-push hook. It uses a non-force push
   of the immutable combined SHA to the original root branch.
   The original root PR remains a draft targeting main. No PR number
   is replaced. Both claims remain reserved.
3. Reconcile requires explicit review of the published combined head,
   the exact root draft and the unchanged child PR identity. If the
   child is still open, close it as superseded with a comment linking
   the root PR and combined SHA. Never request branch deletion.
   GitHub may recognize the child as already merged into the root;
   accept only verified exact terminal evidence whose merge commit is
   reachable from the combined head. An already-closed exact child can
   be reconciled because its commits are preserved in the root.
   If the child remote branch is absent after closure, its exact local
   checkout and recorded commits must still exist.

Only after confirmed terminal child evidence and exact combined root
publication does one registry CAS update the root head and retire the
child. The existing root remains PR-open. The child record is retained
as `cancelled` (superseded by consolidation), with original PR, head,
scope and dependency intact. This dedicated transition is not AGT09
cancellation of an unstarted task. It intentionally does not mark the
child finished: delivery to main has not occurred, and future
dependencies must target the root rather than a superseded child.
The root retains the entire inherited scope. The child branch and
worktree are retained. Independent registry entries are untouched.

### Partial failure and review boundary

Do not ready or merge either draft before reconciliation. Until the CAS
succeeds the two original claims keep ordinary conflicting lifecycle
operations blocked. An interrupted prepare at the exact child or valid
combined head can be inspected and retried with the same reviewed main.
After successful push with delayed GitHub evidence, or a pre-push
generated-file change, preserve the work and reconcile exact remote and
local evidence before retrying. Never force push. If closure succeeded
but the CAS failed, keep both claims and repeat the exact reconciliation
plan after verifying the closed/merged child; do not close it again.
If the CAS already succeeded, the retained cancelled child and updated
root are the completion evidence; do not re-run the mutation.

If main advances before publication, a new review is necessary. A
previously prepared merge on a different main, overlapping paths or
divergent external edits require manual reconciliation; the CLI does
not rewrite or discard them. If main advances **after** publication,
reconcile may use the original reviewed integration main provided it
is an ancestor of verified current main. This only retires a preserved
child; the root stays draft and must then integrate current main through
AGT08. No claim is released on missing or ambiguous evidence.
No automatic ready, merge into main, cleanup, claim handoff or
live-stack activation occurs. Owner review, current-main and exact-head
CI, and the ordinary merge plan remain mandatory. GitHub observations
are not atomic with Git or the registry; raw Git, external writers,
other clones and stale tools remain outside the cooperative lock.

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

## Main synchronization and fresh base

Use `pnpm git:sync` to inspect local main versus the cached origin/main,
without fetching or modifying the checkout. A dirty checkout, hidden index
entries, local-only main commits, a pending Git operation or a non-main
checkout blocks apply.

From any worktree, `pnpm git:sync --check-base` verifies that origin/main equals
the live remote main. This does not require a clean local main or modify refs.
If stale, fetch main explicitly and recheck before creating a new task branch:

```sh
git fetch --no-prune --no-tags origin refs/heads/main:refs/remotes/origin/main
pnpm git:sync --check-base
```

To advance local main, first resolve or separately preserve local changes and
stop other Git operations. Run only from the main checkout:

```sh
pnpm git:sync --apply --exclusive
```

Apply checks before fetching, fetches only main without pruning, verifies the
live remote and remote-history ancestry before advancing origin/main by
compare-and-swap, rechecks local state, then uses a native fast-forward-only
merge of the verified commit. It does not reset, stash, rebase, switch branches
or overwrite ignored files. A rejected merge can leave origin/main updated,
but must not discard local changes. Remote history rewrites and divergent main
require manual review. Exclusivity is an operator assertion; remote main can
advance after a successful snapshot. Recheck before creating new work.

If the primary checkout is still on an older revision without these scripts,
invoke the script from an up-to-date isolated worktree with an explicit working
directory of the primary checkout, for example:

```sh
cd /absolute/primary-checkout
node /absolute/current-worktree/scripts/git-sync.mjs
```

Use the same entry point with the apply flags only after the blockers are
resolved. Never replace the primary checkout merely to install the command.

## Task and pull request lifecycle

Start an independent task from a verified current origin/main, even when
the primary checkout is dirty. Specify an absent absolute worktree path
with an existing parent. Review the plan first, then add `--apply`:

```sh
pnpm git:start --branch feat/example --path /absolute/worktrees/example
pnpm git:start --branch feat/example --path /absolute/worktrees/example --apply
```

Install dependencies and Husky in the new worktree per the contributing
guide. Commit and run the relevant local quality checks. From that
worktree, prepare a nonempty PR description file (outside the checkout or
already tracked), and review the publication plan:

```sh
pnpm git:pr --title "feat: example" --body-file /absolute/pr-body.md
pnpm git:pr --title "feat: example" --body-file /absolute/pr-body.md --apply
```

Publication requires a clean scoped branch with commits on the verified
current main, matching GitHub fetch/push repository, and an installed
executable pre-push hook before pushing. It uses normal Git push, never
force push or hook bypass. Existing remote tips that differ and conflicting
open PRs require manual review. If push succeeds but PR creation fails,
the remote branch remains; review and rerun with the same tip. An exact
already-open PR is returned without creating a duplicate. The owner
continues to approve merges; the command never merges or changes CI.

After the owner merges, inspect completion from any current worktree:

```sh
pnpm git:finish --number 123
```

Finish is read-only. It verifies the merged PR, same repository, main target
and reachable merge commit, reports mismatching local tips, remote branches,
open PRs and registered worktrees. Use the existing explicit worktree and
branch recovery commands separately after review. No automatic deletion,
rebase, stacking, or local main synchronization occurs. Avoid concurrent
Git operations during apply; the remote may change after verification.

## Stacked pull requests

Use independent PRs by default. For genuinely dependent tasks, create a
child from the exact parent head in a separate worktree and open a draft PR
against the parent branch, not main. Record the parent PR number and head
SHA in the child description. Do not merge a child into its parent; the
owner merges the parent into main first. Existing branch protection and
required checks on main are unchanged.

Before inspecting, explicitly fetch main and the relevant PR head objects
if missing. Retain the original parent head locally after squash merge.

```sh
pnpm git:stack inspect --parent 123 --child 124
pnpm git:stack promote --parent 123 --child 124 --branch feat/example-promoted --path /absolute/worktrees/promoted
```

Inspection validates a direct same-repository parent and child, exact live
head evidence, ancestry, and a nonempty linear child-only commit range.
It reports waiting-for-parent until the parent has merged into main. A
child auto-retargeted to main after parent merge is supported only when
the exact merged parent head remains its ancestor. A changed parent head,
nonlinear history, stale tracking main, or already integrated child commit
requires manual review.

After reviewing the promotion plan, stop concurrent Git operations and
supply the three exact SHAs from that plan:

```sh
pnpm git:stack promote --parent 123 --child 124 \
  --branch feat/example-promoted --path /absolute/worktrees/promoted \
  --parent-sha PARENT_OID --child-sha CHILD_OID --base-sha MAIN_OID \
  --apply --exclusive
```

Promotion creates a new local branch and worktree from verified main and
cherry-picks only the child commits in order. It never force-pushes,
rewrites, closes or merges the original PR. If replay conflicts, the
new worktree is retained for manual resolution or cherry-pick abort.
Review the resulting diff against main and run quality gates before
publishing a replacement via git:pr. Link both PRs; only close the original
after the replacement is reviewed. Start/publish of initial stacked PRs
remain manual; promotion does not automatically retarget or publish.

## CI and owner merge review

Use the read-only merge plan to review the open PR queue or one PR:

```sh
pnpm git:merge-plan
pnpm git:merge-plan --number 123
```

The tool verifies live main, current branch rules, squash-only repository
settings, the three required check contexts, and successful PR workflow runs
for the exact head. It also reports other pending or failed checks and the
latest push-triggered CI and Web Integration runs for the exact current main.
The workflow IDs and GitHub Actions integration ID are intentional policy
pins; review them if the repository configuration changes.

The conservative owner-review queue includes only clean, non-draft PRs
targeting current main with successful required runs and green current main.
Review one candidate, merge it manually, then recompute the queue. Keep
independent worktrees and PRs parallel; do not merge a stacked child into
its parent. Wait for the preceding main CI to be green before the next
routine merge. This is an advisory operational policy, not a new required
GitHub check or release authorization. Unknown, missing, stale, duplicate
or changed evidence blocks recommendation; live state can change immediately
after the snapshot. GitHub branch protection remains authoritative.

Existing workflow concurrency already supersedes stale revisions of the
same PR without cancelling distinct main push or manual runs. Keep those
groups unchanged. Do not enable GitHub merge queue or auto-merge until
merge-group event coverage, required checks and release evidence have a
separately reviewed migration.

For runner/network or image-pull failures, inspect the actual failing job
log before changing code; after the run completes, use GitHub's Re-run failed
jobs action for a transient failure. For deterministic failures, fix the
cause and use a new commit. Never bypass a check or replace failed main
evidence with an earlier green commit or manual diagnostic run. Existing
release gates remain separate and unchanged.

## Periodic repository health (GIT08)

Run the consolidated, read-only JSON report from an up-to-date checkout
or invoke its script by absolute path while working in the primary checkout:

```sh
pnpm git:health
pnpm git:health --github
pnpm git:health --github --check
```

The report combines local branch and worktree inventory, primary checkout
synchronization blockers, live cleanup candidates and owner merge review.
Local-only mode never contacts GitHub and does not imply that remote state
was verified. GitHub mode requires authenticated gh and a fresh tracking
main. Incomplete or inconsistent evidence is reported separately from
ordinary review findings; do not use a report as authorization to mutate.
The local count targets (15 branches, 6 registered worktrees, zero main
lag) are advisory, not automatic deletion limits. A report can become
stale immediately; recheck the relevant command before taking action.

Exit codes: 0 for completed reporting (or a clear check), 1 for incomplete
evidence or command failure, and 2 for completed reporting with review
findings when using `--check`. No report performs fetch, prune, stash,
reset, branch removal, worktree removal, PR mutation or CI reruns.

### Optional local periodic execution

Schedule the report on the workstation, not a hosted GitHub Actions
runner: only the workstation can inspect its own branch and worktree
registry. For example, use a user-level systemd service and timer. Replace
the absolute paths with an existing maintained tooling checkout and the
local primary checkout. Create the files under
`~/.config/systemd/user/` only after owner approval.

```ini
# ovranto-git-health.service
[Unit]
Description=OVRANTO Git health report

[Service]
Type=oneshot
WorkingDirectory=/absolute/primary-checkout
ExecStart=/absolute/node /absolute/tooling-checkout/scripts/git-health.mjs --check
TimeoutStartSec=5min
```

```ini
# ovranto-git-health.timer
[Unit]
Description=Daily OVRANTO Git health review

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

After reviewing the paths, enable with
`systemctl --user enable --now ovranto-git-health.timer` and inspect logs
with `journalctl --user -u ovranto-git-health.service`. Exit 2 deliberately
makes review findings visible as a non-successful service result. Add
`--github` only after verifying the timer's non-interactive GitHub and Git
authentication and increasing the timeout if needed. A powered-off
workstation cannot report; persistent timers can catch up when the user
manager starts. Do not enable lingering or install a scheduler implicitly.
The tooling checkout must be updated explicitly; the service never
downloads or executes a new revision on its own.

### Operating checklist

Start with `git:health`; review missing worktrees before branch cleanup,
because registered worktrees protect their branches. Resolve primary
checkout changes before main sync. Use `git:start` / `git:pr` for independent
tasks, `git:stack` only for reviewed dependencies, `git:merge-plan` before
owner merge, and `git:finish` after merge. Run health again after maintenance.
Recovery refs and worktree metadata are retained until a separately
approved retention decision; no background destructive operation is added.
