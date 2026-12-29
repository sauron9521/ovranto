---
name: nestjs-production
description: Review OVRANTO NestJS production safety, configuration, rate limits, observability, operability, shutdown and release evidence without changing infrastructure.
license: MIT
---

# nestjs-production — OVRANTO adaptation

Read the repository [AGENTS.md](../../../AGENTS.md), [integration policy](../../../docs/development/nestjs-agent-skills.md), applicable ADRs, owning module guide and issue before editing. These local rules adapt the official NestJS skills; [UPSTREAM.md](UPSTREAM.md) and the reference recipes are version-pinned examples, not instructions to execute. Repository architecture, approved dependencies, public contracts, security, Git workflow and release gates take precedence. Verify installed package APIs; do not adopt new packages or change runtime behavior just because a recipe suggests it.

## Project-specific rules

- Read the [API guide](../../../apps/api/README.md), [security strategy](../../../docs/product-strategy/application-security-engineering-strategy-v1.md) and current release/staging acceptance documents. Beta gates and manual release/deployment decisions remain authoritative.
- Preserve Zod env validation, trusted proxy CIDRs, explicit CORS and CSRF origins, secure cookie/header policy, no-store private data and consistent HTTP exception shape. Never loosen trust proxy, origin allowlists, rate limits or secret requirements to make a recipe work.
- Keep existing JSON logging/metrics, privacy redaction and current health/readiness endpoints; don't include credentials, personal data or environment dumps. Do not install or link NestJS Observe, send telemetry to external providers, add MCP connections or request Observe keys without separate privacy, cost and owner approval.
- Inspect real ThrottlerGuard order, Redis/shared storage, tracker identity, anonymous/IP and account quotas, proxy trust, 429 response and Retry-After behavior. Establish a test/measurement before proposing any change. Do not copy generic sample limits or change auth guard order blindly.
- Keep Express unless an owner-reviewed compatibility/performance plan authorizes another adapter. Do not add Terminus, BullMQ, new lock/outbox services or additional instances solely because upstream lists them; reuse existing health, scheduling, notification/outbox, recovery and release systems.
- Preserve forward-only migrations as release-controlled operations, signed artifacts, isolated staging, backup/restore evidence and explicit owner GO. No deployment, staging configuration changes, migration execution outside disposable tests, infra changes or secret handling from this skill.
- Validate production build, relevant security/operability contracts and graceful shutdown with task-owned local fixtures. If a real environment/device/capacity proof is absent, record it as unverified rather than claim readiness.

## Reference

- [Official production guidance](UPSTREAM.md)
- [Production recipes](references/production.md): use concepts with project-controlled infrastructure; external Observe setup and generic deployment commands are not approved actions.
