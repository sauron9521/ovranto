# AUTHZ01.2 — Route classification and parity evidence

- Status: draft evidence for #1608; no authorization cutover or dependency approval.
- Source baseline: parent PR [#1611](https://github.com/sauron9521/ovranto/pull/1611), commit `bbd9d6f51465ee00eceb8dc074c2d7af897cbc0b`.
- Related: [AUTHZ01 inventory](authorization-migration-inventory.md), [permission matrix](permission-matrix.md), [Admin transition](admin-capability-transition.md).
- Static route classification has been supplemented by bounded real-app regression evidence. It is not an exhaustive bootstrapped HTTP inventory; complete runtime reconciliation before accepting AUTHZ01.

## Contract alias reconciliation

Compare every HTTP method and path in the checked-in OpenAPI document, removing only the leading `/v1` segment when grouping URI aliases. There are 280 operations: 139 paired legacy/v1 operations (278 declarations) and two neutral-only health operations. All 139 alias pairs have equal operation-level security metadata. Equality of absent metadata does not establish public access.

The 42 declarations without operation-level security metadata normalize to 22 operation groups: 20 version pairs and two health routes. They require deliberate classifications, not an automatic public exemption.

| Neutral operation group                                                                     | Source-backed intended classification                                                                                                                |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST /auth/register; POST /auth/login                                                       | Public entrypoints; preserve registration and credential verification                                                                                |
| POST /auth/admin-login                                                                      | Admin sign-in entrypoint; preserve Admin origin and credential/session rules                                                                         |
| POST /auth/admin-sign-out                                                                   | Admin sign-out entrypoint with origin guard; preserve cookie-specific semantics                                                                      |
| POST /auth/sign-out                                                                         | Public decorator for sign-out; preserve service and cookie behavior                                                                                  |
| POST /auth/token; POST /auth/token/refresh; POST /auth/token/revoke                         | Credential or token proof in application service; not unrestricted operations                                                                        |
| POST /auth/email/verify                                                                     | Verification token proof                                                                                                                             |
| POST /auth/password-reset/forgot; POST /auth/password-reset/reset                           | Recovery flow; retain rate-limit guard and proof requirements                                                                                        |
| GET /auth/sessions; DELETE /auth/sessions/{id}; POST /auth/sign-out-everywhere              | Ordinary user-dependent session operations; CurrentUser and service-scoped access, foreign session returns 404; verify guest rejection in actual app |
| POST /auth/email/verification                                                               | Ordinary user-dependent resend; CurrentUser and VerificationResendRateLimitGuard; verify guest rejection and error parity                            |
| GET /avatars/{key}                                                                          | Public avatar route; preserve managed storage restrictions                                                                                           |
| GET /exercises; GET /exercises/{id}; GET /exercises/equipment; GET /exercises/muscle-groups | Optional authentication; preserve anonymous/global vs authenticated/scoped behavior                                                                  |
| GET /health/live; GET /health/ready                                                         | Neutral operational probes; preserve readiness dependency checks and 503                                                                             |

The four user-dependent operations above have no literal Authenticate decorator in their current controller files. This is a test priority, not proof of a vulnerability: effective package authentication defaults and real application behavior must be observed. Do not equate Swagger's missing security field, or absence of a literal decorator, with an anonymous authorization decision.

## Admin realm reconciliation

The contract has 13 neutral Admin-cookie operation groups and their 13 v1 aliases: directory list/detail; notification list/unread/detail/mark-read/read-all; trainer review list/approve/reject/revoke; session read and revoke-all. Preserve Admin cookie provider, Admin origin and purpose checks, live permission policy and transaction-time fences. A contract alias does not establish equivalent enforcement; test both.

At the pinned source revision, AdminAuthenticationApiModule registers AdminAuthController, AdminSessionsController and AdminSignOutController. Four abstract browser endpoint classes (activity, revoke-all, session-read and TOTP) have HTTP decorators and Public annotations but are not direct registrations in that module; a source reference scan finds their definitions, not an active composition. Treat them as dormant candidates pending runtime registration evidence. Session-read and revoke-all have overlapping paths with registered legacy controllers. Never count both implementations as simultaneously reachable or infer active persisted-session cutover. Coordinate #288/#290 and keep the current authority unchanged.

The internal metrics controller is authentication-public, excluded from Swagger and independently gated by a configuration flag and bearer secret; invalid or disabled requests return 404. Preserve this operational boundary and edge policy. Runtime Swagger routes also depend on the enabled configuration and must be included in fixture-specific inventory.

## Runtime evidence plan

Use isolated disposable test configuration, never staging or production credentials. Reconcile actual registered method/path/version/controller pairs from the real HTTP composition with the 280 contract declarations and the excluded operational routes. Avoid undocumented framework internals as the sole coverage source: compare route discovery with HTTP probes or existing contract/metadata tests. Inventory any generated/inherited endpoint, composed decorator, dynamically selected controller and non-contract route separately. Do not activate dormant Admin routes to collect evidence.

For each operation record audience, identity realm, authentication mode (public entrypoint, optional, ordinary required, privileged, operational proof), guard ordering, feature owner, resource predicate, expected denial status, existing negative-test evidence and remaining gaps. No unclassified runtime route may be approved for global authorization cutover.

| Priority                        | Required parity checks                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0 authentication               | Anonymous, invalid/revoked ordinary credentials, Admin cookie/ordinary bearer cross-realm rejection; preserve guest 401 versus forbidden 403 and privacy 404 |
| P0 aliases                      | Same actor/resource fixture against neutral and v1; compare authorization outcome, status, normalized error envelope and side effects                        |
| P0 guard composition            | Cumulative Admin permissions versus role override; malformed/empty annotations; class/method ordering; explicit public and optional modes                    |
| P0 object and transaction scope | Foreign IDs and lists; revoked Trainer relation and live membership; concurrent revoke/write; program lifecycle and scoped SQL                               |
| P0 operational                  | Metrics off/invalid token -> 404; valid token with explicit enablement; health 503 under fixture dependency failure; no accidental API exposure              |
| P0 dormant composition          | Assert currently selected Admin controllers/providers and absence of unintended route registration; no authority cutover                                     |
| P1 evidence                     | Record exact HEAD, actual app configuration shape without secrets, test result and discrepancy list; keep existing CI gates                                  |

## AUTHZ01.3 — Bounded runtime baseline (2026-12-10)

Tested application source at verified main `9500f85a4e761855995dab7b0aec6981cdbde266` (merged into parent documentation branch at `c1ede6353ea156e067900eb005390e3c10726765`). Used a task-owned disposable PostgreSQL 17 container on a dynamically allocated loopback port, identical dedicated database URLs ending in `_test`, ordinary single-instance rate-limit mode (Redis disabled), synthetic fixtures and no SMTP delivery. Prisma client generation, all 32 existing migrations and fixture seed completed. The container was stopped and removed; no shared database or staging state used.

| Existing suite                                    | Result | Evidence                                                                                                 |
| ------------------------------------------------- | -----: | -------------------------------------------------------------------------------------------------------- |
| `openapi-contracts.e2e-spec.ts`                   |  31/31 | Real application OpenAPI and selected HTTP responses; dormant Admin TOTP not registered                  |
| `auth-session-management.integration.e2e-spec.ts` |  13/13 | Scoped session list/revoke, cookie/bearer, expiry, cross-instance revocation, sign-out and race handling |
| `auth-email-verification.integration.e2e-spec.ts` |    8/8 | Anonymous resend rejected, token owner/purpose, replay and concurrent alias handling                     |
| `http-metrics.e2e-spec.ts`                        |    5/5 | Separate metrics authorization and bounded telemetry                                                     |
| `health.e2e-spec.ts`                              |    6/6 | Public health, readiness and correlation behavior                                                        |
| Total                                             |  63/63 | Five suites passed                                                                                       |

This is regression evidence using existing test fixtures, including their guard/provider overrides. It does not establish parity for every alias and principal combination, all anonymous session-operation probes, Admin mutations and membership, Redis mode, or an exhaustive registered-route census. No candidate package was installed or evaluated. Record these remaining gaps explicitly in #1608; no cutover GO.

## Acceptance and limits

This document adds static alias classification and bounded runtime regression evidence; it does not prove complete runtime route coverage or package parity. Complete the runtime mapping, resolve or explicitly track discrepancies in #288/#1608, and review the proposed ADR before AUTHZ02. Keep `@nestjs/authorization` uninstalled until the isolated PoC is authorized. No source-code, schema, dependency, guard, release or rollout change is part of this draft.
