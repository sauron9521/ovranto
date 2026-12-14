# OVRANTO Architecture Baseline v1.0

Source snapshot: [764a441](https://github.com/sauron9521/ovranto/commit/764a4416a22c711e3e5f198fb4b230f894ca8331), 2026-12-14. Owner-confirmed planning directions are recorded in [#353 decision](https://github.com/sauron9521/ovranto/issues/353#issuecomment-7709228691). This is a proposed documentation consolidation, not a new ADR, a full runtime audit, or implementation/release authorization. Publication requires owner review, green required checks and manual merge.

## Navigation and authority

- [Domain context map](domain-context-map-v1.md): business ownership, current feature families and conditional future contexts.
- [Technology Decision Register](technology-decision-register.md): one linked index, separate adoption evidence from decision status.
- [Consolidated development roadmap](consolidated-development-roadmap-v1.md): horizons and dependencies, not new milestones.
- [INF01 hosting decision](../operations/infrastructure-hosting-decision.md): revised rented-VPS direction, budget and open production-provider selection.
- [Existing ADR register](README.md), [current system maps](current-system-maps.md) and [product and engineering strategies](../product-strategy/README.md): canonical detailed decisions and dated evidence.

Use the approved AG01 decision hierarchy. Resolve conflicting requirements by explicit owner clarification, not silent overrides. The present document links the existing authorities and does not duplicate their contracts. S01–S12, AG01–AG10, AP01–AP15, DB01–DB10, BW01–BW10, API, SEC, DG, QA, OM, RFM, F, SP, MA and UX strategies remain in force. Preserve scoped single-instance AAR15 acceptance ([#1270](https://github.com/sauron9521/ovranto/issues/1270)); independent security, native, operational and legal gates remain. Issue discussion records are not blanket implementation GO.

## Current source baseline

| Layer           | Source evidence / role                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| Applications    | API, Athlete Web, Trainer Web, Admin Web, Website, Athlete Mobile (six manifests).                           |
| Shared packages | api-client, datetime, design-tokens, domain, i18n, ui-web (six product manifests).                           |
| Backend         | Twelve Core directories and five audience interface directories; see domain map.                             |
| Persistence     | PostgreSQL/Prisma, 15 Prisma schema files at the preceding inventory; Redis for configured bounded concerns. |
| Process roles   | API main entrypoint; worker entrypoint is a one-shot composition check, not a deployed worker.               |
| Media           | Existing local avatar storage port and image processing; shared object storage is conditional.               |
| Delivery        | GitHub Actions, pnpm/Turborepo, GHCR, Compose; actual deployed state must be verified separately.            |

The workspace manifest inventory was reviewed at [5f81bc2](https://github.com/sauron9521/ovranto/commit/5f81bc2a6c60badfcfda5cb7e69fe45aa84a4913); intervening reviewed changes concern staging/recovery tooling, not package manifests. Counts describe structure, not product completeness. Do not infer runtime security, native compatibility, deployed flags, live availability or operational acceptance from these counts.

## Structural principles

- One product identity; separate audience, resource, tenant, relationship and permission checks.
- One NestJS modular monolith with app-local Core and audience interfaces; preserve ADR-007/010 and scoped public-api.ts contracts. Ordinary service/repository operations remain simple; complex writes use explicit domain/application boundaries when justified.
- Client FSD, server-first Web where suitable, typed OpenAPI clients, TanStack Query server state, scoped transient client state and durable mobile drafts with explicit recovery; no automatic replay of ambiguous writes.
- PostgreSQL is the authoritative business store; domain owners enforce writes, transactions, concurrency and invariant checks. Redis, caches, search and OLAP are not substitute authorities.
- Library-first and app-local-first are complementary: choose mature tools for commodity capabilities; retain business rules and proven narrow shared interfaces. Extract packages only for actual consumers and runtime parity.
- Server-authoritative security, privacy, audit, consent, retention and deletion; do not equate flags, scopes, payment or network location with resource authorization.
- REST/polling first, synchronous cross-feature contracts for immediate operations; transactional outbox for justified committed facts and separately authorized effects. No universal event bus or event-sourcing migration.
- Evidence-driven scale and portable deployment; no new microservice, region, queue engine or orchestrator by default.

## Target capability map

```mermaid
flowchart TD
    Clients["Athlete / Trainer / Admin / Website / Mobile"] --> HTTP["Audience interfaces and OpenAPI"]
    HTTP --> Core["NestJS modular Core"]
    Core --> PG["Authoritative PostgreSQL"]
    Core --> Adapters["Domain-owned infrastructure adapters"]
    PG --> Outbox["Committed facts / outbox"]
    Outbox -. conditional .-> Consumers["Workers / notifications / projections"]
    Adapters -. configured .-> Redis["Redis / media / providers"]
    Consumers -. future .-> Projections["Search / OLAP / external delivery"]
```

This is a logical interaction view, not an import graph or an approved deployment topology. Authentication, resource authorization and privacy checks apply throughout. All conditional consumers require separate scope and eligibility review.

| Engineering capability | Boundary and authority                                                       |
| ---------------------- | ---------------------------------------------------------------------------- |
| Identity and security  | S03–S05, SEC and resource policies; no second auth authority.                |
| Execution and events   | BW; distinguish outbox facts, delivery attempts and job state.               |
| Data and analytics     | DB/DG/S07; source-owned definitions, bounded projections and reconciliation. |
| Search and discovery   | Authorized localized queries first; optional rebuildable indexes.            |
| Media and storage      | Storage port for objects; domain permissions, validation and lifecycle.      |
| Integrations           | S10 export-first, provider adapters, opt-in and revocation.                  |
| Frontend and mobile    | F/SP/MA/UX; common contracts, platform-specific presentation.                |
| Intelligence           | S11 A0 no models, A1 HOLD; deterministic sports facts independent.           |
| Infrastructure         | INF01/S06; isolated rented VPS environments, independent recovery.           |
| Engineering governance | AG/QA/RFM; evidence, scoped changes, exceptions and manual release gates.    |

## Evolution profiles

| Profile                          | Trigger / boundary                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Single-instance modular monolith | Accepted architecture baseline; independent Beta evidence remains required.                              |
| Separate process roles           | Measured isolation/latency need, role-specific composition, drain, pool budget and recovery.             |
| Conditional hybrid               | Measured resource/security/operational bottleneck with clear domain boundaries and compatible contracts. |
| Regional platform                | Proven latency, resilience, demand or residency need; authoritative region and legal/data review.        |

Profiles are alternatives or conditional evolution, not an obligation to reach the last profile. Media, AI, search, analytics, integrations and real-time gateways are possible extraction candidates, not approved services. Two containers on one host are not host-level HA. Keep one migration authority per database and verify write fencing, idempotency, access revocation and recovery before any topology change.

## Reconciliation rules and limitations

- Keep the existing eight conceptual domain contexts and ten engineering capabilities distinct. Neither implies new modules, databases or apps. Current-system maps remain dated snapshots.
- Qualify discussion identifiers by topic (for example Commerce/CM01 versus AG03 CM01). Preserve historical IDs. NA, MD, RT, CO, BI, SE, GP, EX, HW and other discussion labels do not create milestones or implementation orders.
- Library-first LF01–LF08 remain assigned to existing issues; #711 stays closed. Do not revive retired Agent Registry coordination. Follow current [agent guidance](../../AGENTS.md).
- Distinguish source declaration, implementation, scoped verification, deployment, owner decision and release authorization. A closed issue or a green historical run is not current environment acceptance.
- No new data collection, public directory, billing, partner API, AI inference, provider purchase or production launch authorized by this consolidation. Keep #352 NO_GO and #358 HOLD until independent explicit owner decisions.
- Maintain this overview on material decisions; detailed behavior belongs in owning docs. Review actual main and open PRs before every implementation. Full dependency lockfile, runtime graph, deployment state, physical-device tests, current CI and legal evidence were not newly verified.
