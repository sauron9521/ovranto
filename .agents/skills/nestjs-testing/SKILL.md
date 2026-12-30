---
name: nestjs-testing
description: Write, run and review OVRANTO NestJS Vitest, Supertest, real PostgreSQL integration and browser E2E tests with existing CI and test isolation.
license: MIT
---

# nestjs-testing — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- Follow [testing conventions](../../../docs/development/testing.md), [API guide](../../../apps/api/README.md) and the existing Vitest configs. Use pnpm and the project's actual test harness, not a parallel Jest/npm setup.
- Prefer focused red/green regressions and existing utilities. For pure policies and changed business invariants use direct unit tests; for DI, module composition or guards use the owning module/harness. For cross-account, live auth, persisted writes or DB concurrency use actual Nest/PostgreSQL integration; include real browser contracts when modifying a critical user journey.
- Test exact HTTP status, headers, rejection and privacy shape, not merely success. Cover malformed input, foreign actors, revoked permissions, zero/empty vs unavailable, races and ambiguous writes as applicable.
- Test bootstrap parity: production pipes, filters, prefixes, CORS/CSRF, versioning and guard ordering must be represented at the relevant test level. Explicit provider overrides are only local test fixtures; do not disable product guards, weaken hash settings in runtime or bypass rate limits in acceptance.
- Use fresh isolated disposable databases and synthetic accounts; apply real migrations through the existing tooling. Never point tests, cleanup or seeds at staging/production or a user's existing database. Respect the project's serialization and quota behavior rather than adding sleeps or global resets.
- Stop only task-owned processes and containers, restore generated task-local noise, keep Git hooks and CI intact. Report exact commands, failures, skipped checks and limitations; green unit tests do not establish device/staging or Beta GO.
- Run relevant workspace tests, architecture guards and real integration suites according to scope. Do not replace canonical CI or change check selection because upstream recipes suggest narrower tests.

## Reference

- [Official testing guidance](UPSTREAM.md)
- [Test recipes](references/testing.md): adapt to current OVRANTO providers and test infrastructure.
