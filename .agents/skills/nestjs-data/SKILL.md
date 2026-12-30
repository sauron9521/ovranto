---
name: nestjs-data
description: Review OVRANTO Prisma/PostgreSQL persistence, projections, owner scoping, pagination, transaction concurrency and migration safety; translate only applicable upstream ORM principles.
license: MIT
---

# nestjs-data — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- OVRANTO uses Prisma 7 with PostgreSQL, not Drizzle or TypeORM. Read the [API guide](../../../apps/api/README.md) and [ADR-007](../../../docs/architecture/adr-007-pragmatic-clean-architecture.md). Do not install or migrate to another ORM, use startup synchronization, or create generic repositories or universal unit-of-work abstractions.
- Reuse the existing PrismaModule/PrismaService composition and operation-specific adapters. Separate pools in explicitly approved worker/process contexts remain intentional; do not create a client per request or service.
- Query by authenticated ownership/relationship and audience before projection, COUNT, LIMIT or cursor selection. Maintain existing select allowlists and DTO shapes; no privacy-sensitive fields in summaries and no generated Prisma types in public application contracts.
- Preserve current bounded offset/cursor semantics and stable ordering; do not replace existing pagination or expose new query parameters just to match upstream examples.
- Use authoritative unique constraints, conditional writes, existing lock order and atomicity fences. Do not treat every P2002/P2025 as the same failure; use the existing Prisma error classifier at the adapter boundary and map only known operation-specific conflicts. No blind retries or external side effects inside a DB transaction.
- Keep timestamps UTC and numeric representations precise. Respect current FK delete behavior; never blanket-enable cascade or weaken constraints.
- Existing migrations are forward-only: no applied migration rewrites, reset, dropped data, auto-migrate at service boot, production/staging DB writes or schema changes without a separately authorized plan. Tests use an isolated disposable PostgreSQL database, not real user data.
- Exercise concurrency, duplicate conflicts, foreign access, rollback and pagination with real Prisma/PostgreSQL tests as applicable. Evidence from fake ORM examples is not database acceptance.

## Reference

- [Official data guidance (Drizzle/TypeORM examples)](UPSTREAM.md)
- [Upstream persistence recipes](references/data.md): translate principles, do not copy drivers, schema code, migration commands or repository APIs.
