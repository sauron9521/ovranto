# Contributing to OVRANTO

## Local quality gates

Install dependencies from the repository root with `pnpm install --frozen-lockfile`.
The root `prepare` script installs Husky. Ensure that Git uses the installed
Husky hooks (typically `.husky/_`).

- **pre-commit:** `lint-staged` runs `prettier --write` on staged files, and
  re-stages formatted content before creating the commit.
- **pre-push:** formatting and the lint/type checks selected for affected
  workspaces must pass; unknown or cross-cutting changes trigger full checks.
  This hook intentionally does **not** rewrite commits that already exist.
- **CI:** checks format, lint, types, tests and build independently of local hooks.

Changes written through GitHub's web/API interfaces do not invoke local Git
hooks. Contributors using those interfaces must format the code before sending
the commit. Never use `--no-verify` to bypass these checks in ordinary work.

To format manually before staging:

```bash
pnpm exec prettier --write apps/athlete/src/features/profile
git add apps/athlete/src/features/profile
git commit -m "feat(web): example"
```

If a hook is missing after installation, run `pnpm exec husky` or reinstall
with `pnpm install`, and inspect `git config core.hooksPath`.

## Documentation

Run `pnpm docs:check` for Markdown structure, tracked relative links and documentation navigation. Prettier remains the formatting authority. See the [documentation maintenance guide](docs/documentation-maintenance.md). The existing required CI tooling job runs these checks without network requests to linked sites.

## Repository hygiene

The root `.gitignore` excludes `.idea/`, `*.iml`, generated build outputs,
local environment files and credentials. Never force-add machine-local IDE project
settings. Keep project-wide formatter/lint settings in versioned root configuration.

- Follow the [Git workflow and repository hygiene guide](docs/development/git-workflow.md) before removing completed branches or worktrees.
