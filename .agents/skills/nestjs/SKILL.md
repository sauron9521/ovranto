---
name: nestjs
description: Work on the existing OVRANTO NestJS 12 ESM API: module composition, dependency injection, architecture boundaries and framework API verification.
license: MIT
---

# nestjs — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- Work in the existing pnpm/Turborepo monorepo, not a new Nest scaffold. Read [API guide](../../../apps/api/README.md), [API manifest](../../../apps/api/package.json) and [ADR-007](../../../docs/architecture/adr-007-pragmatic-clean-architecture.md).
- Preserve one modular monolith: core owns business behavior, interfaces own audience-specific HTTP, infra owns adapters, common owns approved cross-cutting behavior. Follow [ADR-010](../../../docs/architecture/adr-010-segregated-api-interfaces.md). Do not move existing routes or generate a new app/module structure without an approved scope.
- Use explicit existing runtime exports and public-api.ts for cross-feature application calls, not private repositories, generated Prisma types, unresolved aliases or barrel shortcuts.
- Keep ESM import resolution consistent with the API configuration. Classes injected by Nest need runtime imports; plain types use type-only imports. Use explicit injection tokens for ports and configuration; keep undecorated migrated domain/application slices pure.
- Register providers once in their owning module and export only necessary contracts; avoid circular modules, unnecessary request scope and shared/global-module shortcuts.
- Check the current installed version with the lockfile and workspace manifest; consult the version-appropriate [Nest docs index](https://docs.nestjs.com/llms.txt) before using unfamiliar APIs. Never bootstrap a new project, update dependencies or link Observe as a routine step.
- Use pnpm workspace commands and existing architecture checks, then verify the task's actual behavior. Do not stop unrelated processes.

## Reference

- [Official general guidance](UPSTREAM.md)
- [Nest documentation map](references/docs-map.md)
- For endpoints, permissions, persistence, tests and production use the corresponding local skills.
