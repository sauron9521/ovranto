# Audits and technical evidence

This index separates dated observations from current operating procedures. Review the pinned source revision, scope and limitations before using any historical finding. A report, successful diagnostic run or merged documentation is not a current readiness certification or authorization to implement, close issues or deploy.

| Report                                                                         | Evidence scope                                                               | How to use it today                                                                                |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [API migration audit](api-migration-audit.md)                                  | Original repository import inventory and later baseline-policy clarification | Historical import evidence; retain documented cutover gates and consult current migration/runbooks |
| [Post-S12 implementation baseline](post-s12-implementation-audit.md)           | 2026-11-22; product strategy, issue triage and selected readiness evidence   | Recheck current main, issue status and explicit owner decisions before acting                      |
| [Custom scripts replacement audit](custom-scripts-replacement-audit.md)        | 2026-11-24; pinned top-level script inventory and tool candidates            | Starting point for incremental evaluations, not current script counts or approval to replace gates |
| [Turbo affected shadow evidence](turbo-affected-shadow-evidence-2026-11-24.md) | 2026-11-24; observed selector-versus-task-graph comparison                   | Preserve the recorded NO-GO for direct replacement; require new parity evidence for proposals      |

[Platform audit and delivery reconciliation — 2026-11-27](ovranto-platform-audit-2026-11-27.md) — pinned current-platform review, milestone reconciliation and proposed next delivery sequence.

[Architecture composition baseline — 2026-11-30 (SA01a)](architecture-composition-baseline-2026-11-30.md) — pinned module-composition graph and selected scalability findings; full source graph and runtime evidence remain pending under #918.

[Architecture source graph baseline — 2026-11-30 (SA01b)](architecture-source-graph-baseline-2026-11-30.md) — local dependency graph and Core AST inventory, with resolution limitations and existing follow-ups.

[Architecture runtime inventory — 2026-11-30 (SA01c)](architecture-runtime-inventory-2026-11-30.md) — local source inventory of process state, scheduled work, resources and policy gaps.

[Architecture policy reconciliation — 2026-11-30 (SA01d)](architecture-policy-reconciliation-2026-11-30.md) — tool ownership, resolver parity experiment and diagnostic allowances.

[Architecture baseline acceptance — 2026-11-30 (SA01e)](architecture-baseline-acceptance-2026-11-30.md) — cumulative SA01 evidence, scoped acceptance recommendation and ordered follow-ups.

[Client import graph baseline — 2026-12-01 (F01.2)](client-import-graph-baseline-2026-12-01.md) — five client roots, profile-specific resolution and file-level cycle evidence.

[Client FSD tooling evaluation — 2026-12-01 (F01.3)](client-fsd-tooling-evaluation-2026-12-01.md) — measured tool comparison, runtime limits and proposed Athlete Exercises pilot.

[Athlete Exercises public entrypoint pilot (F01.4)](athlete-exercises-public-entrypoint-pilot-2026-12-01.md) — public imports, shadow findings and build comparison.

[Athlete Workouts public entrypoints (F01.5a)](athlete-workouts-public-entrypoints-2026-12-01.md) — Workouts and Dashboard consumer migration with cumulative shadow evidence.

[Athlete remaining feature entrypoints (F01.5b/c)](athlete-feature-entrypoints-2026-12-01.md) — cumulative eight-feature shadow coverage and remaining slice public APIs.

[Trainer, Admin and Website slice entrypoints (F01.5d/e)](web-client-slice-entrypoints-2026-12-01.md) — web feature/widget boundaries and per-app resolver evidence.

[Mobile Auth and Profile entrypoints (F01.5f)](mobile-auth-profile-entrypoints-2026-12-01.md) — explicit session contracts and native/web resolver evidence.

[Mobile Workouts and Programs entrypoints (F01.5g)](mobile-workouts-programs-entrypoints-2026-12-01.md) — draft/timer public contracts and platform resolver parity.

[Mobile remaining slice entrypoints (F01.5h)](mobile-remaining-slice-entrypoints-2026-12-01.md) — complete Mobile feature and screen public boundaries.

[Client boundary enforcement (F01.6)](client-boundary-enforcement-2026-12-01.md) — ten required resolver profiles and exact peer contract ratchet.

