---
name: nestjs-auth
description: Review or change OVRANTO authentication, authorization, sessions, account recovery, MFA, cookies, bearer credentials, policy enforcement and revocation.
license: MIT
---

# nestjs-auth — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- Read the [application security strategy](../../../docs/product-strategy/application-security-engineering-strategy-v1.md), [auth boundary review](../../../docs/architecture/adr-010-auth-migration-review.md), current auth module/providers and owning tests. The API already uses @nestjs/authentication 1.x and @nestjs/authorization 1.x; upstream recipes were exercised on 0.x. Verify installed declarations and current docs before using any recipe API.
- Keep browser host-only HttpOnly sessions, mobile bearer flow, separate privileged Admin sessions, persisted MFA/roles/grants, CSRF/origin rules, existing issuer/audience, token/session lifetime, stores and account lifecycle semantics. Do not add JWT/Passport/bcrypt alternatives, new token formats, in-memory production stores, weaker fallback secrets, or change cookies, policies or permissions without separate approval.
- Keep password verification timing-safe for nonexistent accounts, generic auth failures, and redacted logs. Do not reveal account existence, tokens, recovery codes or credential metadata. Keep current throttles on authentication and recovery; verify real 401/403/429 semantics and persisted state.
- Authentication establishes an actor; authoritative authorization uses current persisted capabilities, permissions and ownership/ReBAC. Validate scoped reads before pagination and writes inside the existing transaction/locking fence. Preserve current deny-by-default annotations and public-route exceptions.
- Audit actual guard composition and rate-limit tracker behavior before changing order. Protect both per-account and anonymous/IP limits; never widen quotas just to make tests pass.
- For sensitive writes, review step-up and MFA proof, actor/target binding, races, rollback, revocation and replay. Do not cache successful identity or authorization across requests. Open streams need revocation/expiry handling if in scope.
- Cover wrong/missing credentials, foreign-account access, role revocation, malformed requests, concurrency/retry and error privacy using the existing test harness and disposable data. Never weaken live security or test gates, ask for secrets, or perform deployment.

## Reference

- [Official auth guidance (older package APIs)](UPSTREAM.md)
- [Authentication recipes](references/authentication.md), [authorization recipes](references/authorization.md); use as conceptual examples only, not migration instructions.
