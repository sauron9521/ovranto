# CLA16 — Cleanup cycle and repeat diagnostic audit

**Reviewed main:** [6e466a8d](https://github.com/sauron9521/ovranto/commit/6e466a8d2bfa5d3521fa0151dc2996ff723a307e), 2026-12-07, after CLA15 #1512. **Comparison:** [66c001fc](https://github.com/sauron9521/ovranto/commit/66c001fc7ccc0063842aa92f135cd9b5c67ae5c6), merged CLA01 #1486, before CLA02. Both source revisions are pinned; the comparison includes intervening unrelated changes and is not a controlled estimate of the effect of CLA alone.

**Disposition:** complete the bounded 16-step review cycle after this PR's owner merge. Do not equate this with zero technical debt, full resolver cutover, live runtime acceptance, or Beta/production GO. No automatic dependency removal, new package, issue closure or deployment.

## Delivered sequence

First-parent main history and the corresponding changes were checked. Fifteen steps precede this final report; CLA10–CLA12 landed together.

| Step  | Merged PR   | Verified delivery or decision                                      |
| ----- | ----------- | ------------------------------------------------------------------ |
| CLA01 | #1486       | Advisory jscpd scan; no blocking threshold                         |
| CLA02 | #1488       | Received-template runtime contract shared by Athlete/Mobile        |
| CLA03 | #1489       | Shared prescription field validation, retain UI ownership          |
| CLA04 | #1490       | Shared browser template lifecycle transport                        |
| CLA05 | #1491       | Trainer draft settings RHF/Zod pilot                               |
| CLA06 | #1494       | Shared web template set-field group                                |
| CLA07 | #1495       | Trainer copy consolidated into the shared catalog                  |
| CLA08 | #1496       | Trainer exercise catalog TanStack Query search consolidation       |
| CLA09 | #1498       | dnd-kit migration evaluation only; no runtime adoption             |
| CLA10 | #1505       | Three internal forwarding modules removed; canonical consumers     |
| CLA11 | #1505       | Exact API shadow diagnostic classification, no enforcement cutover |
| CLA12 | #1505       | Ordered pre-push command policy consolidation                      |
| CLA13 | #1510       | Worker/queue review; retain PostgreSQL outbox                      |
| CLA14 | #1511       | OpenFeature evaluation, existing gates retained                    |
| CLA15 | #1512       | Paired reference freshness in monitoring shadow                    |
| CLA16 | This report | Repeat scans, classify residual work and record acceptance limits  |

See [tooling audit](../development/tooling-audit.md), [resolver pilot](../development/dependency-cruiser-pilot.md), [pre-push policy](../development/pre-push-checks.md), [worker evaluation](worker-bullmq-evaluation-2026-12-07.md), [feature flags](feature-flag-evaluation-2026-12-07.md) and [monitoring](../operations/production-observability.md).

## Reproducible comparison

Local Ubuntu, Node 24.22.3, pnpm 12.18.0, Knip 6.49.0, dependency-cruiser 18.9.0. Frozen offline installation and generated local Prisma Client for each Knip checkout; identical tracked knip.json and tool versions. Run `pnpm exec knip --no-exit-code --no-progress --reporter json` separately on the two revisions. Count individual JSON issue entries by category, including each duplicate group as one entry, not compact-reporter file groups. No autofix or new exclusions.

Run the exact CLA01 jscpd 5.4.3 workflow scope on separate tracked-source archives (apps, packages, scripts, tooling), same mild mode, 10-line/70-token thresholds, format and ignore list from the manual workflow. npm exec disables lifecycle scripts; the repeat runs use the cached exact version offline, outside workspace dependencies. The initial main checkout scan and tracked archive scan agree. Generated files, dependencies, declarations, tests, fixtures, and E2E are excluded as defined by that workflow. ops is outside this jscpd scope. Clone metrics are scanner statistics, not a count of deletable lines or semantic equivalence.

### Knip

| Individual findings     | CLA01 | CLA16 | Change |
| ----------------------- | ----: | ----: | -----: |
| Unused files            |     6 |     6 |      0 |
| Unused dependencies     |     2 |     2 |      0 |
| Unused exports          |    36 |    33 |     -3 |
| Unused exported types   |    12 |    19 |     +7 |
| Unlisted dependencies   |     2 |     3 |     +1 |
| Unlisted binaries       |     2 |     3 |     +1 |
| Duplicate export groups |     1 |     1 |      0 |
| Total                   |    61 |    67 |     +6 |

All other categories returned zero. Normalized file/category/symbol comparison: 58 unchanged, three removed, nine added. Removed findings: Mobile received-template templateExercise and validPrescription exports, API shadow classifyApiShadow export. Added: seven exported type findings in Athlete/Mobile/Trainer, Admin Chromium test type import and loopback TLS openssl binary. The earlier November 24 report's 83-to-3 reduction used an older baseline and Knip 6.48.0; do not combine those counts into a directly comparable trend.

#### Triage and owners

- Six flagged files are not confirmed dead: API shadow config is referenced by the diagnostic script; three Mobile web-shadow configs are referenced by dated audit commands; two alert-delivery fixture CJS files are called by the fixture verify shell script. Preserve the current reproducible evidence and test callers; review retirement only with their owners.
- Website clsx and tailwind-merge are plausible dependency removal candidates: no direct import in the inspected Website source, shared ui-web owns its own imports. Verify manifests, dynamic callers, build and lockfile in a separate bounded removal PR.
- Mobile expo-system-ui remains the known #742 candidate for native compatibility (userInterfaceStyle automatic). Verify SDK-compatible dependency, Android/iOS builds and device behavior before acceptance.
- API @playwright/test reference intentionally uses Admin workspace createRequire for Chromium; the type import and cross-workspace test contract need a separately reviewed ownership decision. Do not silently add or remove the browser dependency. k6 is an external runtime, not an npm dependency; openssl is an external executable required by the applicable fixtures/staging procedures. Keep environment checks and verify their tool provisioning.
- 33 export and 19 exported-type candidates require exact symbol/caller review. Some are used internally, intentionally public, generated/config/test seams, or retained operational commands. For example validateApiArtifactRequest has an internal caller; receivedPage remains a Mobile re-export candidate; parseRestDuration has only its declaration in the inspected Mobile source. Check tests, dynamic/external callers and public contract policy before making symbols private. Do not treat all unused-export findings as unused implementations.
- Create/update template-folder schemas intentionally alias the same strict schema, with separate operation-specific names and DTO tests. Preserve both contract names unless a reviewed contract change justifies consolidation.

No new suppressions, removals or issue closure in this report.

### jscpd

| Statistic             |  CLA01 |  CLA16 |
| --------------------- | -----: | -----: |
| Files analyzed        |    993 |   1003 |
| Lines analyzed        | 111284 | 111244 |
| Tokens analyzed       | 666693 | 669058 |
| Clone groups reported |    121 |    123 |
| Duplicated lines      |   2338 |   2322 |
| Duplicate-line share  |  2.10% |  2.09% |
| Duplicated tokens     |  13805 |  13525 |
| Duplicate-token share |  2.07% |  2.02% |

The known 120-line Athlete/Mobile received-template clone and 32-line Athlete/Trainer lifecycle transport pair are absent from the new top findings; the received-template pair is absent from the entire new clone list. The global duplicate-line count falls by 16, while clone count rises by two. No substantial repository-wide reduction is demonstrated; the cycle instead consolidates selected ownership boundaries, expands tests and enables subsequent review.

Largest remaining reported pairs include 52 lines between Admin/Athlete and Admin/Trainer upstream.mjs, 52 and 36 lines across Athlete/Mobile own-template parsing, 44 lines between Athlete/Website theme-switchers, 38 lines across web Docker smoke scripts, 34 lines across Athlete folder-write/Mobile template API, 32 lines between template/folder controllers, and 31 lines between training-program version and workout creation repositories. Start with own-template runtime contract review and browser upstream transport review, but preserve mobile offline/sync semantics, app-local authentication/HTTP cookies/headers, UI differences and domain transaction ownership. Do not generalize controllers or persistence merely because tokens match. Prefer small proven shared contracts over a universal abstraction. Review complete clone JSON locally; do not publish source fragments or imply a new threshold.

## Dependency graph and legacy

Required workspace boundary command, all ten client profiles and API architecture/dependency checks passed. API shadow repeat:

| Resolver observation           | Baseline resolver | Candidate resolver |
| ------------------------------ | ----------------: | -----------------: |
| Modules                        |               775 |                711 |
| Dependency records             |              2730 |               3082 |
| Unresolved records             |               761 |                  0 |
| Unresolved Core aliases        |                94 |                  0 |
| Raw candidate rule diagnostics |                 — |                102 |

AST inventory: 668 source files, 3035 literal pairs, zero computed pairs, zero missing source files; 58 normalized Node protocol matches, zero unexplained missing pairs. The 102 raw diagnostics classify as 90 exact Core alias cases and 12 exact metadata-only test edges; zero retained and zero relative crossings. This reproduces CLA11, not universal symbol/runtime parity. All existing AST/Nest DI, workspace, client and required CI gates remain authoritative.

Checked removed internal forwarding files (Admin/Athlete locale and Trainer search) and canonical search consumers. Remaining legacy standalone environment aliases, persisted Admin session/membership transition, deployed gym-prefixed names and legacy Trainer role compatibility are migration/operational contracts, not safe bulk-deletion targets. Retire separately after client, persistence, authorization and rollback evidence. Historical documentation must retain pinned revisions and evidence rather than rewrite the past.

## Root script inventory and residual adoption work

Count tracked immediate children of scripts/ by the same suffix convention as the historical [custom scripts audit](custom-scripts-replacement-audit.md). Non-test-named modules include helpers; counts are not independent commands.

| Source baseline       | Non-test-named .mjs | Non-test-named .sh | .test.mjs | test-*.sh |
| --------------------- | ------------------: | -----------------: | --------: | --------: |
| 2026-11-24 initial    |                  37 |                  7 |        56 |         3 |
| 2026-11-24 checkpoint |                  38 |                  7 |        58 |         3 |
| CLA01                 |                 117 |                  8 |       142 |         3 |
| CLA16                 |                 117 |                  8 |       142 |         3 |

The large growth since November predates this comparison window; it includes staging/infra work, not necessarily duplication. CLA did not remove root scripts. Keep release, migration, backup, security, host and readiness evidence guards; literal reference search alone cannot justify retirement. No automatic replacement of selector/hook policy by Turbo affected. k6 is already present as a separate external-runtime load profile; retain the existing A/B methodology unless equivalent measurement is established.

Prioritized residual work, not new epics:

1. Small Knip cleanup with caller and package ownership proof; prioritize #742 native acceptance and Website dependency candidates. Keep public API and security boundaries.
2. Repeat actual isolated staging and load/recovery acceptance under #313/#351/#923; measure CPU/RAM/pool, rollback and signed artifact evidence. Existing Beta release gates remain independent.
3. Consider shared own-template parsing and web upstream contracts only with platform and auth parity. dnd-kit migration remains separately approved/evidence-gated.
4. Continue #568/#569/#579/#922 worker evidence, #1001 flag pilot and #316/#1002 collector parity through their existing issues. No BullMQ, Flagship or privileged collector activation from this cycle.
5. Reassess jscpd and Knip on the next meaningful change; retain advisory status and evidence-based cleanup, not blanket suppression or blocking numerical targets.

## Fresh local verification

- Root tooling: 949/949 tests across 142 files on repeated run with maxWorkers=4. First default-parallel run had 948 pass and one documentation test exceed its existing five-second timeout. Standalone documentation check passed; bounded-worker repeat passed without changing the test or timeout. Record as local contention sensitivity, not a proven CI reliability defect.
- API architecture: 146/146 tests across three files; source architecture and dependencies, workspace boundaries and ten client profiles passed.
- Frozen installs, Prisma generation, repeated diagnostics, and source comparison completed. No full application test/build/E2E suite, real native device, provider, production monitoring or deployment verification was attempted by this report. No performance speedup is claimed. Hosted CI and owner review remain required.

**CLA review cycle:** fifteen merged steps and final CLA16 report ready for review. Accept only the bounded cleanup/evaluation deliverables once the report merges; the residual backlog and independent release criteria remain open.