## Living guides and evidence in owning domains

- [Development tooling diagnostics and follow-up runs](../development/tooling-audit.md) — repeatable commands and subsequent Knip/Turbo evidence; kept with the development workflow rather than duplicated here.
- [Architecture decision register and CA05–CA09 evidence](../architecture/README.md) — decision ownership, verified slices and remaining acceptance.
- [API performance baseline](../api/performance-baseline.md) and [comparison](../api/performance-comparison.md) — measurement contracts and interpretation; not universal latency claims.
- [Dependency audit exception lifecycle](../security/security-audit-exceptions.md) — active security policy context and historical exception handling.

## Current gates and actions

Use the [development and CI guides](../development/README.md), [database migration policy](../database-baseline-reset.md), [migration quality gates](../migration-quality-gates.md), [operations runbooks](../operations/README.md), [security index](../security/README.md) and [Beta evidence gates](../beta-readiness-gates.md) for current procedures and requirements. These remain independent of an audit snapshot. Follow current issue/PR evidence before changing status.

Preserve original measurements, SHAs, run IDs, dates and caveats when relocating reports. Record later findings with their own evidence and distinguish superseded recommendations from still-applicable constraints. Former root paths retain compatibility notices; new links should use the canonical paths.

[Architecture Governance acceptance reconciliation — 2026-12-02 (AAR15.1)](architecture-governance-acceptance-reconciliation-2026-12-02.md) — 100 work-group dispositions, 15 acceptance gates and existing issue ownership; final owner acceptance remains pending.

[AAR15.2a — Public contract and boundary reconciliation](architecture-public-contracts-reconciliation-2026-12-02.md) — scoped Analytics capability-reader migration, graph enforcement and actual shared-package consumers.

[CI optimization acceptance — 2026-12-05 (CIO13)](ci-optimization-acceptance-2026-12-05.md) — 64 actual GitHub Actions runs, storage inventory and partial acceptance; steady-state performance and self-hosted evidence remain pending.

[CI optimization acceptance v2 — 2026-12-05 (CIO19)](ci-optimization-acceptance-v2-2026-12-05.md) — eight additional paired main runs, observed second-cycle improvements, remaining bottlenecks and partial acceptance.

[CI runner runtime acceptance — 2026-12-05 (CIO24)](ci-runner-runtime-acceptance-2026-12-05.md) — three successful timing observations per environment, interruption caveat and hosted-first recommendation.

[CI optimization acceptance v3 — 2026-12-05 (CIO25)](ci-optimization-acceptance-v3-2026-12-05.md) — 20 additional runs, actual hosted-only results, maintenance evidence and remaining performance gaps.

[Notebook Staging activation preflight — 2026-12-05](notebook-staging-preflight-2026-12-05.md) — actual host capacity, retired CI disk, privileged inventory blocker and guarded activation sequence.

[Notebook Staging network and edge observations — 2026-12-05](notebook-staging-network-edge-2026-12-05.md) — disposable firewall and private TLS evidence, cleanup caveats and acceptance boundaries.

[Trainer builder scoped acceptance — 2026-12-06](trainer-builder-acceptance-2026-12-06.md) — feature comparison, archived read-only parity and remaining cutover gates.

[Trainer drag-and-drop evaluation — 2026-12-07 (CLA09)](trainer-dnd-kit-evaluation-2026-12-07.md) — conditional dnd-kit pilot, compatibility and interaction acceptance gates; no dependency adoption.

[CLA13 — Worker and BullMQ evaluation — 2026-12-07](worker-bullmq-evaluation-2026-12-07.md) — current outbox inventory, candidate comparison and evidence-gated worker composition; no queue adoption or deployment approval.

[CLA14 — Feature flag and OpenFeature evaluation — 2026-12-07](feature-flag-evaluation-2026-12-07.md) — scoped operational-control inventory, provider review and safe pilot contract; FF01 evidence only.

[CLA16 — Final cleanup and repeat diagnostic audit — 2026-12-07](cla16-cleanup-acceptance-2026-12-07.md) — pinned Knip/jscpd comparison, architecture checks, delivered sequence and residual evidence-gated work.
