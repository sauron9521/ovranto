# OVRANTO consolidated development roadmap v1.0

Source snapshot: [764a441](https://github.com/sauron9521/ovranto/commit/764a4416a22c711e3e5f198fb4b230f894ca8331), 2026-12-14. Proposed consolidation of existing milestones and planning horizons. [#353](https://github.com/sauron9521/ovranto/issues/353) remains authoritative for actual assignments and dependency-based delivery order; [#353 decision](https://github.com/sauron9521/ovranto/issues/353#issuecomment-7709228691) records TR01–TR04. No new milestone, priority, issue closure, launch approval or calendar commitment. Historical issue text/counts are not a fresh backlog census.

## Strategic horizons and milestone mapping

| Horizon                           | Scope                                                                               | Existing milestones / gates                                             |
| --------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| H0 Foundation & Beta              | Identity/security, core Athlete/Trainer, native integrity, UX and reliable staging. | M01–M07, required slices M09/M11; #352 independent GO.                  |
| H1 Commercial SaaS                | Trainer CRM, notifications, entitlement/payment/billing and business operations.    | M09–M11; free Beta first for commercial activation, E21 separate gates. |
| H2 Sports & Intelligence          | Deterministic sports facts, nutrition/recovery, wearables, optional AI.             | M08 A0 only; #358 HOLD; future feature scopes separately approved.      |
| H3 Community & business ecosystem | Private achievements, opt-in sharing, organizations, clubs, marketplace.            | M12 applicable scope; S03/S12 and safety/legal/commercial gates.        |
| H4 Developer platform             | Export-first integrations, Partner API/SDK/webhooks, equipment.                     | S10 I0–I4; deferred external API; no new milestone now.                 |
| H5 Global scalable platform       | Localization/market policies, rented VPS/HA, conditional hybrid/regions.            | M12/M13 as applicable; INF01 and separate legal/topology decisions.     |

Horizons may overlap. They are not a sequence requiring every earlier feature, and are not new M14+ milestones. M08 and M13 are optional/conditional relative to single-instance free Beta. Minimum notifications and owner-only support/safety/privacy work remain within existing Beta evidence; paid/commercial/team features are independently gated.

## Existing milestone scopes

| Milestone | Scope per master roadmap                            |
| --------- | --------------------------------------------------- |
| M01       | Identity & Admin Security                           |
| M02       | Brand & Cross-product UX                            |
| M03       | Platform Core, Shared Packages and E14 architecture |
| M04       | Athlete Product Features                            |
| M05       | Trainer Product & Program Builder                   |
| M06       | Mobile Reliability & Offline Sync                   |
| M07       | Beta Quality & Release Evidence                     |
| M08       | Optional AI-ready Data & Contracts — no models      |
| M09       | Unified Notifications                               |
| M10       | Monetization & Billing                              |
| M11       | Business Governance & Operations                    |
| M12       | International/Marketplace/Clubs — deferred          |
| M13       | Conditional horizontal scale — #921–923             |

## Delivery dependencies and independent acceptance

| Workstream         | Existing references                 | Required evidence                                                                                                                                      |
| ------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Security/identity  | #288, #290, #293, #948, #552, #1608 | Current resource/time-of-use policies, privileged step-up, revocation, account rights and migration parity.                                            |
| Core product       | #365, #338, #366, #297, #300        | Trainer draft/preview/publish/assign, actual workout completion, scoped feedback and data rights.                                                      |
| Native reliability | #324, #344, #346–349, #323          | Exact trusted native build, physical resume/reopen/offline/ambiguous response recovery, no duplicate writes.                                           |
| Staging/production | #351, #313, #922, #352              | Contabo staging evidence, isolation, signed artifact, TLS/SMTP/Redis, restore/rollback/reboot, representative capacity, separate production selection. |
| Minimum operations | #563, #389, #550, #556              | Required notifications and privacy/support/safety/UX evidence; no optional SSE gate.                                                                   |
| Free Beta          | #352                                | All required evidence rows and explicit owner GO; Ukraine-first adults, 5–10 trainers.                                                                 |

At review #351 and #366 are closed; preserve states and historical evidence, do not infer current Contabo acceptance or complete cross-app runtime proof from closure. Reconcile actual residual obligations within applicable open release/product issues, not duplicate the closed implementation. Parallel work where safe; exact-head CI is necessary but not sufficient. No fresh full issue/PR/runtime acceptance in this document.

S07 uses Weekly Active Coached Trainer–Athlete Pairs as North Star; independent athletes separate. Trainer and Athlete W4 retention target 50% or higher for mature cohorts; use canonical activation, server-confirmed facts and days 22–28 definitions. Numeric North Star target follows baseline. No payments/AI/marketplace/horizontal-scale requirement for first free Beta. Preserve S06 targets (Beta 99.5% availability, RPO at most 1h and RTO at most 4h), actual performance/restore evidence and owner decision.

## Later gates, not automatic activation

- H1: E21 #496, preflight #497–499 then foundation #500–504 and gated payment/IAP/commercial tracks. Separate entitlement from authorization. One paid Trainer tier, Athlete Free and paid Athlete Pro after free Beta; actual prices not approved here.
- H2: #299 sports facts and #357 A0 scoped no-model contracts. Nutrition, recovery and wearables require own privacy/quality/product scopes; #358 A1 remains HOLD, including embeddings and local inference.
- H3: S03/S12 and #556 safety; privacy and moderation before public UGC, then conditional club and marketplace/commerce gates. No automatic sharing.
- H4: S10 export-first, optional integrations; real partner demand and separately reviewed OAuth/security/data rights before public contracts, SDKs or webhooks.
- H5: separate market, locale, jurisdiction and data-region decisions. Rented VPS staging and production direction, independent provider review, no home uptime dependence; #921–923 conditional measured HA and scale. No multi-region or microservices migration mandate.

## Engineering coordination

Use [Technology Decision Register](technology-decision-register.md), [domain map](domain-context-map-v1.md), [baseline](architecture-baseline-v1.md) and existing [strategies](../product-strategy/README.md). Preserve Library-first LF01–LF08 without reopening #711; targeted pilots are not a universal pre-Beta requirement. AG01–AG10, scoped AAR15, owner-only merge, current AGENTS.md and required CI remain. Refresh exact main, issue residuals and open PRs before implementation. New candidate technologies and later product scopes require explicit bounded owner decisions.
