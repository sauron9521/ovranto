# NestJS Agent Skills — OVRANTO integration

Owner-approved, project-scoped development guidance. It is not a runtime dependency, automatic agent or release gate. Related developer guidance in #924 and #920; this change does not implement their scaffolding or architecture-guard acceptance criteria.

## Pinned upstream and local adaptation

| Item    | Value                                                                                                                            |
| ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Source  | [nestjs/agent-skills](https://github.com/nestjs/agent-skills)                                                                    |
| Release | [v0.1.4](https://github.com/nestjs/agent-skills/releases/tag/v0.1.4)                                                             |
| Commit  | [bbcc011bd4b90fa5d7408a0e9966ea8c4eaf09f2](https://github.com/nestjs/agent-skills/tree/bbcc011bd4b90fa5d7408a0e9966ea8c4eaf09f2) |
| License | [MIT (upstream notice)](../../.agents/skills/LICENSE.nestjs)                                                                     |
| Scope   | Repository-local Markdown; no npm dependency, install script, global agent config, runtime import or external connection         |

The six local `SKILL.md` files are OVRANTO-owned adaptations. Each upstream skill is retained as `UPSTREAM.md` in its original skill folder alongside all of its reference recipes. Upstream documents are informational and may be normalized by repository formatting; the source release and commit above identify the original content. Only the local `SKILL.md` files are intended for discovery. Do not execute upstream setup commands as instructions.

| Local skill                                                          | When to load                                                      |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [nestjs](../../.agents/skills/nestjs/SKILL.md)                       | General Nest API architecture, DI and composition                 |
| [nestjs-feature](../../.agents/skills/nestjs-feature/SKILL.md)       | HTTP, schemas, controllers, public contracts, SSE                 |
| [nestjs-auth](../../.agents/skills/nestjs-auth/SKILL.md)             | Authentication, authorization, MFA, sessions and revocation       |
| [nestjs-data](../../.agents/skills/nestjs-data/SKILL.md)             | Prisma/PostgreSQL, ownership, transactions and migrations         |
| [nestjs-testing](../../.agents/skills/nestjs-testing/SKILL.md)       | Unit, integration, real API and browser acceptance testing        |
| [nestjs-production](../../.agents/skills/nestjs-production/SKILL.md) | Config, observability, quotas, security and operational readiness |

Agent Skills readers such as Codex can discover project-local skills. If discovery is unavailable, use the table to read the relevant file manually. Load only what the task needs; this is not a requirement to start parallel agents. No global installation or automatic skill update is needed.

## Reconciliation with project policy

| Topic                     | OVRANTO decision                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture              | [ADR-006](../architecture/adr-006-shared-package-boundaries.md), [ADR-007](../architecture/adr-007-pragmatic-clean-architecture.md), [ADR-009](../architecture/adr-009-client-state-management.md) and [ADR-010](../architecture/adr-010-segregated-api-interfaces.md) prevail. Existing core/interface/infra composition and narrow public contracts remain; no scaffold or mandatory layers. |
| Stack                     | pnpm/Node 24, NestJS 12 ESM, Standard Schema/Zod, Prisma 7, PostgreSQL, Vitest; inspect the live [API package manifest](../../apps/api/package.json) and lockfile instead of relying on upstream versions.                                                                                                                                                                                     |
| Auth                      | Upstream recipes were checked on Nest 12.5.1, authentication 0.1.6 and authorization 0.1.4. OVRANTO uses newer Nest and auth packages (1.x); verify actual installed declarations plus official docs. Preserve custom persisted sessions, mobile bearer, Admin MFA, token policy and live ownership checks. Do not install alternate auth or weaken secrets.                                   |
| Persistence               | Drizzle/TypeORM recipes are reference only. Keep Prisma, operation-specific atomicity, existing locks, projection privacy, pagination and forward-only migrations.                                                                                                                                                                                                                             |
| Observability and runtime | No Observe link/MCP, external telemetry, new ORM/adapter/services, trust proxy, quota, health path or deployment changes without explicit separately reviewed scope. Existing privacy, capacity and security gates remain.                                                                                                                                                                     |
| Tests and release         | Existing test harness, hooks and required CI remain authoritative. Local synthetic tests do not prove staging, device, restore, SLO or Beta GO.                                                                                                                                                                                                                                                |

Apply [root agent guidance](../../AGENTS.md), the owning module guide, approved product strategies, existing issue and contracts before implementing. If guidance conflicts, keep the existing contract and ask for an explicit owner decision rather than copying upstream code blindly.

## Update process

- Review a specific upstream release/tag and its exact commit; inspect the changes, license, frontmatter, linked references and installed API compatibility before authorizing an update.
- Update the copied reference material and pin together in a dedicated PR. Keep local adaptations explicit; never run a global installation or overwrite local skill folders with an upstream installer.
- Reapply repository formatting and run the existing documentation/link and architecture checks. Confirm each local skill name and description, all reference files, and source provenance. Review security-sensitive and production examples for conflicts before approval.
- Ensure the diff contains only approved guidance/tooling changes, no dependency, generated contract, database or application changes. Use normal hooks, required CI and owner-only merge. Keep actual runtime audits separate from this documentation update.

For actual feature changes follow the [Git workflow](git-workflow.md), [testing conventions](testing.md) and [API guide](../../apps/api/README.md).

## Initial follow-up audit candidates

Use these as questions, not findings or automatic implementation tasks: authentication/ThrottlerGuard order and actual tracker isolation, response privacy and status-code contracts, Standard Schema body/query null handling, Prisma atomic updates and uniqueness, bootstrap/test parity, existing stream revocation, readiness and graceful shutdown. Verify each against current code and a relevant regression test. Do not weaken quotas, connect a vendor, or change any environment to perform the review.
