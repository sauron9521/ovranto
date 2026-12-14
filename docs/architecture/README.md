# Architecture decision register

Reviewed against main and linked issues on 2026-11-24. Decision acceptance, implementation evidence and release authorization are separate states. This index does not grant new approvals or close issues.

## Consolidated baseline

- [Architecture Baseline v1.0](architecture-baseline-v1.md): cross-strategy navigation, source baseline and conditional evolution.
- [Domain context map](domain-context-map-v1.md): business ownership and future boundaries.
- [Technology Decision Register](technology-decision-register.md): linked decisions and adoption evidence.
- [Consolidated development roadmap](consolidated-development-roadmap-v1.md): horizons and existing milestone dependencies.

These documents consolidate recorded planning decisions. They do not replace ADRs, create new milestones or grant implementation/release approval.

## Decisions

| ID      | Decision                                                                                  | Decision status                        | Implementation / follow-up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ----------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ADR-005 | [Product ownership and Trainer migration](adr-005-product-ownership-trainer-migration.md) | Accepted, 2026-11-19                   | Partial; protected Trainer workspace exists, legacy cutover pending ([#359](https://github.com/sauron9521/gym-platform/issues/359), [#367](https://github.com/sauron9521/gym-platform/issues/367))                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ADR-006 | [Shared package boundaries](adr-006-shared-package-boundaries.md)                         | Accepted direction, 2026-11-28         | SP01–SP10 approved; source-level reconciliation and implementation acceptance pending ([#370](https://github.com/sauron9521/gym-platform/issues/370))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ADR-007 | [Pragmatic Clean Architecture](adr-007-pragmatic-clean-architecture.md)                   | Accepted; limited owner GO, 2026-11-24 | Selected complex writes only; CA06–CA08 verified, CA09 guidance merged, final acceptance pending ([#718](https://github.com/sauron9521/gym-platform/issues/718))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ADR-008 | [Unified Notifications](notifications.md)                                                 | Accepted target, 2026-11-21            | Design only; delivery implementation not established ([#563](https://github.com/sauron9521/gym-platform/issues/563))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ADR-009 | [Client state ownership and scoped store pilot](adr-009-client-state-management.md)       | Accepted limited direction, 2026-11-27 | Mobile #892/#893/#895/#896 merged; [SM05 evaluation](adr-009-pilot-evaluation.md), [SM08 Trainer review](adr-009-trainer-editor-state.md); native acceptance pending                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ADR-010 | [Segregated API interfaces](adr-010-segregated-api-interfaces.md)                         | Accepted target, 2026-11-26            | Users and Auth migrated; [ABI04e review](adr-010-users-pilot-review.md), [ABI05e review](adr-010-auth-migration-review.md), [ABI06d Exercises review](adr-010-abi06d-migration-review.md); [ABI06e Training Programs review](adr-010-abi06e-migration-review.md); [ABI06f Workouts review](adr-010-abi06f-migration-review.md); [ABI07a composition inventory](adr-010-abi07a-composition-inventory.md); ABI07b merged; [ABI07c audience OpenAPI evaluation](adr-010-abi07c-audience-openapi-evaluation.md); [ABI08 technical acceptance](adr-010-abi08-final-acceptance.md), merge required ([#909](https://github.com/sauron9521/gym-platform/issues/909)) |
| ADR-011 | [Client FSD boundaries](adr-011-client-fsd-boundaries.md)                                 | Accepted F01/F02 direction, 2026-11-27 | F01.1 inventory recorded at main `2494b33e`; graph baseline, pilot and enforcement pending ([#1006](https://github.com/sauron9521/gym-platform/issues/1006)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

ADR-008 previously used the duplicate identifier ADR-006. Keep the existing `notifications.md` path and historical links; the number is a registry correction, not a new design decision. ADR-001–004 are not present in the current tracked architecture inventory; do not infer their contents or reuse their identifiers.

## ADR-007 implementation evidence

| Stage | Evidence                                                                 | Status at review                                         |
| ----- | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| CA05  | [Publication pilot evaluation](adr-007-pilot-evaluation.md)              | Limited owner GO verified                                |
| CA06  | [Training Programs](adr-007-training-programs-expansion.md)              | Selected implementation and evidence merged; #724 closed |
| CA07  | [Workouts](adr-007-workouts-expansion.md)                                | Selected implementation and evidence merged; #725 closed |
| CA08  | [Trainer–Athletes](adr-007-trainer-athletes-expansion.md)                | Selected implementation and evidence merged; #726 closed |
| CA09  | [Future operation adoption checklist](adr-007-future-module-adoption.md) | #789 merged; #727 and epic #718 still open at review     |

CA01–CA04 are described in the decision and pilot record. Evidence pages are dated snapshots, not additional ADR identifiers or a claim that every module has been migrated. Ordinary CRUD/read paths retain their existing structure unless a justified operation needs a boundary.

## Notification supporting contracts

- [Event taxonomy and ownership](notification-events.md)
- [Delivery, scheduling and failure policy](notification-delivery.md)
- [Workout schedule presentation semantics](workout-schedule-semantics.md): proposed civil-day calendar status and timezone rules (#341), pending owner acceptance.
- [Datetime adoption inventory](datetime-adoption.md): approved library direction and staged migration evidence.

These refine ADR-008 and retain its implementation and security gates.

- [Background Workers Strategy v1.0](../product-strategy/background-workers-strategy-v1.md): accepted BW01–BW10 direction; extends ADR-008, preserves existing gates and defers worker separation until ABI08 and explicit Backend Core decision. No new ADR, runtime or release approval.

## Cross-cutting database strategy

- [Data Management & Database Architecture Strategy v1.0](../product-strategy/database-architecture-strategy-v1.md): DB01–DB10 accepted direction; complements ADR-007/010, S03–S06, BW and OM, retains implementation owners and acceptance gates. No new ADR, dependency or release approval.

## Cross-cutting observability strategy

- [Observability & Monitoring Strategy v1.0](../product-strategy/observability-monitoring-strategy-v1.md): OM01–OM10 accepted direction; complements S06 and BW08, retains existing implementation owners and acceptance gates. No new ADR, dependency or release approval.

## Workout template persistence

- [Workout template foundation](workout-template-foundation.md): additive schema and private ownership policy for #301; CRUD, application and sharing remain separate increments.

## Account preferences supporting contract

- [Account workout preferences — incremental rollout](account-workout-preferences.md): proposed delivery contract for account/device ownership, shared defaults and safe synchronization.

## Cross-cutting architecture governance

- [Architecture Governance Strategy v1.0](../product-strategy/architecture-governance-strategy-v1.md): AG01–AG10 owner-approved; includes current Core and Naming reconciliation, implementation registry and independent acceptance gates.

## Naming and terminology

- [OVRANTO Naming & Terminology Strategy v1.0](naming/README.md): owner-approved N01–N10, including interfaces, aliases and export boundaries; implementation and release acceptance remain separate.

## Current architecture evidence

- [System context, containers and architecture maps](current-system-maps.md): AM01–AM10, scoped source snapshot and links to canonical contracts.
- [Architecture acceptance reconciliation](../audits/architecture-governance-acceptance-reconciliation-2026-12-02.md): current AAR evidence addenda and issue-backed residual debt review.

### Decision implementation readback — 2026-12-03

Reviewed main [64da6a8](https://github.com/sauron9521/ovranto/commit/64da6a8f3cb305aa51bd3ba4685046b65a2bbb3a). The original table above is historical; the decision identifiers, approval dates and rationale remain unchanged. The following evidence supersedes stale implementation descriptions, not the decisions:

| ADR | Current implementation disposition                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 005 | #359 closed; #367 remains open for compatibility cleanup after Trainer cutover.                                                                                                       |
| 006 | Actual consumer and export inventory and scoped runtime profiles verified in [AAR15.6](adr-006-shared-package-boundaries.md); #370 remains open for remaining cross-runtime evidence. |
| 007 | CA09 and epic #718 closed (#727 closed); accepted selected operations, not all legacy paths. #920 remains open for broader enforcement.                                               |
| 008 | Notifications module, outbox, inbox, settings and email/retention services exist; #563/#568/#569/#579 open for remaining delivery/operational acceptance.                             |
| 009 | Existing limited state-store pilots remain accepted within scope; native acceptance remains separate.                                                                                 |
| 010 | ABI08 accepted within recorded scope, #909 closed; Core move and NM12 evidence recorded.                                                                                              |
| 011 | Ten scoped resolver profiles and peer ratchets verified in AAR15.6; #1006 remains open for remaining scope.                                                                           |

The seven registered identifiers ADR-005–011 retain their existing paths, including ADR-008 at notifications.md. Do not infer missing ADR-001–004 or infer release GO from an implementation review. Existing scoped evidence and unresolved exceptions remain linked from their owner issues.

## Maintaining the register

Assign a unique new identifier for each new decision, record its date, scope, owner review status, related issue and implementation evidence. Distinguish Proposed, Accepted, Superseded and Rejected decisions; keep evidence and partial delivery status separate. Preserve old document paths or update references deliberately. Do not overwrite the historical rationale, infer owner approval from a merge, or claim production readiness from architecture acceptance. Update this index in the same PR when an ADR or its status changes.
