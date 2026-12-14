# OVRANTO Technology Decision Register

Source snapshot: [764a441](https://github.com/sauron9521/ovranto/commit/764a4416a22c711e3e5f198fb4b230f894ca8331), 2026-12-14. Single linked register per [#380 decision](https://github.com/sauron9521/ovranto/issues/380#issuecomment-7709227727) (TR04-A). It indexes owner decisions and implementation evidence rather than replacing strategies or manifests. No new package/provider approval, security exception, experiment or rollout authorization.

## Status semantics

- Evidence: Declared (manifest/config), Source (inspected implementation or recorded bounded evidence), Verified (exact scope/artifact), Deployed (verified environment). A declaration is not verification.
- Decision: Retain, Approved direction, Evaluate, Deferred, Hold, Rejected or Superseded. Approval of direction does not mean permission to install or deploy.
- Action: retain, reconcile/extend, bounded pilot, replace only after parity, or revisit on a measured trigger. Evaluate is not Trial GO.

Source versions belong in manifests and lockfile. The inventory at [5f81bc2](https://github.com/sauron9521/ovranto/commit/5f81bc2a6c60badfcfda5cb7e69fe45aa84a4913) is a direct-dependency/source review, not resolved dependency, advisory, current upstream-version or deployed inventory. Recheck exact supported versions, license, security, ESM/Node/Next/Expo, affected consumers, cost and rollback before adoption.

## Existing foundation

| Capability     | Technology / evidence                                                              | Decision / next action                                                           | Owner             |
| -------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------- |
| Backend        | NestJS 12, Express, Zod 4, RxJS, Prisma 7, pg adapter                              | Retain; manifest-declared.                                                       | #354, #317        |
| Authentication | @nestjs/authentication, @nestjs/authorization, @nestjs/mail                        | Declared; reconcile live migration and scoped policy parity, not fully verified. | #1608, #288, #290 |
| Web            | Next.js 16, React 19, Tailwind 4, TanStack Query, RHF/Zod                          | Retain; preserve FSD and server authority.                                       | #380, #391        |
| Mobile         | Expo 58, RN, React, Expo Router, Gluestack, Uniwind, Zustand, SQLite/SecureStore   | Retain; device and runtime compatibility independent.                            | #323, #324, #854  |
| Localization   | @ovranto/i18n, next-intl, react-intl, datetime/date-fns                            | Retain; API adapter candidate below.                                             | #319, #308        |
| API client     | OpenAPI, openapi-typescript, openapi-fetch; private api-client                     | Retain; do not publish internal client.                                          | #371, #1000       |
| DB/cache       | PostgreSQL 17, Redis 8, Prisma, ioredis                                            | Retain configured baseline; verify actual env.                                   | #317, #922        |
| Media          | Sharp and existing local avatar storage port                                       | Retain; no shared storage inferred.                                              | #921, #306        |
| Execution      | Nest Schedule, PostgreSQL outbox, one-shot worker composition                      | Retain; persistent worker conditional.                                           | #568, #569        |
| Tooling        | pnpm, Turbo, TS, Vitest, Vite, ESLint/Oxlint, Knip, Dependency Cruiser, Playwright | Retain; existing CI and scope checks.                                            | #335, #374, #920  |
| Infra/recovery | Compose, Caddy, Cloudflare, GHCR, pgBackRest/Restic recovery files                 | Source/config foundation; no live acceptance claim.                              | #351, #352, #923  |
| Observability  | HTTP/worker metrics, Prometheus/Grafana fixtures and dashboards                    | Source/config foundation; verify actual delivery.                                | #316, #1002       |

Web React 19.3.1 and Mobile React 19.3.0 were declared in inspected manifests; hoisted linker remains. Preserve Expo compatibility and investigate actual duplicate React resolution; no forced uniform version or suppression. See [dependency governance](../development/dependency-governance.md). The API authorization package is present; [migration inventory](../api/authorization-migration-inventory.md) is dated, not runtime coverage.

## Approved phased library directions

| ID   | Technology           | Residual ownership and trigger                                                      |
| ---- | -------------------- | ----------------------------------------------------------------------------------- |
| LF01 | pnpm Catalogs        | #335/#374; compatible identical versions, no forced Expo alignment.                 |
| LF02 | oasdiff              | #287; report-first compatibility against trusted baseline; keep generation checks.  |
| LF03 | fast-check           | #329; bounded reproducible property tests; retain Vitest.                           |
| LF04 | TanStack Table       | #391/#389; one accessible authorized Admin table pilot.                             |
| LF05 | nuqs                 | #391/#389; same screen, safe URL state and server filtering.                        |
| LF06 | Table / nuqs rollout | #365/#391; proven consumer reuse only.                                              |
| LF07 | Pino                 | #287/#316; one redacted logging pipeline, parity before replacement.                |
| LF08 | AWS SDK S3           | #921/#306; private storage adapter and recovery need; no bucket purchase.           |
| RFM  | OpenFeature          | #1001; bounded noncritical pilot, Cloudflare Flagship preferred provider candidate. |

No direct declaration of these external libraries was observed in inspected manifests, and no pnpm catalogs were configured. This does not prove absence of transitive tools or all external CI binaries. [#711 decision](https://github.com/sauron9521/ovranto/issues/711#issuecomment-7709229741) retains #711 closed, Library-first and existing residual ownership. Revalidate actual remaining scopes; no duplicate issue or broad migration.

## Candidate and deferred technology groups

| Area                    | Candidates / decision                                                                                                | Trigger and source                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Nest extensions         | @nestjs/i18n Evaluate; @nestjs/outbox, storage, workflows, Standard Schema serialization Evaluate; webhooks Deferred | Existing contracts, ESM/ICU/authorization and parity; #319, #568, #921, #380. No duplicate subsystem.   |
| Auth alternatives       | CASL Evaluate only; OAuth partner grants Deferred                                                                    | Existing authorization migration first; #1608, S10. No parallel authority.                              |
| Runtime/ORM             | Fastify, Prisma 8, TypedSQL Evaluate; PostgreSQL 19 Deferred                                                         | Controlled compatibility, migration/restore and measured benefit; #317, #313, #1215.                    |
| Jobs                    | Dedicated process conditional; BullMQ Redis/PG, pg-boss Evaluate; Temporal, Kafka/Redpanda, NATS conditional         | BW and existing outbox first; #569, #923. No mandatory broker.                                          |
| DB scaling              | PgBouncer, UUID physical type/v7, partitions, replicas, RLS, PostGIS Evaluate                                        | Catalog/constraints, transaction and pool evidence; #317, #922. No mass schema conversion.              |
| Storage/media           | R2/S3-compatible, FFmpeg, HLS/CDN, alternative object stores Evaluate                                                | Actual media/replica need, scoped access, recovery; #306, #921. B2 recovery evidence scoped separately. |
| Search                  | FTS, pg_trgm Evaluate first; Meilisearch, Typesense, OpenSearch/Elasticsearch conditional                            | UA/EN relevance, access tests, query plan and workload; #308, #313.                                     |
| Data/BI                 | Read models first; ClickHouse, TimescaleDB, DuckDB, dbt, Metabase/Superset Evaluate; CDC/warehouse conditional       | S07/DB/DG, measured cost/lag and data rights; #287, #317, #588.                                         |
| AI / ML                 | @nestjs/ai preferred evaluation candidate; external/local models, pgvector/Qdrant, RAG, MLflow/Feast, vision HOLD    | S11 A0 no models, A1 #358 HOLD. Separate quality/privacy/legal/cost/owner GO.                           |
| Realtime                | SSE #580 Deferred; WebSockets/Socket.IO, Redis Streams conditional                                                   | Measured freshness/connections and scoped reconciling GET; REST/polling first.                          |
| Web/native UX           | dnd-kit, virtualization, FlashList, Storybook, charts, React Compiler Evaluate                                       | Feature-driven use, accessibility, compatibility and measured benefit; #389, #391, #323.                |
| Integrations            | HealthKit, Health Connect, Garmin and other vendor adapters Deferred; SDK/OAuth/Webhooks/IoT Deferred                | S10 I0–I4; export-first, separate consent, vendor access and partner demand.                            |
| Commerce                | Payment adapters, RevenueCat, OpenMeter/Lago/ledger candidates Evaluate/Deferred                                     | E21 #496 and legal/commercial gates. No live checkout or pricing.                                       |
| Observability/security  | OpenTelemetry, Loki/Tempo/Alloy, Sentry, secret-management/private-network tools Evaluate                            | Concrete gap, redaction, overhead, isolation and owner review; #316, #1002, SEC.                        |
| Infra                   | OpenTofu/Ansible planning direction, Proxmox/home lab Evaluate; Kubernetes, multi-region conditional                 | INF01 revision and #923; actual availability, failure domains, cost and recovery.                       |
| Localization operations | Weblate/Tolgee/Crowdin/Lokalise Evaluate                                                                             | Translation workflow demand; preserve existing message source and ICU parity.                           |
| Testing/DX              | Testcontainers, Toxiproxy, Stryker, generators Evaluate                                                              | Concrete gaps in existing test/CI tooling, no duplicate runner; #924, QA.                               |

Candidates are representative groups from discussion, not blanket endorsements, exhaustive inventories or approved versions. No dependency installation from this document. Use owning decisions to resolve any discrepancy; candidate status is intentionally conservative. Review the [I18N02 evaluation](../api/internationalization-evaluation.md), [CLA13 worker evaluation](../audits/worker-bullmq-evaluation-2026-12-07.md), [API strategy](../product-strategy/api-design-contract-management-strategy-v1.md), [DB strategy](../product-strategy/database-architecture-strategy-v1.md), [BW strategy](../product-strategy/background-workers-strategy-v1.md), [RFM](../product-strategy/release-feature-management-v1.md), [S10](../product-strategy/s10-ecosystem-integrations-v1.md), [S11](../product-strategy/s11-ai-smart-coaching-v1.md) and [INF01](../operations/infrastructure-hosting-decision.md).

## Maintenance

Each material decision should link owner approval, problem, scope, alternative including doing nothing, compatibility/security/license/cost evidence, rollback or exit criterion, current evidence and review trigger. A candidate can move to Approved/Trial only by separate explicit decision; source implementation and exact verification/deployment remain separate. Reconcile previous snapshots and current PRs before changes. Preserve historical issues/IDs, and use qualified topic labels instead of colliding CM identifiers. Keep one index; detailed contracts and adoption evidence live in existing owning docs.
