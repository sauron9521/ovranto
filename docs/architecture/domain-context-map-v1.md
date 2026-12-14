# OVRANTO domain context map v1.0

Source snapshot: [764a441](https://github.com/sauron9521/ovranto/commit/764a4416a22c711e3e5f198fb4b230f894ca8331), 2026-12-14. Target context classification, not a new module or persistence design. See [baseline](architecture-baseline-v1.md), [current source maps](current-system-maps.md), [AG03](../product-strategy/architecture-governance-strategy-v1.md) and [ADR-007](adr-007-pragmatic-clean-architecture.md). The current Core paths remain authoritative. Future capabilities are planning only.

## Business ownership

| Context               | Current Core feature families                                                | Conditional future capabilities                                      |
| --------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Identity & Access     | accounts, authentication, account-deletion-requests                          | Identity, privileged access, privacy and account lifecycle.          |
| Fitness & Performance | exercises, workouts, workout-templates, training-programs, workout-analytics | Sports calculations, exercise discovery, progress/achievement facts. |
| Coaching & Business   | trainer-onboarding, trainer-athlete-relationships; program contracts         | Trainer CRM, client lifecycle, clubs and organizations.              |
| Health & Nutrition    | body-measurements                                                            | Nutrition, recovery, wearable imports and provenance.                |
| Intelligence          | No new Core module asserted; A0 uses scoped existing data.                   | Draft coaching, ML and knowledge retrieval; A1 HOLD.                 |
| Community             | No new Core module asserted.                                                 | Opt-in profile, social graph, feed, messaging, challenges.           |
| Commerce              | No new Core module asserted.                                                 | Plans, subscriptions, payment, entitlement, licensed marketplace.    |
| Platform Operations   | notifications; existing admin interfaces and infra                           | Media, integration delivery, audit/support, operations.              |

A feature may expose contracts to several contexts without transferring write ownership. In particular, program versions/assignments stay within their existing training-programs boundary; coaching consumes the published contracts. Body measurements remain feature-owned. The table is a conceptual responsibility view, not a mandate to move directories or change Prisma schemas.

## Interaction rules

Use AG03 CM01–CM05: synchronous public application contracts, pure policy contracts, coordinated atomic operations, durable events for asynchronous effects, and authorized bounded read projections. Keep commands (intent), committed facts and integration events separate. No internal HTTP solely for calls within the monolith.

| Boundary                       | Required invariant                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Account to relationship        | One identity; actual resource grants and current relationship lifecycle determine access.                      |
| Program to workout             | Assigned immutable program/version intent does not overwrite completed actual workout facts.                   |
| Workout to analytics           | Completed eligible sets, explicit units and time window; actual vs estimated and zero vs missing.              |
| Sports to Intelligence         | Versioned deterministic calculations and authorized data; no model-generated authoritative facts.              |
| Community publication          | Explicit opt-in/publication; completion of a workout does not publish private activity.                        |
| Commerce to resource           | Entitlement, payer, seat, membership and resource authorization distinct; no payment-based private data grant. |
| External ingestion             | Provider/source IDs, mapping and provenance; dedup, scoped consent and conflict recovery.                      |
| Search / analytics projections | Minimized rebuildable data; current access, freshness, deletion and correction propagation.                    |
| Media / storage                | Owning domain decides access and retention; object key or signed link is not ownership.                        |

## Shared data and ownership

PostgreSQL-first and one canonical write authority; no database or schema per context by default. Domain-owned repositories, scoped transaction/capability ports and minimal public contracts preserve invariants. A future Digital Athlete is a purpose-limited read model, not a universal personal record or permission bypass. No raw private/health data copied into global search, BI, logs or model training by default.

Organization and community memberships must not be conflated. One person can have several roles, but club scope cannot imply personal trainer-client access. Future partner grants are distinct from first-party sessions. Revocation and deletion must propagate to derived views, caches, indexes, delivery and recovery; externally downloaded copies cannot be guaranteed recalled.

## Owning decisions

See [#354](https://github.com/sauron9521/ovranto/issues/354) for API architecture, [#317](https://github.com/sauron9521/ovranto/issues/317) for data, [#297](https://github.com/sauron9521/ovranto/issues/297) and [#300](https://github.com/sauron9521/ovranto/issues/300) for privacy/portability, [#299](https://github.com/sauron9521/ovranto/issues/299) for sports analytics, [#563](https://github.com/sauron9521/ovranto/issues/563) for notifications, [#496](https://github.com/sauron9521/ovranto/issues/496) for commerce, [#357](https://github.com/sauron9521/ovranto/issues/357) / [#358](https://github.com/sauron9521/ovranto/issues/358) for Intelligence, and [#588](https://github.com/sauron9521/ovranto/issues/588) for future product expansion. Preserve S03, S07, S09, S10, S11 and S12. Future schemas, scopes, new collectors and context extraction require separate approval and current evidence.
