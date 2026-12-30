---
name: nestjs-feature
description: Add or change OVRANTO NestJS API endpoints, request validation, DTO projections, HTTP semantics, SSE and module/provider wiring within approved boundaries.
license: MIT
---

# nestjs-feature — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- Follow [ADR-007](../../../docs/architecture/adr-007-pragmatic-clean-architecture.md), [ADR-010](../../../docs/architecture/adr-010-segregated-api-interfaces.md) and the [API contract strategy](../../../docs/product-strategy/api-design-contract-management-strategy-v1.md). Existing audience interfaces own HTTP; controllers translate transport, application/use cases own orchestration, pure domain owns invariants and repositories/adapters own persistence. Do not import a foreign feature's repository/table directly or add mandatory layer folders to simple CRUD.
- Preserve the existing global StandardSchemaValidationPipe and Zod request schemas. Validate body, query and path at the transport boundary, including null vs omitted fields, coercion, enum values, bounded pagination and unknown-key policy. Do not introduce class-validator/class-transformer or a second validation stack.
- Match existing status, error shape, response headers and route/version compatibility. Explicitly map/allowlist response projections; never expose raw ORM rows, session tokens, internal data or cross-audience identifiers. Keep generated OpenAPI and clients unchanged unless the owner approves a compatible contract change.
- Reuse persisted authorization and ownership checks for every resource operation. Guard metadata applies before validation; do not trust actor IDs or roles supplied by callers. Verify class and handler metadata, privacy, deny-by-default and same-origin protections where relevant.
- Prefer existing modules and providers; no new global SharedModule, broad access to another feature's internals, or request-scoped DI by default.
- Keep REST-first; SSE remains a scoped, approved design decision. If changing an existing stream, cover revocation, expiry, disconnect, cleanup and no leakage across accounts. Do not add polling, caching, streaming or retries without a task-specific reason.
- Test canonical HTTP response and negative paths with the real API as applicable; honor existing CI/architecture checks.

## Reference

- [Official feature guidance](UPSTREAM.md)
- [Modules and DI](references/modules.md), [structure](references/structure.md), [validation](references/validation.md), [HTTP and SSE](references/http.md)
